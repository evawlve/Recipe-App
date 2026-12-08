/**
 * Unified Candidate Filtering
 * 
 * Applies must-have token filtering to candidates from all sources
 * with special handling for specialty ingredients and FDC formats.
 */

import type { UnifiedCandidate } from './gather-candidates';
import { logger } from '../logger';
// Import direction is safe: brand-detector imports only brand-lexicon.json and
// digit-brands.ts, neither of which reaches back here, so this adds no cycle.
import { detectBrandInQuery } from './brand-detector';
import { demoteRemovedParts, parseRemovalClause } from './removal-clause';

// ============================================================
// Types
// ============================================================

export interface FilterOptions {
    debug?: boolean;
    rawLine?: string;  // Original input for modifier detection
    relaxed?: boolean; // If true, apply a more lenient filter (used as a fallback)
}

export interface FilterResult {
    filtered: UnifiedCandidate[];
    removedCount: number;
    reason?: string;
}

// ============================================================
// Stop Words (units and common measurement words)
// ============================================================

const STOP_WORDS = new Set([
    'cup', 'cups', 'tbsp', 'tbsps', 'tablespoon', 'tablespoons',
    'tsp', 'tsps', 'teaspoon', 'teaspoons',
    'oz', 'ounce', 'ounces', 'g', 'gram', 'grams', 'kg', 'ml', 'l', 'liter', 'liters',
    'packet', 'packets', 'serving', 'servings',
    'medium', 'small', 'large', 'piece', 'pieces',
]);

// ============================================================
// Token Synonyms (British → American translations for filtering)
// ============================================================

const TOKEN_SYNONYMS: Record<string, string[]> = {
    // British baking terms → American
    'icing': ['powdered', 'confectioner', 'confectioners'],
    'caster': ['superfine', 'baker'],
    'courgette': ['zucchini'],
    'courgettes': ['zucchini'],
    'aubergine': ['eggplant'],
    'aubergines': ['eggplant', 'eggplants'],
    'coriander': ['cilantro'],
    'rocket': ['arugula'],
    'mange': ['snow', 'snap'],  // mange tout → snow peas
    'mangetout': ['snow', 'snap'],
    'swede': ['rutabaga'],
    // British "marrow" is zucchini (CRITICAL: prevent "baby marrows" → "bone marrow")
    'marrow': ['zucchini', 'courgette', 'squash'],
    'marrows': ['zucchini', 'courgettes', 'squash'],
    'single': ['light', 'half'],  // single cream → light cream
    'double': ['heavy', 'whipping'],  // double cream → heavy cream
    // NOTE: 'mince' maps to 'ground' (cooking method), NOT 'beef' - that loses vegetarian context
    'mince': ['ground'],
    'minced': ['ground'],
    'prawns': ['shrimp'],
    'gammon': ['ham'],
    'rashers': ['bacon', 'strips'],
    'streaky': ['bacon'],
    'biscuit': ['cookie', 'cookies'],
    'biscuits': ['cookies'],
    'chips': ['fries', 'french'],
    'crisps': ['chips', 'potato'],
    'tinned': ['canned'],
    // Reverse mappings (American → British for completeness)
    'powdered': ['icing', 'confectioner'],
    'cilantro': ['coriander'],
    'zucchini': ['courgette'],
    'eggplant': ['aubergine'],
    'shrimp': ['prawns', 'prawn'],
    // Singular/Plural variations
    'chilies': ['chili', 'chilli', 'chillies'],
    'chili': ['chilies', 'chilli', 'chillies'],
    'peppers': ['pepper'],
    'pepper': ['peppers'],
    'tomatoes': ['tomato'],
    'tomato': ['tomatoes'],
    'onions': ['onion'],
    'onion': ['onions'],
    'carrots': ['carrot'],
    'carrot': ['carrots'],
    'potatoes': ['potato'],
    'potato': ['potatoes'],
    'celeries': ['celery'],
    'celery': ['celeries'],
    'mushrooms': ['mushroom'],
    'mushroom': ['mushrooms'],
    // Cremini mushroom spelling variants (cremini = crimini = baby bella)
    'cremini': ['crimini', 'baby bella', 'baby bellas'],
    'crimini': ['cremini', 'baby bella', 'baby bellas'],
    'beans': ['bean'],
    'bean': ['beans'],
    'peas': ['pea'],
    'pea': ['peas'],
};
Object.setPrototypeOf(TOKEN_SYNONYMS, null); // s483 PROTO-KEY: a user word never reads an inherited key

// ============================================================
// Dynamic Singular/Plural Helpers
// ============================================================

/**
 * Convert plural to singular form
 * e.g., berries → berry, potatoes → potato, eggs → egg
 */
function singularize(word: string): string {
    if (word.endsWith('ies') && word.length > 4) return word.slice(0, -3) + 'y'; // berries → berry
    if (word.endsWith('oes')) return word.slice(0, -2); // potatoes → potato
    if (word.endsWith('es') && word.length > 3) return word.slice(0, -2); // tomatoes → tomato
    if (word.endsWith('s') && word.length > 2) return word.slice(0, -1); // eggs → egg
    return word;
}

/**
 * Convert singular to plural form
 * e.g., berry → berries, potato → potatoes, egg → eggs
 */
function pluralize(word: string): string {
    if (word.endsWith('y') && !/[aeiou]y$/.test(word)) return word.slice(0, -1) + 'ies'; // berry → berries
    if (word.endsWith('o')) return word + 'es'; // potato → potatoes
    if (word.endsWith('s') || word.endsWith('x') || word.endsWith('ch') || word.endsWith('sh')) return word + 'es';
    return word + 's';
}

/**
 * Get all singular/plural variants of a word
 */
function getSingularPluralVariants(word: string): string[] {
    const variants = [word];
    const singular = singularize(word);
    const plural = pluralize(word);
    if (singular !== word) variants.push(singular);
    if (plural !== word) variants.push(plural);
    // Also try pluralizing the singular (handles irregular forms)
    const pluralOfSingular = pluralize(singular);
    if (!variants.includes(pluralOfSingular)) variants.push(pluralOfSingular);
    return variants;
}

// ============================================================
// Specialty Patterns (lenient filtering for these)
// ============================================================

const SPECIALTY_PATTERNS = [
    /coconut\s+(flour|oil|milk|cream|sugar|water)/i,
    /almond\s+(flour|milk|butter|meal)/i,
    /oat\s+(flour|milk|bran)/i,
    /rice\s+(flour|milk|vinegar)/i,
    /cassava\s+(flour|starch)/i,
    /tapioca\s+(flour|starch)/i,
    /flax(seed)?\s+(meal|oil)/i,
    /chia\s+(seeds?)/i,
    /monk\s*fruit/i,
    /erythritol/i,
    /stevia/i,
    /unsweetened\s+\w+\s+milk/i, // unsweetened coconut milk, etc.
];

// ============================================================
// Spice/Seasoning Unit Detection
// ============================================================

// Units that typically indicate spices/seasonings (small quantities)
const SPICE_UNITS = new Set([
    'dash', 'dashes', 'pinch', 'pinches', 'tsp', 'tsps', 'teaspoon', 'teaspoons',
    'tbsp', 'tbsps', 'tablespoon', 'tablespoons', 'sprinkle', 'shake',
    // Note: 'dash' is critical for "1 dash pepper" → black pepper (not bell pepper)
]);

// Units that typically indicate vegetables (larger quantities)
const VEGETABLE_UNITS = new Set([
    'cup', 'cups', 'piece', 'pieces', 'whole', 'medium', 'large', 'small',
    'lb', 'lbs', 'pound', 'pounds', 'oz', 'ounce', 'ounces',
]);

// Ambiguous ingredients that need unit context to resolve
const AMBIGUOUS_INGREDIENTS: Record<string, { spiceForm: string; vegetableForm: string }> = {
    'pepper': { spiceForm: 'black pepper', vegetableForm: 'bell pepper' },
    'peppers': { spiceForm: 'black pepper', vegetableForm: 'bell peppers' },
};

/**
 * Check if rawLine contains a spice-indicating unit
 */
function detectSpiceContext(rawLine: string): { isSpice: boolean; isVegetable: boolean } {
    const lower = rawLine.toLowerCase();
    const hasSpiceUnit = Array.from(SPICE_UNITS).some(u => lower.includes(u));
    const hasVegetableUnit = Array.from(VEGETABLE_UNITS).some(u => lower.includes(u));
    return { isSpice: hasSpiceUnit && !hasVegetableUnit, isVegetable: hasVegetableUnit && !hasSpiceUnit };
}

/**
 * Check if ingredient is ambiguous and candidate is the wrong form
 */
function isWrongFormForContext(rawLine: string, normalizedName: string, candidateName: string): boolean {
    const normLower = normalizedName.toLowerCase();
    const candLower = candidateName.toLowerCase();

    for (const [ambiguous, _forms] of Object.entries(AMBIGUOUS_INGREDIENTS)) {
        if (normLower.includes(ambiguous)) {
            const context = detectSpiceContext(rawLine);

            if (context.isSpice) {
                // User wants spice - reject vegetable pepper forms
                // Be specific: reject bell peppers, sweet peppers, and generic "peppers" (vegetable brand names)
                // NOT "red pepper flakes", "crushed red pepper", "black pepper", etc.

                // Check if candidate is explicitly a spice form (these are GOOD matches)
                const isSpicePepper = (
                    candLower.includes('black pepper') ||
                    candLower.includes('white pepper') ||
                    candLower.includes('ground pepper') ||
                    candLower.includes('pepper flake') ||
                    candLower.includes('crushed pepper') ||
                    candLower.includes('peppercorn') ||
                    candLower.includes('cayenne') ||
                    candLower.includes('pepper powder') ||
                    candLower.includes('seasoning') ||
                    candLower.includes('table grind') ||
                    candLower.includes('cracked pepper')
                );

                // Check if candidate is a suspicious branded/generic product
                // "PEPPER (NFL)" or "PEPPERS (Martinez & Sons)" are likely NOT spices
                const isSuspiciousBrandedProduct = (
                    // Pattern: "PEPPER (BRAND)" where brand is in parentheses
                    /^pepper(s)?\s*\([^)]+\)$/i.test(candLower.trim()) ||
                    // Very short name that's just "pepper" or "peppers" - too ambiguous
                    /^pepper(s)?$/i.test(candLower.trim())
                );

                // If it's a spice form (and not suspicious), it's a good match - don't reject
                if (isSpicePepper && !isSuspiciousBrandedProduct) {
                    return false;
                }

                // If it's a suspicious branded product in spice context, reject it
                if (isSuspiciousBrandedProduct) {
                    return true; // Wrong form - suspicious product, not a spice
                }

                // Check if candidate is a vegetable pepper form (these are BAD matches for spice context)
                const isVegetablePepper = (
                    candLower.includes('bell pepper') ||
                    candLower.includes('sweet pepper') ||
                    candLower.includes('stuffed pepper') ||
                    candLower.includes('banana pepper') ||
                    (candLower.includes('banana') && candLower.includes('pepper')) ||
                    candLower.includes('poblano') ||
                    candLower.includes('jalape') ||  // jalapeno/jalapeño
                    // Generic "PEPPERS" brand name without spice qualifiers is likely vegetable
                    (candLower === 'peppers' || candLower.match(/^peppers?\s*\(/)) ||
                    // Color + pepper without any spice indicators is vegetable (e.g., "green bell pepper")
                    // BUT allow: "red pepper" (spice), "cayenne pepper", "red or cayenne pepper"
                    (candLower.includes('pepper') &&
                        (candLower.includes('green') || candLower.includes('yellow') || candLower.includes('orange')) &&
                        !candLower.includes('flake') && !candLower.includes('crushed') && !candLower.includes('cayenne'))
                );
                // Note: "red pepper" without "bell" is a valid spice (cayenne family)
                // Only reject if explicitly "red bell pepper" or "red sweet pepper"
                if (isVegetablePepper) {
                    return true; // Wrong form - vegetable pepper
                }
            } else if (context.isVegetable) {
                // User wants vegetable - reject spice forms
                if (candLower.includes('black pepper') || candLower.includes('ground pepper') ||
                    candLower.includes('pepper powder') || candLower.includes('peppercorn')) {
                    return true; // Wrong form
                }
            }
        }
    }
    return false;
}

// ============================================================
// Cooking State Disambiguation
// ============================================================

// Foods where cooking state matters nutritionally.
// Recipes typically measure RAW ingredients. Default to raw unless explicitly stated as cooked.
// Examples of nutritional differences:
// - Raw chicken breast: ~120 kcal/100g vs Cooked: ~165 kcal/100g (water loss)
// - Dry quinoa: ~360 kcal/100g vs Cooked: ~120 kcal/100g (water absorption)
const FOODS_WITH_COOKING_STATE = [
    // Grains & Starches (absorb water when cooked → lower cal/100g)
    'quinoa', 'rice', 'pasta', 'oatmeal', 'oats', 'barley',
    'couscous', 'bulgur', 'farro', 'millet', 'sorghum',
    'buckwheat', 'spelt', 'kamut', 'freekeh', 'wheat berries',
    'noodles', 'spaghetti', 'macaroni', 'penne', 'fusilli',

    // Legumes (absorb water when cooked)
    'lentils', 'lentil', 'beans', 'chickpeas', 'peas',
    'black beans', 'kidney beans', 'pinto beans', 'navy beans',

    // Poultry
    'chicken', 'chicken breast', 'chicken thigh', 'chicken leg',
    'turkey', 'turkey breast', 'duck', 'goose',

    // Beef
    'beef', 'steak', 'ground beef', 'beef tenderloin', 'sirloin',
    'ribeye', 'filet mignon', 'brisket', 'roast beef',

    // Pork
    'pork', 'pork chop', 'pork loin', 'pork tenderloin',
    'bacon', 'ham', 'pork belly', 'pork shoulder',

    // Other meats
    'lamb', 'lamb chop', 'veal', 'venison', 'bison', 'goat',
    'sausage', 'bratwurst', 'chorizo',

    // Seafood
    'salmon', 'tuna', 'cod', 'tilapia', 'halibut', 'trout',
    'shrimp', 'prawns', 'lobster', 'crab', 'scallops',
    'mussels', 'clams', 'oysters', 'calamari', 'squid',
    'fish', 'fish fillet',

    // Eggs
    'egg', 'eggs',

    // Vegetables that change significantly when cooked
    'potato', 'potatoes', 'sweet potato', 'yam',
    'spinach', 'kale', 'broccoli', 'cauliflower',
    'carrots', 'carrot', 'beets', 'beet',
];

/**
 * TRUE grains whose bare name defaults to the DRY record even when the user is
 * clearly logging an eaten (cooked) portion. Scoped tight on purpose: legumes
 * already resolve cooked, and meats/produce have their own handling.
 */
const VOLUME_COOKED_GRAINS = [
    'rice', 'pasta', 'spaghetti', 'macaroni', 'quinoa',
    'oats', 'oatmeal', 'couscous', 'barley', 'farro',
];

/** Volume units that signal an eaten portion of a grain (cooked basis). */
const COOKED_VOLUME_UNIT_RE = /\b(cups?|bowls?|servings?)\b/i;

/**
 * Tokens that pin a grain line to the dry basis regardless of unit: explicit
 * dry-state words, milled forms, or any weight unit (weighed grain portions in
 * recipes are measured dry).
 */
const GRAIN_DRY_SIGNAL_RE = /\b(dry|uncooked|raw|flour|meal|grits|bran|g|gram|grams|kg|oz|ounce|ounces|lb|lbs|pound|pounds)\b/i;

/**
 * Check if grain query explicitly specifies cooking state.
 *
 * RULE: Recipes typically measure raw/dry ingredients.
 * Default to RAW/DRY unless user explicitly says "cooked", "prepared", etc.
 *
 * EXCEPTION (cooked-vs-dry fix, Jul 2026): a bare TRUE-grain name logged by an
 * eaten-portion volume unit ("1 cup white rice", "a bowl of oatmeal") prefers
 * the cooked basis — nobody eats a cup of dry rice. This preference is SOFT
 * (softCooked): it must rank cooked records up, never hard-reject dry ones,
 * because some grains (quinoa, oats) have no cooked record in the corpus.
 *
 * Examples:
 * - "4 cups quinoa" → COOKED (soft; volume portion of a true grain)
 * - "2 cups cooked quinoa" → COOKED (explicitly stated, hard)
 * - "200g rice" → DRY (weight units stay dry — recipes weigh dry)
 */
export function detectGrainCookingContext(rawLine: string, normalizedName: string): { preferCooked: boolean; preferDry: boolean; softCooked?: boolean } {
    const lower = rawLine.toLowerCase();
    const normLower = normalizedName.toLowerCase();

    // Check if this is a grain/legume
    const isGrain = FOODS_WITH_COOKING_STATE.some(g => normLower.includes(g));
    if (!isGrain) {
        return { preferCooked: false, preferDry: false };
    }

    // All cooking method indicators
    const COOKING_KEYWORDS = [
        'cooked', 'prepared', 'boiled', 'steamed',
        'roasted', 'grilled', 'baked', 'fried',
        'sauteed', 'sautéed', 'braised', 'stewed',
        'broiled', 'poached', 'smoked', 'pan-fried',
        'rotisserie', 'barbecued', 'bbq', 'scrambled'
    ];

    // Check for EXPLICIT cooking state in query (check both rawLine and normalizedName)
    const hasCookedKeyword = COOKING_KEYWORDS.some(k =>
        lower.includes(k) || normLower.includes(k)
    );

    if (hasCookedKeyword) {
        return { preferCooked: true, preferDry: false };
    }

    // Soft cooked preference: TRUE grain + eaten-portion volume unit + no dry signal.
    // The grain must be the HEAD NOUN ("white rice" yes, "rice vinegar" no).
    const nameTokens = normLower.split(/\s+/).filter(Boolean);
    const headNoun = nameTokens[nameTokens.length - 1] ?? '';
    const isVolumeCookedGrain = VOLUME_COOKED_GRAINS.includes(headNoun);
    if (isVolumeCookedGrain
        && COOKED_VOLUME_UNIT_RE.test(lower)
        && !GRAIN_DRY_SIGNAL_RE.test(lower)
        && !GRAIN_DRY_SIGNAL_RE.test(normLower)) {
        return { preferCooked: true, preferDry: false, softCooked: true };
    }

    // DEFAULT: Prefer dry/raw for all grains (recipes measure raw ingredients)
    return { preferCooked: false, preferDry: true };
}

/**
 * Check if food candidate has wrong cooking state.
 * 
 * Without explicit "cooked" in query → reject cooked candidates
 * With explicit "cooked" in query → reject non-cooked candidates
 */
export function isWrongCookingStateForGrain(rawLine: string, normalizedName: string, candidateName: string): boolean {
    const context = detectGrainCookingContext(rawLine, normalizedName);
    const candLower = candidateName.toLowerCase();

    // If no preference (not a food with cooking state), don't filter
    if (!context.preferCooked && !context.preferDry) {
        return false;
    }

    // Soft cooked preference (volume-unit grains) must never hard-reject:
    // some grains have no cooked record in the corpus (quinoa, oats) and
    // rejecting the dry ones would empty the pool. The preference is applied
    // as a rerank boost instead.
    if (context.softCooked) {
        return false;
    }

    // All cooking method indicators (candidate is cooked)
    const COOKING_INDICATORS = [
        'cooked', 'prepared', 'boiled', 'steamed',
        'roasted', 'grilled', 'baked', 'fried',
        'sauteed', 'sautéed', 'braised', 'stewed',
        'broiled', 'poached', 'smoked', 'pan-fried',
        'rotisserie', 'barbecued', 'bbq'
    ];

    const candidateIsCooked = COOKING_INDICATORS.some(ind => candLower.includes(ind));

    // Raw/uncooked indicators
    const RAW_INDICATORS = ['raw', 'uncooked', 'fresh'];
    const candidateIsRaw = RAW_INDICATORS.some(ind => candLower.includes(ind));

    if (context.preferDry && candidateIsCooked && !candidateIsRaw) {
        return true; // User wants raw (default) but candidate is cooked
    }

    if (context.preferCooked && !candidateIsCooked) {
        // User explicitly wants cooked - reject candidates without cooking indicators
        // Exception: don't reject if the candidate has specific cooking terms in brand context
        // (e.g., a branded chicken breast might still be precooked)
        return true;
    }

    return false;
}

/**
 * The EXPLICIT-cooked twin of the soft-cooked branch in detectGrainCookingContext()
 * (C6970 s396, 2026-10-27). True for a line that function reads as explicit-cooked
 * (preferCooked, NOT softCooked) whose head noun (last token of the normalized name)
 * is a VOLUME_COOKED_GRAINS grain, logged by an eaten-portion volume unit, with no dry
 * signal on either string — "1 cup cooked oats", "a bowl of cooked rice". simpleRerank()
 * gives such a line the cooked-grain boost / partition / 0.75 floor the soft twin
 * ("1 cup oats") already gets. Before this, writing "cooked" got the line LESS
 * protection: a dry 389 kcal estimate sank every cooked candidate to a 0.596 decline
 * (golden n-cook-06). The explicit path already hard-rejects candidates without a
 * cooking word upstream (isWrongCookingStateForGrain), so the preference only reorders
 * cooked-looking records among themselves.
 *
 * Deliberately a NEW symbol: detectGrainCookingContext() and the four tables it reads
 * are one-hop-guarded (scripts/eval/one-hop-guard.sh) because gather-candidates.ts
 * imports the function; this one is read only by simple-rerank.ts. COOKING_KEYWORDS is
 * matched by SUBSTRING, so steamed/fried/baked lines count, and "uncooked" sets
 * preferCooked — only GRAIN_DRY_SIGNAL_RE ("uncooked") keeps "a cup of uncooked rice"
 * false. Re-derive: src/lib/mapping/__tests__/cooked-grain-preference.test.ts.
 */
export function isExplicitCookedGrainVolumeLine(rawLine: string, normalizedName: string): boolean {
    const context = detectGrainCookingContext(rawLine, normalizedName);
    if (!context.preferCooked || context.softCooked) return false;
    const lower = rawLine.toLowerCase();
    const normLower = normalizedName.toLowerCase();
    const nameTokens = normLower.split(/\s+/).filter(Boolean);
    const headNoun = nameTokens[nameTokens.length - 1] ?? '';
    return VOLUME_COOKED_GRAINS.includes(headNoun)
        && COOKED_VOLUME_UNIT_RE.test(lower)
        && !GRAIN_DRY_SIGNAL_RE.test(lower)
        && !GRAIN_DRY_SIGNAL_RE.test(normLower);
}
// ============================================================

// Product categories that are typically NOT raw ingredients
const PRODUCT_CATEGORIES = new Set([
    'bar', 'bars', 'cake', 'cakes', 'pie', 'pies', 'cookie', 'cookies',
    'spread', 'spreads', 'dip', 'dips', 'yogurt', 'pudding', 'ice cream',
    'cereal', 'granola', 'muffin', 'muffins', 'bread', 'bagel', 'bagels',
    'ravioli', 'pasta', 'sauce', 'dressing', 'smoothie', 'shake',
    'protein bar', 'nutrition bar', 'snack bar', 'energy bar',
    'cream cheese', 'chip', 'chips', 'cracker', 'crackers',
    // Restaurant/prepared items
    'rings', 'ring', 'nuggets', 'nugget', 'patty', 'patties',
    'burger', 'burgers', 'fries', 'strips', 'strip',
    'wrap', 'wraps', 'sandwich', 'sandwiches',
]);

// Raw ingredient patterns that shouldn't match processed products
const RAW_INGREDIENT_SUFFIXES = new Set([
    'zest', 'juice', 'peel', 'rind', 'extract', 'oil',
    'flour', 'sugar', 'salt', 'pepper', 'powder', 'spice',
    'leaf', 'leaves', 'seed', 'seeds', 'clove', 'cloves',
]);

/**
 * Detect if a query ingredient would be a "flavor" in a compound product
 * e.g., "lemon zest" in a fruit cream cheese spread flavoured with it
 */
function _isCompoundProductMismatch(normalizedName: string, candidateName: string): boolean {
    const queryLower = normalizedName.toLowerCase().trim();
    const candidateLower = candidateName.toLowerCase().trim();

    // If query is very short (1-2 words) and contains a raw ingredient suffix
    const queryWords = queryLower.split(/\s+/);
    const lastWord = queryWords[queryWords.length - 1];
    const isRawIngredient = RAW_INGREDIENT_SUFFIXES.has(lastWord);

    if (!isRawIngredient) return false; // Only apply to raw ingredients

    // Check if candidate is a product category
    const isProduct = Array.from(PRODUCT_CATEGORIES).some(cat => candidateLower.includes(cat));

    if (!isProduct) return false; // Only filter products

    // Check if query starts the candidate name (good match)
    // e.g., "lemon zest" matches "Lemon Zest" but NOT a cake flavoured with lemon zest
    if (candidateLower.startsWith(queryLower)) {
        return false; // Good match - query is the primary ingredient
    }

    // Check if query appears after other ingredients (bad - it's a flavor)
    // Look for patterns like "X & Y", "X with Y", "X flavored"
    const flavorPatterns = [
        /\b\w+\s+(&|and|with|,)\s+/i, // Something before with ampersand/and/comma
        /\bflavou?red?\b/i,           // "flavored" keyword
    ];

    const hasMultipleIngredients = flavorPatterns.some(p => p.test(candidateLower));

    if (hasMultipleIngredients && candidateLower.includes(queryLower)) {
        // Query is in a multi-ingredient product but not at the start
        return true; // Mismatch - it's just a flavor
    }

    return false;
}

/**
 * Detect if a simple ingredient query would incorrectly match a branded product
 * e.g., "onion" should NOT match "Blazing Bagels Onion" (a bagel product)
 * 
 * This applies when:
 * - Query is 1-2 words (simple ingredient)
 * - Candidate has a brand name with unrelated words
 * - The query word appears in a branded product context
 */
function _isBrandedProductForSimpleQuery(
    normalizedName: string,
    candidateName: string,
    candidateBrand?: string | null
): boolean {
    const queryLower = normalizedName.toLowerCase().trim();
    const queryWords = queryLower.split(/\s+/).filter(w => w.length > 2);

    // Only apply to simple 1-2 word queries
    if (queryWords.length > 2) return false;

    const candidateLower = candidateName.toLowerCase().trim();

    // Check for brand names that indicate a product FIRST
    // e.g., "ONION" from brand "BLAZING BAGELS" should be rejected
    if (candidateBrand) {
        const brandLower = candidateBrand.toLowerCase();
        // Known product brands that suggest processed foods
        const productBrands = [
            'bagel', 'bagels', 'bread', 'pizza', 'burrito', 'wrap', 'sandwich',
            'deli', 'bakery', 'restaurant', 'kitchen', 'cafe', 'grill',
            'frozen', 'prepared', 'ready', 'meal', 'denny',
            // Frozen meal / retail brands
            'healthy choice', 'pizza hut', 'lundberg', 'stouffers', 'lean cuisine',
            'marie callender', 'banquet', 'hungry man', 'smart ones',
            'boston market', 'birds eye', 'green giant',
        ];
        if (productBrands.some(b => brandLower.includes(b))) {
            return true; // Reject products masquerading as simple ingredients
        }
    }

    // Check if candidate is in a product category BEFORE starts-with
    // e.g., "onion rings" should be rejected even though it starts with "onion"
    const productCategory = Array.from(PRODUCT_CATEGORIES).find(cat => candidateLower.includes(cat));

    if (productCategory) {
        // Only reject if the product category is NOT part of the query
        // e.g. "pepper sauce" contains "sauce", so "Hot Pepper Sauce" is fine
        // e.g. "onion" does NOT contain "rings", so "Onion Rings" is rejected
        if (!queryLower.includes(productCategory)) {
            return true;
        }
    }

    // If candidate starts with the query, no bad brand, and not a product mismatch → good match
    // e.g., "onion" → "Onion" or "Onion Chopped"
    if (candidateLower.startsWith(queryLower)) return false;
    // (Brand check moved to the beginning of the function)

    // Check if query appears AFTER brand/product words
    // e.g., "BLAZING BAGELS ONION" - "onion" is at the end after brand
    const candidateWords = candidateLower.split(/\s+/);
    const queryIndex = candidateWords.indexOf(queryWords[0]);

    if (queryIndex > 1) {
        // Query word is after 2+ other words - likely a product with ingredient as modifier
        // But verify it's not just a descriptor like "fresh onion"
        const beforeWords = candidateWords.slice(0, queryIndex);
        const descriptors = ['fresh', 'raw', 'chopped', 'diced', 'sliced', 'minced', 'organic', 'dried'];
        const allDescriptors = beforeWords.every(w => descriptors.includes(w));

        if (!allDescriptors) {
            // There are non-descriptor words before the query - it's a product
            return true;
        }
    }

    return false;
}

// ============================================================
// Category Mismatch Detection
// ============================================================

// Categories that should NOT be confused
const CATEGORY_EXCLUSIONS: CategoryExclusion[] = [
    // === NEW: Corn vs Kettle Corn / Popcorn (High calorie bloat) ===
    { query: ['corn', 'sweet corn', 'canned corn', 'kernel corn'], excludeIfContains: ['kettle', 'kettle corn', 'popcorn', 'caramel'] },
    // === NEW: Spice vs Root Beer / Beverages (Semantic Inversion) ===
    { query: ['nutmeg', 'cinnamon', 'clove', 'cloves', 'allspice', 'cardamom', 'anise'], excludeIfContains: ['root beer', 'soda', 'beverage', 'drink', 'beer', 'ale'] },
    // Cream (dairy) should NOT match ice cream (frozen dessert)
    { query: ['cream', 'single cream', 'double cream', 'light cream', 'heavy cream'], excludeIfContains: ['ice cream', 'sherbet', 'gelato', 'frozen'] },
    // Ice (frozen water) should NOT match ice cream (dessert) or Ice Breakers/Ice Cubes (candy/gum brands)
    // NOTE: a candy brand named for ice cubes and "ice cubes" (frozen water) are different - exclude brand searches
    { query: ['ice', 'crushed ice', 'shaved ice'], excludeIfContains: ['ice cream', 'icecream', 'sherbet', 'gelato', 'iced coffee', 'iced tea', 'ice breakers', 'icebreakers', 'ice cubes', 'gum', 'mint', 'mints', 'candy', 'candies', 'rice', 'risotto', 'moritz'] },
    // Actual ice cube queries should also avoid candy brands including Moritz (chocolate ice cubes)
    { query: ['ice cubes', 'ice cube'], excludeIfContains: ['ice cream', 'icecream', 'sherbet', 'gelato', 'iced coffee', 'iced tea', 'ice breakers', 'icebreakers', 'gum', 'mint', 'mints', 'candy', 'candies', 'sarita', 'mentos', 'orbit', 'moritz', 'chocolate'] },
    // Raw sugar should NOT match sugar cookies, but specialty sugars are OK
    // Note: 'icing sugar' and 'powdered sugar' should match their correct forms
    { query: ['sugar'], excludeIfContains: ['cookie', 'cookies', 'candy', 'candies', 'cake'] },
    // Flour should NOT match baked goods
    { query: ['flour'], excludeIfContains: ['bread', 'cake', 'cookie', 'muffin', 'pie'] },
    // Oil should NOT match oil-based dressings/sauces (only pure oils wanted)
    { query: ['oil'], excludeIfContains: ['dressing', 'sauce', 'mayonnaise'] },
    // Zest should NOT match cakes/desserts/candy named with zest as flavor
    { query: ['zest', 'lemon zest', 'orange zest', 'lime zest'], excludeIfContains: ['cake', 'cookie', 'bar', 'muffin', 'bread', 'pie', 'cream cheese', 'cocoa', 'chocolate', 'endurance gel', 'energy gel'] },
    // Extract should NOT match baked goods with that extract flavor
    { query: ['extract', 'vanilla extract', 'almond extract'], excludeIfContains: ['cake', 'cookie', 'bar', 'muffin', 'ice cream'] },
    // BEVERAGES should NOT match candy/confectionery
    {
        query: ['milk', 'almond milk', 'oat milk', 'soy milk', 'coconut milk', 'rice milk', 'cashew milk'],
        excludeIfContains: ['candy', 'candies', 'chocolate candy', 'confection', 'lollipop', 'bonbon', 'truffle']
    },
    // Unsweetened coconut milk BEVERAGE should NOT match canned coconut cream
    // Carton coconut milk is ~15-25 kcal/cup, canned cream is ~570 kcal/cup
    {
        query: ['unsweetened coconut milk', 'coconut milk unsweetened'],
        excludeIfContains: ['cream', 'canned', 'full fat', 'liquid, canned']
    },
    // Chilies/peppers should NOT match mixed canned products OR cream cheese spreads
    // CRITICAL: Include both American (chili) and British (chilli) spellings
    // BUT: If the query itself mentions "tomato", the user wants a tomato+chili mix product
    {
        query: ['chilies', 'chili', 'chilli', 'chillies', 'chili pepper', 'chilli pepper',
            'chili peppers', 'chilli peppers', 'green chilies', 'green chili',
            'jalapeno', 'serrano', 'hot pepper', 'hot peppers'],
        excludeIfContains: ['diced tomatoes', 'canned tomatoes', 'tomato sauce',
            'cream cheese', 'cheese spread', 'dip', 'hummus', 'hazelnuts', 'mango'],
        skipIfQueryContains: ['tomato']
    },
    // Raw vegetables should NOT match juice/processed forms (unless query asks for juice)
    {
        query: ['tomato', 'tomatoes'],
        excludeIfContains: ['juice', 'paste', 'sauce', 'puree', 'ketchup']
    },
    // Paste ingredients should NOT match soup/prepared forms
    {
        query: ['miso paste', 'tomato paste', 'curry paste'],
        excludeIfContains: ['soup', 'broth', 'stew']
    },
    // Salt should NOT match caramel/chocolate
    {
        query: ['salt', 'sea salt', 'celtic salt', 'kosher salt'],
        excludeIfContains: ['caramel', 'chocolate', 'chips']
    },
    // === NEW: Priority 1 False Positive Fixes ===
    // Simple vinegar should NOT match dressings
    {
        query: ['vinegar', 'white vinegar', 'apple cider vinegar', 'balsamic vinegar', 'red wine vinegar'],
        excludeIfContains: ['dressing', 'vinaigrette', 'marinade', 'sauce']
    },
    // Acai should NOT match tomato-based products
    {
        query: ['acai', 'acai puree', 'acai berry'],
        excludeIfContains: ['tomato', 'puree', 'paste', 'sauce']
    },
    // === NEW: Fresh cherries should NOT match maraschino or dried cherries by default ===
    {
        query: ['cherries', 'cherry', 'pitted cherries', 'sweet cherries', 'sour cherries', 'fresh cherries'],
        excludeIfContains: ['maraschino', 'dried', 'candied', 'syrup', 'pie filling', 'glazed'],
        skipIfQueryContains: ['maraschino', 'dried', 'candied']
    },
    // Plum tomatoes should NOT match plum fruit (the fruit, not the tomato variety)
    {
        query: ['plum tomatoes', 'plum tomato', 'roma tomatoes', 'roma tomato'],
        excludeIfContains: ['raw plum', 'raw plums', 'plum fruit', 'dried plum', 'prune', 'plums,', 'fresh plum']
    },
    // Cilantro (leaves) should NOT match coriander (seeds)
    {
        query: ['cilantro', 'fresh cilantro', 'cilantro leaves'],
        excludeIfContains: ['coriander seed', 'coriander ground', 'ground coriander']
    },
    // Seeds bread should NOT match pickles or unrelated products
    {
        query: ['seeds bread', 'mixed seeds bread', 'seeded bread', 'multigrain bread'],
        excludeIfContains: ['pickle', 'pickles', 'relish']
    },
    // === NEW: Color modifier fixes for bell peppers ===
    // Green bell pepper should NOT match red/yellow/orange bell peppers
    {
        query: ['green bell pepper', 'green pepper', 'green capsicum'],
        excludeIfContains: ['red bell pepper', 'red pepper', 'yellow bell pepper', 'yellow pepper', 'orange bell pepper', 'orange pepper']
    },
    {
        query: ['red bell pepper', 'red pepper', 'red capsicum'],
        excludeIfContains: ['green bell pepper', 'green pepper', 'yellow bell pepper', 'yellow pepper', 'orange bell pepper', 'orange pepper']
    },
    {
        query: ['yellow bell pepper', 'yellow pepper', 'yellow capsicum'],
        excludeIfContains: ['red bell pepper', 'red pepper', 'green bell pepper', 'green pepper', 'orange bell pepper', 'orange pepper']
    },
    // === NEW: Cornmeal should NOT match prepared dishes ===
    {
        query: ['cornmeal', 'corn meal', 'polenta'],
        excludeIfContains: ['mush', 'porridge', 'grits', 'made with milk', 'made with water', 'cooked']
    },
    // === NEW: Splenda (sucralose) should NOT match Splenda Naturals (stevia) or food products ===
    // These are different sweeteners with different properties
    // Also exclude food products that happen to be "sweetened with splenda"
    {
        query: ['splenda', 'splenda packet', 'splenda packets'],
        excludeIfContains: ['stevia', 'naturals', 'monk fruit', 'pineapple', 'fruit', 'yogurt', 'pudding', 'jello', 'jell-o', 'gelatin', 'drink', 'beverage', 'juice', 'syrup', 'jam', 'preserves', 'sweetened with']
    },
    // === NEW: Rolled oats should NOT match quick/instant oats ===
    // Different products with different cooking properties
    {
        query: ['rolled oats', 'old fashioned oats', 'old-fashioned oats'],
        excludeIfContains: ['quick', 'instant', '1 minute', 'one minute']
    },
    // === NEW: Vegetable oil spread / fat spread should NOT match cream cheese-based dips ===
    // a vegetable-flavoured spread record can be a cream cheese dip, NOT a butter substitute
    {
        query: ['vegetable spread', 'vegetable oil spread', 'fat spread', 'margarine', 'butter substitute'],
        excludeIfContains: ['cream cheese', 'garden vegetable', 'hickory', 'dip', 'cheese spread']
    },
    // === NEW: Sour cream fat level exclusion (Batch 5, Mar 2026) ===
    // Plain "sour cream" should NOT match light/reduced-fat variants
    // Regular sour cream: ~193kcal/100g, Light: ~136kcal/100g (30% undercount)
    {
        query: ['sour cream', 'full fat sour cream'],
        excludeIfContains: ['light sour cream', 'lite sour cream', 'low fat sour cream', 'lowfat sour cream',
            'reduced fat sour cream', 'fat free sour cream', 'nonfat sour cream', 'non-fat sour cream'],
        skipIfQueryContains: ['light', 'lite', 'low fat', 'lowfat', 'reduced fat', 'fat free', 'nonfat', 'non-fat']
    },
    // === NEW: Milk fat level exclusions ===
    // Lowfat milk should NOT match nonfat milk (different nutrition)
    {
        query: ['lowfat milk', 'low fat milk', 'low-fat milk', 'milk lowfat', 'milk low fat', '1% milk', '2% milk', 'reduced fat milk'],
        excludeIfContains: ['nonfat', 'non-fat', 'skim', 'fat free', 'fat-free', 'whole milk', 'dry', 'powder', 'powdered', 'dried']
    },
    {
        query: ['nonfat milk', 'non-fat milk', 'skim milk', 'fat free milk', 'fat-free milk'],
        excludeIfContains: ['lowfat', 'low fat', 'low-fat', '1%', '2%', 'reduced fat', 'whole milk', 'dry', 'powder', 'powdered', 'dried']
    },
    {
        query: ['whole milk', 'full fat milk'],
        excludeIfContains: ['nonfat', 'non-fat', 'skim', 'lowfat', 'low fat', 'low-fat', '1%', '2%', 'reduced fat', 'fat free', 'fat-free', 'dry', 'powder', 'powdered', 'dried']
    },
    // === NEW: Liquid milk (any type) should NOT match dry/powdered milk ===
    // Physical state mismatch: volume units (cup, ml) imply LIQUID milk
    // "1.5 cup milk lowfat" → should NOT match a dry milk powder record (several times the kcal per cup)
    {
        query: ['milk', 'milk lowfat', 'lowfat milk', 'low fat milk', 'milk low fat', 'whole milk', 'skim milk'],
        excludeIfContains: ['dry milk', 'dried milk', 'powdered milk', 'milk powder', 'dry nonfat', 'dry lowfat']
    },
    // === NEW: Ground Meat Exclusions ===
    // "ground chuck", "ground beef" should NOT match steak cuts
    // Ground meat has different fat distribution and cooking properties
    {
        query: ['ground chuck', 'ground beef', 'ground pork', 'ground turkey', 'ground lamb', 'ground meat', 'minced beef', 'minced meat'],
        excludeIfContains: ['steak', 'roast', 'chop', 'tenderloin', 'ribeye', 'sirloin', 'strip', 'filet', 'loin', 'eye steak', 'chuck eye']
    },
    // === REMOVED: Taco Exclusions ===
    // Previous rule was filtering out actual taco records (a plain beef taco)
    // while keeping "bean burrito" (no excluded terms). Let scoring handle this.
    // === NEW: Smoothies should NOT match fresh fruit ===
    {
        query: ['strawberry', 'strawberries', 'banana', 'bananas', 'mango', 'mangoes', 'pineapple', 'pineapples', 'fruit'],
        excludeIfContains: ['smoothie', 'shake', 'yogurt', 'ice cream', 'topping', 'jam', 'jelly', 'syrup', 'pie']
    },
    // === NEW: Simple mushrooms should NOT match stuffed mushrooms ===
    // "8 piece crimini mushrooms" → plain mushrooms, NOT "STUFFED CREMINI MUSHROOMS"
    {
        query: ['mushroom', 'mushrooms', 'crimini', 'cremini', 'portobello', 'shiitake', 'button mushroom'],
        excludeIfContains: ['stuffed', 'filled', 'with cheese', 'with cream cheese', 'appetizer']
    },
    // === NEW: Simple coconut should prefer solid forms over liquid ===
    // "unsweetened coconut" without "milk" should NOT match coconut milk
    {
        query: ['coconut', 'unsweetened coconut', 'shredded coconut', 'coconut flakes', 'desiccated coconut'],
        excludeIfContains: ['coconut milk', 'coconut water', 'coconut cream', 'coconut beverage']
    },
    // === NEW: Sugar substitute should prefer pure sweeteners ===
    // "sugar substitute" should NOT match maltodextrin-based products (all carbs = not low calorie!)
    // A FatSecret powdered sugar-substitute record is actually maltodextrin, a carb-only panel
    // Also exclude "cream substitute" which is a completely different product category
    // Prefer sucralose, aspartame, stevia, monk fruit (true zero/low calorie)
    {
        query: ['sugar substitute', 'sweetener', 'artificial sweetener', 'low calorie sweetener', 'zero calorie sweetener', 'powdered sugar substitute'],
        excludeIfContains: ['low calorie sugar substitute', 'granulated sugar substitute', 'maltodextrin', 'cream substitute']
    },
    // === NEW: Fresh herbs should NOT match candy/mints ===
    // "mint" (herb) should NOT map to a branded breath-mint candy record
    // "1 tbsp mint" is fresh mint leaves, not breath mints
    {
        query: ['mint', 'fresh mint', 'mint leaves', 'peppermint leaves', 'spearmint', 'spearmint leaves'],
        excludeIfContains: ['candy', 'candies', 'mints', 'confection', 'breath mint', 'after dinner',
            'wilhelmina', 'altoids', 'tic tac', 'mentos', 'gum', 'chocolate mint']
    },
    // === NEW: Canned fish should NOT match raw fish ===
    // "1 can tuna" or "canned tuna" should NOT map to "raw yellowfin tuna"
    // NOTE: This requires checking the rawLine for "can" unit, handled in filterCandidates
    {
        query: ['canned tuna', 'canned salmon', 'canned sardines', 'canned mackerel',
            'canned fish', 'tuna can', 'salmon can'],
        excludeIfContains: ['raw', 'fresh', 'sashimi', 'sushi grade']
    },
    // === NEW: Raw garlic should NOT match pickled garlic ===
    {
        query: ['garlic', 'raw garlic', 'fresh garlic', 'garlic bulb'],
        excludeIfContains: ['pickled', 'pickles', 'pickl']
    },
    // === Priority 2: Tacos vs Nachos Food Type Mismatch ===
    // "tacos" should NOT map to "nachos" - these are different Mexican foods
    // Tacos = folded tortilla with filling
    // Nachos = chips with toppings
    // The issue: "nachos taco bell" contains "taco" in brand name, not food type
    {
        query: ['taco', 'tacos', 'soft taco', 'hard taco', 'beef taco', 'chicken taco', 'fish taco'],
        excludeIfContains: ['nacho', 'nachos', 'chips', 'tortilla chips']
    },
    {
        query: ['nacho', 'nachos'],
        excludeIfContains: ['taco', 'tacos', 'burrito', 'burritos']
    },
    // Also guard burritos from tacos/nachos
    {
        query: ['burrito', 'burritos', 'beef burrito', 'chicken burrito', 'bean burrito'],
        excludeIfContains: ['taco', 'tacos', 'nacho', 'nachos']
    },
    // === NEW: Hamburger vs Fast Food ===
    {
        query: ['hamburger', 'lean hamburger', 'ground beef'],
        excludeIfContains: ['mcdonald\'s', 'fast food', 'restaurant', 'subway', 'wendy\'s', 'burger king'],
        skipIfQueryContains: ['mcdonald', 'burger']
    },
    // === NEW: Herb vs Tea ===
    {
        query: ['herbs', 'mixed herbs', 'herb', 'herb blend'],
        excludeIfContains: ['tea', 'beverage', 'alaska native', 'laborador']
    },
    // === NEW: Pasta vs Crackers ===
    {
        query: ['macaroni', 'pasta', 'elbow macaroni', 'penne', 'spaghetti'],
        excludeIfContains: ['cracker', 'crackers', 'saltines', 'saltine']
    },
    // Bread-carrier sandwich vs cracker sandwiches (C70 S239)
    {
        query: ['bagel sandwich', 'bagel sandwiches', 'croissant sandwich', 'croissant sandwiches', 'english muffin sandwich',
            'english muffin sandwiches', 'sub sandwich', 'sub sandwiches'],
        excludeIfContains: ['cracker', 'crackers']
    },
    // === NEW: Plant-based cheese vs Meat balls ===
    {
        query: ['rice cheese', 'vegan cheese', 'mozzarella style'],
        excludeIfContains: ['meat', 'rice balls', 'meatballs', 'beef', 'chicken']
    },
    // === Priority 2: Specialty Pasta/Flour Guards ===
    // Regular pasta should NOT match specialty pasta variants (different nutrition)
    // "linguini pasta" should NOT map to "chickpea pasta" or "lentil pasta"
    // These specialty variants have very different macros (higher protein, fiber)
    {
        query: ['linguine', 'linguini', 'spaghetti', 'penne', 'fettuccine', 'rigatoni', 'fusilli',
            'macaroni', 'rotini', 'farfalle', 'angel hair', 'pasta', 'noodles'],
        excludeIfContains: ['chickpea', 'lentil', 'black bean', 'edamame', 'quinoa pasta', 'rice pasta',
            'gluten free', 'gluten-free', 'protein pasta', 'veggie pasta']
    },
    // Specialty pastas should explicitly include their base ingredient
    {
        query: ['chickpea pasta', 'chickpea noodles'],
        excludeIfContains: ['regular', 'semolina', 'durum', 'wheat pasta']
    },
    {
        query: ['lentil pasta', 'red lentil pasta'],
        excludeIfContains: ['regular', 'semolina', 'durum', 'wheat pasta']
    },
    // === Priority 2: Specialty Flour Guards ===
    // "all purpose flour" should NOT match "almond flour" or "coconut flour"
    {
        query: ['flour', 'all purpose flour', 'all-purpose flour', 'plain flour', 'white flour', 'wheat flour'],
        excludeIfContains: ['almond flour', 'coconut flour', 'oat flour', 'rice flour', 'chickpea flour',
            'cassava flour', 'tapioca flour', 'buckwheat flour', 'gluten free', 'gluten-free']
    },
    // === Priority 3: Extra Lean Ground Meat Guards ===
    // "Extra lean" ground beef typically means 93-96% lean
    // Should NOT match standard 85% lean (significantly more fat/calories)
    {
        query: ['extra lean ground beef', 'extra-lean ground beef', 'extra lean beef',
            'extra lean ground turkey', 'extra-lean ground turkey'],
        excludeIfContains: ['85%', '80%', '73%', '70%', '85 lean', '80 lean', '73 lean', '70 lean']
    },
    // Standard ground beef should NOT match lean/extra lean (calorie difference matters)
    {
        query: ['ground beef', 'ground chuck'],
        excludeIfContains: ['extra lean', 'extra-lean', '95%', '96%', '97%', '93%', '95 lean', '96 lean', '97 lean', '93 lean']
    },
    // === Priority 3: Canned/Prepared Tomato State Guards ===
    // "Crushed tomatoes" and "diced tomatoes" are canned products with different density/nutrition
    // Should NOT match raw/fresh tomatoes
    {
        query: ['crushed tomatoes', 'crushed tomato'],
        excludeIfContains: ['raw', 'fresh', 'cherry', 'grape', 'plum', 'roma', 'beefsteak', 'heirloom']
    },
    {
        query: ['diced tomatoes', 'diced tomato', 'canned tomatoes', 'canned tomato', 'tinned tomatoes', 'tinned tomato', 'fire roasted tomatoes', 'fire-roasted tomatoes'],
        excludeIfContains: ['raw', 'fresh', 'cherry', 'grape', 'plum', 'roma', 'beefsteak', 'heirloom']
    },
    // Fresh tomatoes should NOT match canned/processed
    // BUT: If query explicitly has canned-related terms, skip this rule entirely
    {
        query: ['tomato', 'tomatoes', 'cherry tomatoes', 'grape tomatoes', 'roma tomatoes'],
        excludeIfContains: ['crushed', 'diced', 'canned', 'stewed', 'sun dried', 'paste'],
        // Skip this rule if query already contains a canned/prepared modifier
        skipIfQueryContains: ['fire roasted', 'fire-roasted', 'crushed', 'diced', 'canned', 'tinned', 'stewed', 'sun dried', 'sun-dried',
            'chili', 'chilli', 'green chili', 'green chilli']  // Don't strip diced/canned tomato candidates when query is a tomato+chili mix
    },
    // === NEW: Compound tomato+chili product queries should NOT match raw produce ===
    // "Tomato and Green Chili Mix" → should map to Rotel-style diced tomatoes, NOT "green raw tomatoes"
    // Only triggers for queries with BOTH tomato AND chili terms (compound products)
    // Does NOT trigger for simple "tomatoes" (where FDC "tomatoes red ripe raw" IS correct)
    {
        query: ['tomatoes and green chili', 'tomato and green chili', 'tomatoes and chili',
            'tomato and chili', 'tomatoes with green chili', 'tomato chili mix',
            'tomatoes and green chilli', 'tomato and green chilli'],
        excludeIfContains: ['raw'],
        skipIfQueryContains: ['raw'],  // Don't exclude "raw" if user explicitly asks for it
    },
    // === NEW: Critical Mapping Failure Fixes (Jan 2026) ===
    // Sweet potato should NOT match noodles (fixes "long sweet potato" → a rice-noodle record)
    {
        query: ['sweet potato', 'sweet potatoes', 'yam', 'yams'],
        excludeIfContains: ['noodles', 'rice noodles', 'vermicelli', 'pasta', 'glass noodles', 'cellophane']
    },
    // British marrows (zucchini) should NOT match bone marrow (meat byproduct)
    {
        query: ['baby marrows', 'marrow', 'marrows', 'vegetable marrow'],
        excludeIfContains: ['bone marrow', 'caribou', 'moose', 'alaska', 'native', 'beef marrow', 'roasted marrow']
    },
    // Relish (condiment) should NOT match meat products
    {
        query: ['relish', 'burger relish', 'dill relish', 'sweet relish', 'pickle relish', 'hot dog relish'],
        excludeIfContains: ['turkey burger', 'beef burger', 'hamburger', 'cheeseburger', 'patty', 'turkey patty',
            'chicken burger', 'veggie burger', 'fish burger', 'burger king', 'mcdonalds']
    },
    // Vegetarian/vegan products should NOT match animal meat OR baked goods containing "mince"
    {
        query: ['vegetarian mince', 'vegan mince', 'plant-based mince', 'meatless mince', 'veggie mince',
            'vegetarian ground', 'vegan ground', 'plant-based ground', 'meatless ground'],
        excludeIfContains: ['beef', 'pork', 'chicken', 'turkey', 'lamb', 'ground meat', 'ground beef',
            'ground pork', 'ground chicken', 'ground turkey', 'ground lamb',
            'mince pie', 'mince tart', 'mincemeat', 'fruit mince', 'christmas mince']
    },
    // Red pepper (spice) should NOT match black pepper when in spice context
    // Note: This is handled by spice context detection, but adding explicit guard
    {
        query: ['red pepper', 'crushed red pepper', 'red pepper flakes', 'cayenne'],
        excludeIfContains: ['black pepper', 'white pepper', 'peppercorn', 'green peppercorn']
    },
    // === NEW: Leafy greens should NOT match pasta/noodle products ===
    // "1 bunch spinach" should map to raw spinach, NOT "Spinach Noodles"
    // "bunch" is a produce unit indicator
    {
        query: ['spinach', 'bunch spinach', 'baby spinach', 'fresh spinach', 'raw spinach',
            'kale', 'bunch kale', 'collard greens', 'swiss chard', 'arugula', 'lettuce'],
        excludeIfContains: ['noodle', 'noodles', 'pasta', 'spaghetti', 'linguine', 'fettuccine',
            'macaroni', 'lasagna', 'ravioli', 'tortellini', 'gnocchi', 'dip', 'artichoke dip']
    },
    // === NEW: Generic yogurt should prefer PLAIN over flavored ===
    // "low fat yogurt" or "greek yogurt" without flavor should NOT match vanilla, strawberry, etc.
    // Flavored yogurt has added sugar/calories
    {
        query: ['yogurt', 'low fat yogurt', 'lowfat yogurt', 'nonfat yogurt', 'greek yogurt',
            'fat free yogurt', 'plain yogurt', 'natural yogurt'],
        excludeIfContains: ['vanilla', 'strawberry', 'blueberry', 'peach', 'cherry', 'raspberry',
            'fruit', 'flavored', 'honey', 'maple', 'caramel', 'chocolate', 'banana',
            'mango', 'key lime', 'lemon', 'mixed berry', 'tropical']
    },
    // === NEW: Spice sticks should NOT match branded dessert products ===
    // "cinnamon sticks" → raw spice, NOT a chain dessert record of the same name with an icing cup
    {
        query: ['cinnamon sticks', 'cinnamon stick', 'cinnamon'],
        excludeIfContains: ['icing', 'dipping', 'cookie', 'cake', 'roll', 'bun', 'pastry', 'toast crunch']
    },
    // === NEW: Seasoning blends should NOT match boxed meal kits ===
    // "garlic & herb seasoning blend" → spice, NOT a branded boxed grain-and-seasoning mix
    {
        query: ['seasoning', 'seasoning blend', 'herb seasoning', 'garlic herb seasoning',
            'garlic & herb seasoning', 'spice blend'],
        excludeIfContains: ['quinoa', 'rice mix', 'side dish', 'boxed', 'meal kit', 'rice blend']
    },
    // === NEW: Zucchini (single vegetable) should NOT match frozen mixed vegetable blends ===
    // "2 large yellow zucchini" → fresh zucchini, NOT a frozen mixed-vegetable blend record
    {
        query: ['zucchini', 'yellow zucchini', 'yellow squash', 'summer squash'],
        excludeIfContains: ['blend', 'medley', 'mixed vegetables', 'garden blend', 'frozen blend',
            'stir fry mix', 'vegetable mix']
    },
    // === Audit Fix: Green beans should NOT match Ranch Style or chili/pinto beans ===
    // "green beans" → fresh/canned green beans, NOT a branded ranch-style bean record
    {
        query: ['green beans', 'green bean', 'green string beans', 'green string bean',
            'french green beans', 'haricots verts'],
        excludeIfContains: ['ranch style', 'pinto', 'chili', 'refried', 'baked beans',
            'kidney', 'black bean', 'navy', 'lima', 'cannellini']
    },
    // === Audit Fix: Butter (dairy) should NOT match nut butters ===
    // "butter" → dairy butter, NOT "Peanut Butter" or "Almond Butter"
    {
        query: ['butter', 'light butter', 'salted butter', 'unsalted butter'],
        excludeIfContains: ['peanut butter', 'almond butter', 'cashew butter', 'sunflower butter',
            'cookie butter', 'apple butter', 'cocoa butter', 'shea butter', 'body butter'],
        skipIfQueryContains: ['peanut', 'almond', 'cashew', 'sunflower', 'cookie', 'apple', 'cocoa']
    },
    // === Audit Fix: Okra should NOT match CookOut branded fried products ===
    // "okra" → raw/frozen okra, NOT the chain's fried okra record
    {
        query: ['okra', 'fresh okra', 'frozen okra'],
        excludeIfContains: ['cookout', 'cook out', 'cook-out', 'fried okra'],
        skipIfQueryContains: ['fried']
    },
    // === Audit Fix: Herbs should NOT match crackers or snack products ===
    // "herbs" or "mixed herbs" → dried herbs/seasoning, NOT "Herb Crackers"
    {
        query: ['herbs', 'herb', 'mixed herbs', 'herb blend', 'dried herbs', 'fresh herbs'],
        excludeIfContains: ['cracker', 'crackers', 'chip', 'chips', 'snack', 'pretzel',
            'saltine', 'rice cake']
    },
    // === Audit Fix: Lentils should NOT match ARUJ brand (corrupted 0g protein data) ===
    // Standard cooked lentils have ~9g protein/100g; ARUJ reports 0g
    {
        query: ['lentils', 'lentil', 'red lentils', 'brown lentils', 'green lentils',
            'yellow lentils', 'french lentils'],
        excludeIfContains: ['aruj']
    },

    // === NEW: Compound dish pollution guard ===
    // A single seasoning/spice/herb query should NOT resolve to a multi-ingredient
    // prepared dish that merely *contains* that seasoning as a component.
    // e.g. "garlic herb seasoning" → a branded steam-bag vegetable record seasoned with both
    // e.g. "dark cocoa" → a cocoa-hazelnut spread record
    // e.g. "tart apples" → an apples-with-caramel snack record
    {
        query: ['garlic herb seasoning', 'garlic and herb seasoning', 'herb and garlic seasoning',
            'garlic herb', 'herb garlic'],
        excludeIfContains: ['steam\'ables', 'steamables', 'harvest vegetables', 'roasted red potato',
            'vegetables with', 'side dish', 'meal kit', 'frozen meal']
    },
    // Plain cocoa/baking cocoa should NOT match chocolate-hazelnut spreads or candy
    {
        query: ['cocoa', 'dark cocoa', 'baking cocoa', 'cocoa powder'],
        excludeIfContains: ['hazelnut', 'nutella', 'spread', 'butter', 'candy', 'bar'],
        skipIfQueryContains: ['hazelnut', 'nutella', 'spread']
    },
    // Plain fruit should NOT match fruit + caramel/sauce compound products
    {
        query: ['apple', 'apples', 'tart apple', 'tart apples', 'green apple', 'red apple'],
        excludeIfContains: ['salted caramel', 'caramel sauce', 'caramel dip', 'candy apple',
            'apple pie', 'apple crisp', 'apple sauce', 'applesauce'],
        skipIfQueryContains: ['caramel', 'pie', 'crisp', 'sauce']
    },

    // === NEW: Fried/prepared form guard ===
    // When ingredient says "fried", prefer fried-form candidates.
    // When ingredient is plain (no cooking method), reject explicitly fried versions
    // that have significantly higher calorie density.
    // e.g. "shallots" (raw) → should NOT match "Fried Shallots" (oil-added)
    // e.g. "fried shallots" → SHOULD match fried version
    {
        query: ['shallots', 'shallot', 'fresh shallots'],
        excludeIfContains: ['fried shallot', 'crispy shallot', 'fried onion', 'french fried onion'],
        skipIfQueryContains: ['fried', 'crispy', 'crisp']
    },
    {
        query: ['onion', 'onions', 'fresh onion', 'raw onion'],
        excludeIfContains: ['french fried', 'crispy fried', 'fried onion string'],
        skipIfQueryContains: ['fried', 'crispy']
    },

    // === NEW: Sweetened vs raw fruit guard ===
    // "sweetened cranberries" → should NOT match "raw cranberries" (big calorie difference)
    // "raw pineapple" / "fresh pineapple" → should NOT match "pineapple in syrup"
    {
        query: ['sweetened cranberries', 'dried sweetened cranberries', 'craisins'],
        excludeIfContains: ['raw', 'fresh', 'frozen']
    },
    {
        query: ['raw pineapple', 'fresh pineapple', 'pineapple chunks', 'pineapple slices'],
        excludeIfContains: ['in syrup', 'in juice', 'sweetened', 'candied'],
        skipIfQueryContains: ['syrup', 'juice', 'sweetened', 'canned', 'tinned']
    },
    // "pineapple in juice" (canned) should NOT match "Pineapple Juice" (a beverage)
    {
        query: ['pineapple in juice', 'canned pineapple'],
        excludeIfContains: ['pineapple juice', 'juice only', 'juice beverage']
    },

    // === NEW: Uncooked/dry vs cooked candidate guard ===
    // Reinforces the cooking-state detector with explicit CATEGORY_EXCLUSION rules
    // for the most common offenders found in audits.
    // These catch cases where the cooking-state function did not fire.
    {
        query: ['uncooked rice', 'dry rice', 'raw rice', 'uncooked long grain rice'],
        excludeIfContains: ['cooked', 'prepared', 'mexican style', 'spanish rice', 'fried rice',
            'ready to serve', 'microwaveable']
    },
    {
        query: ['uncooked pasta', 'dry pasta', 'raw pasta', 'uncooked spaghetti', 'dry spaghetti'],
        excludeIfContains: ['cooked', 'prepared', 'ready to serve']
    },
    {
        query: ['dry pinto beans', 'uncooked pinto beans', 'raw pinto beans',
            'dry black beans', 'uncooked black beans', 'dry navy beans', 'dry kidney beans'],
        excludeIfContains: ['cooked', 'prepared', 'canned', 'ready to serve']
    },
    // === NEW: Broad Herb, Spice, and Oil negative category guards ===
    {
        query: ['rosemary', 'thyme', 'oregano', 'basil', 'parsley', 'dill', 'sage', 'bay leaf', 'cilantro', 'star anise', 'ginger', 'pepper', 'salt', 'kosher salt', 'sea salt', 'celtic salt', 'cayenne pepper', 'black pepper', 'white pepper', 'cloves', 'clove', 'nutmeg', 'allspice', 'cardamom', 'cinnamon', 'avocado oil', 'olive oil'],
        excludeIfContains: ['crisps', 'cracker', 'crackers', 'chip', 'chips', 'bread', 'sauce', 'simmer', 'simmer sauce', 'dressing', 'marinade', 'dip', 'jute', 'vegetable', 'jute leaves', 'potherb', 'jelly', 'jam', 'spread', 'cookie', 'cookies', 'cake', 'candy', 'candies', 'cashew', 'cashews', 'nut', 'nuts', 'peanut', 'peanuts', 'almond', 'almonds', 'pecan', 'pecans', 'walnut', 'walnuts', 'mix', 'blend', 'chicken', 'pork', 'beef', 'fish', 'beans', 'potato', 'potatoes', 'spinach', 'squash', 'mackerel', 'buns', 'scallops', 'scallop'],
        skipIfQueryContains: ['crisps', 'cracker', 'crackers', 'chip', 'chips', 'bread', 'sauce', 'dressing', 'marinade', 'dip', 'spread', 'chicken', 'pork', 'beef', 'fish', 'mix', 'blend']
    },
    // === NEW: Workout supplements/pre-workouts vs candy/confectionery ===
    {
        query: ['pre-workout', 'workout supplement', 'protein powder', 'whey protein', 'whey'],
        excludeIfContains: ['candy', 'candies', 'lollipop', 'truffle', 'chewy', 'chocolate bar', 'twizzlers', 'straws', 'candy straws', 'sour straws'],
        skipIfQueryContains: ['candy', 'candies', 'straws']
    },
];


// Type for category exclusions with optional skip condition
type CategoryExclusion = {
    query: string[];
    excludeIfContains: string[];
    skipIfQueryContains?: string[];
};

// ============================================================
// Cache Token Coverage Check (Jan 2026)
// ============================================================
// Validates that core tokens from query exist in cached food name.
// Catches stale cache entries like "vegetable bouillon" → "Raw Vegetable"
// where "bouillon" is a core token that MUST be in the food name.

// Core tokens that MUST be present in food name (not modifiers)
const CORE_FOOD_TOKENS = new Set([
    // Proteins & Meat
    'chicken', 'beef', 'pork', 'lamb', 'turkey', 'duck', 'fish', 'salmon', 'tuna',
    'shrimp', 'crab', 'lobster', 'scallop', 'egg', 'tofu', 'tempeh', 'seitan',
    // Grains & Starches
    'rice', 'pasta', 'noodle', 'noodles', 'bread', 'flour', 'oat', 'oats', 'quinoa',
    'barley', 'wheat', 'corn', 'couscous', 'bulgur',
    'starch', 'cornstarch',  // Added: prevents "corn starch" → "Baby Corn"
    // Produce
    'apple', 'apples', 'banana', 'orange', 'lemon', 'lime', 'berry', 'berries',
    'strawberry', 'blueberry', 'raspberry', 'tomato', 'tomatoes', 'potato', 'potatoes',
    'onion', 'garlic', 'carrot', 'celery', 'broccoli', 'spinach', 'kale', 'lettuce',
    'pepper', 'peppers', 'cucumber', 'zucchini', 'squash', 'pumpkin', 'avocado',
    'mushroom', 'mushrooms', 'bean', 'beans', 'lentil', 'lentils', 'pea', 'peas',
    // Seeds & Nuts
    'flaxseed', 'flax', 'chia', 'sesame', 'sunflower', 'almond', 'walnut', 'cashew',
    'peanut', 'pecan', 'pistachio', 'hazelnut', 'macadamia',
    // Dairy & Alternatives
    'milk', 'cream', 'cheese', 'yogurt', 'butter', 'margarine',
    // Seasonings & Condiments
    'bouillon', 'broth', 'stock', 'sauce', 'vinegar', 'mustard', 'ketchup', 'mayo',
    'mayonnaise', 'soy', 'worcestershire',
    'relish',  // Added: prevents "burger relish" → "Black Bean Burger"
    // Fats & Shortening
    'shortening',  // Added: prevents "vegetable bouillon" → "Vegetable Shortening"
    // Sweeteners
    'sugar', 'honey', 'syrup', 'molasses', 'stevia',
    // Oils & Fats
    'oil', 'olive', 'coconut', 'canola', 'vegetable',
    // Spices (when they ARE the ingredient, not just modifiers)
    'cinnamon', 'cumin', 'paprika', 'turmeric', 'ginger', 'oregano', 'basil',
    'thyme', 'rosemary', 'parsley', 'cilantro', 'dill', 'mint', 'sage',
    'mustard',
    // Spice/seasoning products (for spice blends like "five spice", "taco seasoning")
    'spice', 'spices', 'powder', 'blend', 'seasoning', 'rub', 'flakes',
]);

// Synonyms for core token matching in cache validation
const CORE_TOKEN_SYNONYMS: Record<string, string[]> = {
    'flaxseed': ['flax', 'linseed'],
    'flax': ['flaxseed', 'linseed'],
    'zucchini': ['courgette', 'marrow', 'marrows'],
    'courgette': ['zucchini'],
    'marrow': ['zucchini', 'marrows'],
    'marrows': ['zucchini', 'marrow'],
    'eggplant': ['aubergine'],
    'aubergine': ['eggplant'],
    'cilantro': ['coriander'],
    'coriander': ['cilantro'],
    'scallion': ['green onion', 'spring onion'],
    'bouillon': ['broth', 'stock', 'consomme', 'cube'],
    'broth': ['bouillon', 'stock'],
    'stock': ['bouillon', 'broth'],
    // Spice form synonyms - "flakes" and "crushed" are equivalent
    'flakes': ['crushed'],
    'crushed': ['flakes'],
};
Object.setPrototypeOf(CORE_TOKEN_SYNONYMS, null); // s483 PROTO-KEY: a user word never reads an inherited key

/**
 * Check if cached food name is missing core tokens from the query.
 * This catches stale cache entries where the food is semantically different.
 * 
 * e.g., "vegetable bouillon" → "Raw Vegetable" 
 *       "bouillon" is core token, not in "Raw Vegetable" → MISMATCH
 * 
 * e.g., "golden flaxseed" → "Golden Delicious Apples"
 *       "flaxseed" is core token, not in "Golden Delicious Apples" → MISMATCH
 */
export function hasCoreTokenMismatch(
    normalizedQuery: string,
    cachedFoodName: string,
    cachedBrandName?: string | null
): boolean {
    const queryLower = normalizedQuery.toLowerCase().trim();
    let queryTokens = queryLower.split(/\s+/).filter(Boolean);
    // s445a: derive core tokens from the query's HEAD (a removed part is not required of the cached food). No rawLine here. A
    // token-SORTED cache key (validated-mapping-helpers passes one) has no clause order, so it is never parsed.
    if (queryTokens.join(' ') !== [...queryTokens].sort().join(' ')) {
        queryTokens = parseRemovalClause(queryLower).head.split(/\s+/).filter(Boolean);
    }
    const foodLower = [cachedFoodName, cachedBrandName].filter(Boolean).join(' ').toLowerCase();

    // Find core tokens in the query
    const coreTokensInQuery = queryTokens.filter(t => CORE_FOOD_TOKENS.has(t));

    // If no core tokens, can't do this check
    if (coreTokensInQuery.length === 0) {
        return false;
    }

    // Check each core token - EVERY core token must be present (or its synonym); the first miss is a mismatch
    for (const coreToken of coreTokensInQuery) {
        const synonyms = CORE_TOKEN_SYNONYMS[coreToken] || [];
        const allForms = [coreToken, ...synonyms];

        // Check if any form exists in the food name
        const found = allForms.some(form => {
            // Build plural variants for comprehensive matching:
            // - "tomato" → /\btomatos?\b/ (simple s)
            // - "strawberry" → /\bstrawberry\b/ OR /\bstrawberries\b/ (-y → -ies)
            // - "cherry" → /\bcherry\b/ OR /\bcherries\b/
            const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const simpleRegex = new RegExp(`\\b${escaped}s?\\b`, 'i');
            if (simpleRegex.test(foodLower)) return true;

            // Handle -o → -oes (tomato → tomatoes, potato → potatoes)
            if (form.endsWith('o') && form.length > 2) {
                const oesRegex = new RegExp(`\\b${escaped}es\\b`, 'i');
                if (oesRegex.test(foodLower)) return true;
            }
            // Handle reverse: if token is "tomatoes", also check for "tomato"
            if (form.endsWith('oes') && form.length > 4) {
                const stem = form.slice(0, -2); // "tomatoes" → "tomato"
                const singularRegex = new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
                if (singularRegex.test(foodLower)) return true;
            }

            // Handle -y → -ies (consonant + y → consonant + ies)
            if (form.endsWith('y') && form.length > 2) {
                const stem = form.slice(0, -1);
                const iesRegex = new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}ies\\b`, 'i');
                if (iesRegex.test(foodLower)) return true;
            }
            // Handle reverse: if token is "berries", also check for "berry"
            if (form.endsWith('ies') && form.length > 4) {
                const stem = form.slice(0, -3) + 'y';
                const singularRegex = new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
                if (singularRegex.test(foodLower)) return true;
            }

            return false;
        });

        if (!found) {
            // Core token missing from cached food - this is a mismatch!
            return true;
        }
    }

    return false;
}

// ============================================================
// Food Type Guard (e.g., "mixed seeds bread" MUST contain "bread")
// ============================================================

// Food types that should be REQUIRED when they appear at the end of a query
const REQUIRED_FOOD_TYPES = [
    'bread', 'cheese', 'milk', 'cream', 'butter', 'yogurt',
    'dressing', 'sauce', 'soup', 'salad', 'juice', 'oil'
];

/**
 * Check if query ends with a food type that MUST be present in the candidate.
 * e.g., "mixed seeds bread" → candidate MUST contain "bread"
 *       "garlic butter" → candidate MUST contain "butter"
 */
export function isFoodTypeMismatch(query: string, candidateName: string, candidateBrand?: string | null): boolean {
    const queryLower = query.toLowerCase().trim();
    const candidateLower = [candidateName, candidateBrand].filter(Boolean).join(' ').toLowerCase();

    // Check if query ends with a required food type
    for (const foodType of REQUIRED_FOOD_TYPES) {
        // Check if query ends with this food type (e.g., "mixed seeds bread")
        // Also check for "X bread" pattern anywhere in query
        if (queryLower.endsWith(foodType) || queryLower.endsWith(foodType + 's')) {
            // Candidate MUST contain the food type
            const hasFoodType = candidateLower.includes(foodType) ||
                candidateLower.includes(foodType + 's');
            if (!hasFoodType) {
                return true; // Mismatch - candidate doesn't have required food type
            }
        }
    }

    return false;
}


/**
 * Check if query ingredient falls into wrong category
 * e.g., "cream" should NOT match an ice cream scoop record
 * 
 * BUT: If the query ITSELF contains the excluded term, skip the exclusion.
 * e.g., "tomato sauce" query should match "TOMATO SAUCE" candidate
 *       even though "tomato" exclusion includes "sauce".
 */
export function isCategoryMismatch(
    normalizedName: string,
    candidateName: string,
    candidateBrand?: string | null
): boolean {
    const queryLower = normalizedName.toLowerCase().trim();
    const candidateLower = [candidateName, candidateBrand].filter(Boolean).join(' ').toLowerCase().trim();

    for (const exclusion of CATEGORY_EXCLUSIONS) {
        const { query, excludeIfContains, skipIfQueryContains } = exclusion as CategoryExclusion;
        // Check if query matches any pattern
        const queryMatches = query.some(q =>
            queryLower === q ||
            queryLower.endsWith(' ' + q) ||
            queryLower.startsWith(q + ' ')
        );

        if (queryMatches) {
            // Check if this rule should be skipped based on query content
            if (skipIfQueryContains?.some(term => queryLower.includes(term))) {
                continue; // Skip this rule - query itself contains a term that overrides this rule
            }

            // Check if candidate contains excluded categories
            // BUT skip if the query itself contains the excluded term!
            // Use word-boundary regex to avoid partial matches (e.g., "paste" matching brand "Pastene")
            const hasExclusion = excludeIfContains.some(excl => {
                const exclRegex = new RegExp(`\\b${excl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
                const candidateHasExcl = exclRegex.test(candidateLower);
                const queryAlsoHasExcl = exclRegex.test(queryLower);
                // Only exclude if candidate has it BUT query doesn't ask for it
                return candidateHasExcl && !queryAlsoHasExcl;
            });
            if (hasExclusion) {
                return true; // Category mismatch
            }
        }
    }

    return false;
}

// ============================================================
// Macro Sanity Check (Priority 4 - Wrong Macros)
// ============================================================

// Expected macro profiles for basic ingredients (per 100g)
// These help reject candidates with clearly wrong nutrition data
const INGREDIENT_MACRO_PROFILES: Array<{
    ingredients: string[];
    maxCalPer100g?: number;   // e.g., ice/water should have ~0 calories
    maxFatPer100g?: number;   // e.g., lentils should have <2g fat
    minFatPer100g?: number;   // e.g., olives should have >10g fat
    maxCarbPer100g?: number;
    minCarbPer100g?: number;
    minProteinPer100g?: number; // e.g., whey protein should have >40g protein
}> = [
        // Ice/water should have ~0 calories (catches a candy brand named for ice cubes)
        {
            ingredients: ['ice', 'ice cubes', 'ice cube', 'crushed ice', 'shaved ice', 'water'],
            maxCalPer100g: 5,  // Allow tiny margin for measurement error
        },
        // Legumes should be low-fat (< 2g per 100g)
        {
            ingredients: ['lentils', 'lentil', 'chickpeas', 'chickpea', 'black beans', 'kidney beans', 'pinto beans'],
            maxFatPer100g: 3,  // Allow slight margin
        },
        // Olives should be high-fat, low-carb
        {
            ingredients: ['olives', 'olive', 'kalamata'],
            minFatPer100g: 8,
            maxCarbPer100g: 8,
        },
        // Raw vegetables should be very low-fat
        // NOTE: Potato can have 2-3g fat/100g depending on data source (FDC reports 2.4g)
        {
            ingredients: ['potato', 'potatoes', 'carrot', 'carrots', 'broccoli', 'spinach', 'lettuce'],
            maxFatPer100g: 5,
        },
        // Fresh berries & cherries should be low-calorie (catches processed/dried products like FRUTSTIX or dried sweetened cherries)
        {
            ingredients: ['strawberry', 'strawberries', 'blueberry', 'blueberries', 'raspberry', 'raspberries', 'blackberry', 'blackberries', 'berry', 'berries', 'cherry', 'cherries', 'pitted cherries', 'sweet cherries'],
            maxCalPer100g: 80,  // Fresh berries are ~30-50, cherries ~63 kcal/100g. Dried are 300+
        },
        // Protein powders should have high protein, low carbs (catches wrong macro profiles)
        {
            ingredients: ['whey protein', 'protein powder', 'whey isolate', 'casein protein', 'protein isolate'],
            minProteinPer100g: 40,  // Protein powders should be at least 40% protein
            maxCarbPer100g: 35,     // Should not be mostly carbs
        },
        // Unsweetened coconut milk BEVERAGE should be low-calorie (not canned coconut cream)
        {
            ingredients: ['unsweetened coconut milk', 'coconut milk unsweetened'],
            maxCalPer100g: 50,  // Carton coconut milk is ~15-25 kcal/100g, canned cream is ~190+
        },
        // Sugar substitutes / sweeteners should be very low calorie
        // Pure sucralose/stevia/aspartame packets are ~0-4 kcal
        // Bulked sweeteners with maltodextrin (like the sugar-substitute record named above) are higher
        // but should still be under ~100 kcal/100g (vs sugar at 400 kcal/100g)
        {
            ingredients: ['sugar substitute', 'sweetener', 'splenda', 'stevia', 'sucralose', 'aspartame', 'monk fruit', 'erythritol'],
            maxCalPer100g: 100,  // Even bulked sweeteners should be well under regular sugar's 400 kcal/100g
        },
        // Ground beef 85% lean should have max ~18g fat/100g (15% fat + margin)
        // This catches cases where user specifies "ground beef" and we normalize to "85% lean"
        // but the API returns a fattier product like 70/30 or 73/27
        // USDA 85% lean raw: ~215 kcal/100g, 15g fat, 20g protein
        // USDA 70% lean raw: ~332 kcal/100g, 30g fat, 14g protein
        // Note: Uses partial matching - "ground beef 85 lean" will match "ground beef 85"
        {
            ingredients: ['ground beef 85', 'ground beef 85%', '85/15 ground beef', '85% lean ground beef', '85 lean ground beef', 'ground beef 85 lean'],
            maxFatPer100g: 20,  // Allow some margin for cooking method variance
            maxCalPer100g: 260, // 85% lean should be under 220 kcal, this allows some margin
        },
        // Dried spices/seasonings should have reasonable calorie density
        // Pure dried peppers, herbs, and spices are typically ~280-320 kcal/100g
        // Catches products with incorrect/inflated nutrition data
        {
            ingredients: ['pepper flakes', 'crushed red pepper', 'red pepper flakes', 'chili flakes', 'cayenne',
                'paprika', 'cumin', 'oregano', 'basil', 'thyme', 'rosemary', 'sage', 'garlic powder',
                'onion powder', 'cinnamon', 'nutmeg', 'ginger powder', 'turmeric', 'curry powder',
                'chili powder', 'black pepper', 'white pepper'],
            maxCalPer100g: 400,  // Pure dried spices are ~280-320 kcal/100g, allow margin
        },
        // Dark chocolate should match cocoa percentage - 70%+ has specific macro profile
        // 70% dark: ~550-600 kcal/100g, 40-45g carbs, 40-45g fat
        // Catches mapping to sweeter chocolates with higher carbs
        {
            ingredients: ['70% dark chocolate', '70% cocoa', '70% cacao', 'dark chocolate 70'],
            maxCarbPer100g: 50,  // 70% dark should have ~40-45g carbs, not 60g
        },
    ];

/**
 * Check if candidate has suspicious macros that don't match expected profile
 * for the queried ingredient. Returns true if macros are suspicious.
 */
export function hasSuspiciousMacros(
    query: string,
    candidateNutrients?: { calories?: number | null; protein?: number | null; carbs?: number | null; fat?: number | null } | null,
    options?: { ignoreCeilings?: boolean }
): boolean {
    if (!candidateNutrients) return false;  // No data = can't check
    // ignoreCeilings: when the query explicitly names a brand, the candidate is a
    // specific branded PRODUCT, so raw-produce upper bounds (a "strawberry" or
    // "spinach" flavor word capping calories at ~30–60/100g) don't apply — a
    // Frosted Strawberry Pop-Tart or a Starbucks Spinach Feta Wrap really is that
    // calorie-dense. The FLOOR checks (e.g. whey "protein" min-protein) are kept:
    // they catch a low-protein same-brand record winning a supplement query.
    const ignoreCeilings = options?.ignoreCeilings === true;

    const queryLower = query.toLowerCase();
    // Normalize common variations for matching
    const queryNormalized = queryLower
        .replace(/(\d+)\s*%/g, '$1')  // "85%" → "85"
        .replace(/-/g, ' ');  // "part-skim" → "part skim"

    for (const profile of INGREDIENT_MACRO_PROFILES) {
        // Check both exact includes AND normalized pattern matching
        const matchesIngredient = profile.ingredients.some(ing => {
            const ingNormalized = ing.replace(/(\d+)\s*%/g, '$1').replace(/-/g, ' ');
            // Use word boundary matching instead of includes() to prevent
            // substring collisions like "ice" matching "rice vinegar"
            const ingRegex = new RegExp(`\\b${ing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
            const ingNormRegex = new RegExp(`\\b${ingNormalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
            // Match if query contains ingredient pattern (with word boundaries) OR vice versa
            // This handles "ground beef 85 lean" matching "ground beef 85"
            return ingRegex.test(queryLower) ||
                ingNormRegex.test(queryNormalized) ||
                ingNormalized.includes(queryNormalized.split(' ').slice(0, 3).join(' ')); // First 3 words
        });

        if (!matchesIngredient) continue;

        // EXCLUSION: If the query contains a compound product term (yogurt, ice cream, jam, etc.),
        // skip produce-based macro profiles. "Strawberry banana greek yogurt" should NOT
        // be checked against the fresh strawberry profile (maxCalPer100g: 60).
        // The berry/produce is a FLAVOR component, not the main food.
        const COMPOUND_PRODUCT_TERMS = /\b(yogurt|yoghurt|ice cream|gelato|sorbet|smoothie|jam|jelly|preserve|marmalade|pie|cake|muffin|bread|cereal|granola|oatmeal|pancake|waffle|syrup|sauce|salsa|dressing|bar|cookie|pudding|mousse|parfait|protein bar|shake|wrap|sandwich|burrito|quesadilla|panini|flatbread|calzone|empanada|melt)\b/i;
        if (COMPOUND_PRODUCT_TERMS.test(queryLower)) continue;

        // Check calorie bounds (e.g., ice/water should have ~0 calories)
        if (!ignoreCeilings && profile.maxCalPer100g != null && candidateNutrients.calories != null) {
            if (candidateNutrients.calories > profile.maxCalPer100g) {
                return true; // Calories too high for this ingredient type
            }
        }

        // Check fat bounds
        if (!ignoreCeilings && profile.maxFatPer100g != null && candidateNutrients.fat != null) {
            if (candidateNutrients.fat > profile.maxFatPer100g) {
                return true; // Fat too high for this ingredient type
            }
        }
        if (profile.minFatPer100g != null && candidateNutrients.fat != null) {
            if (candidateNutrients.fat < profile.minFatPer100g) {
                return true; // Fat too low for this ingredient type (e.g., olives)
            }
        }

        // Check carb bounds
        if (!ignoreCeilings && profile.maxCarbPer100g != null && candidateNutrients.carbs != null) {
            if (candidateNutrients.carbs > profile.maxCarbPer100g) {
                return true; // Carbs too high
            }
        }
        if (profile.minCarbPer100g != null && candidateNutrients.carbs != null) {
            if (candidateNutrients.carbs < profile.minCarbPer100g) {
                return true; // Carbs too low
            }
        }

        // Check protein bounds (e.g., whey protein should have >40g protein per 100g)
        if (profile.minProteinPer100g != null && candidateNutrients.protein != null) {
            if (candidateNutrients.protein < profile.minProteinPer100g) {
                return true; // Protein too low for this ingredient type
            }
        }
    }

    return false;
}

/**
 * STRICT PHYSICS CHECK
 * Reject candidates with impossible nutrition data (e.g. >100g fat per 100g)
 * This catches bad data from the API (like a branded strawberry record carrying >100g carbs)
 */
export function hasImpossibleMacros(
    candidateNutrients?: { calories?: number | null; protein?: number | null; carbs?: number | null; fat?: number | null } | null
): boolean {
    if (!candidateNutrients) return false;

    // Allow small margin for rounding errors (e.g. 100.5g)
    const MAX_LIMIT = 102;

    if ((candidateNutrients.carbs ?? 0) > MAX_LIMIT) return true;
    if ((candidateNutrients.fat ?? 0) > MAX_LIMIT) return true;
    if ((candidateNutrients.protein ?? 0) > MAX_LIMIT) return true;

    // Calories: Pure fat is ~900kcal/100g. Pure alcohol is ~700. 
    // Anything over 950 is basically impossible.
    if ((candidateNutrients.calories ?? 0) > 950) return true;

    return false;
}

// ============================================================
// Null/Invalid Macro Validation
// ============================================================

// ============================================================
// MUST-HAVE-CALORIES Watchlist (inverted zero-calorie check)
// ============================================================
// Food categories where 0 kcal is ALWAYS corrupted data.
// If a candidate name matches one of these and has all-zero macros, reject it.
// Foods NOT matching (salt, baking soda, seasonings, etc.) are allowed through.
const MUST_HAVE_CALORIES_PATTERNS: RegExp[] = [
    // Produce & Vegetables
    /\b(onion|garlic|tomato|potato|carrot|spinach|kale|broccoli|cauliflower|celery|lettuce|cabbage|zucchini|squash|eggplant|artichoke|asparagus|beet|radish|turnip|parsnip|yam|pea|bean|lentil|chickpea|corn|mushroom|pepper|cucumber|avocado)s?\b/i,
    // Fruits
    /\b(apple|banana|orange|strawberr|blueberr|raspberr|blackberr|grape|mango|pineapple|peach|pear|plum|cherry|melon|watermelon|kiwi|lemon|lime|grapefruit|cranberr|fig|date|apricot|pomegranate|coconut|papaya)(?:y|ies|s)?\b/i,
    // Meats & Poultry
    /\b(beef|pork|chicken|turkey|lamb|veal|venison|bison|duck|goose|sausage|bacon|ham|steak|chop|rib|ground meat|mince)s?\b/i,
    // Seafood
    /\b(salmon|tuna|cod|tilapia|shrimp|prawn|crab|lobster|scallop|mussel|clam|oyster|anchov|sardine|fish|trout|bass|halibut|mahi|swordfish)(?:y|ies|s)?\b/i,
    // Dairy
    /\b(milk|cheese|yogurt|cream|butter|cream cheese|sour cream|cottage cheese|ricotta|mozzarella|cheddar|parmesan|brie|feta|gouda)\b/i,
    // Eggs
    /\b(egg|eggs)\b/i,
    // Grains & Starches
    /\b(rice|pasta|bread|flour|oat|wheat|barley|quinoa|couscous|bulgur|farro|millet|noodle|tortilla|cereal|granola|cracker|bagel|biscuit|roll|muffin|pancake|waffle)s?\b/i,
    // Oils & Fats
    /\b(oil|olive oil|canola oil|vegetable oil|coconut oil|sesame oil|peanut oil|shortening|lard|ghee|margarine)\b/i,
    // Nuts & Seeds
    /\b(almond|walnut|pecan|cashew|pistachio|peanut|hazelnut|macadamia|sunflower|pumpkin seed|chia|flax|hemp|sesame|pine nut)s?\b/i,
    // Sweeteners
    /\b(sugar|honey|maple syrup|agave|molasses|corn syrup|brown sugar|powdered sugar|confectioner)s?\b/i,
    // Legumes
    /\b(tofu|tempeh|edamame|soy|soybean)s?\b/i,
];

/**
 * A distilled spirit's panel IS ethanol energy: FatSecret's generic rum, vodka, gin and tequila records carry ethanol-only kcal
 * with protein = carbs = fat = 0, because ethanol (7 kcal/g) is not a macro. hasNullOrInvalidMacros()' caloric branch
 * reads exactly that shape ("P = 0, C = 0, fat explains < 50 %") as a missing macro and deleted every one of them at the
 * token filter, so `rum` / `shot of rum` billed an OFF "Rum ckae" (398 kcal/100 g), `vodka` an unrelated branded record and
 * `gin` a ginger candy record, while `whiskey` resolved to FatSecret's generic whiskey record only because its panel carries
 * a trace of carbs (s461 pd-ident). `ron` is the Spanish word (`un ron` normalizes to `rum`, but this check reads the raw
 * line). The waiver needs BOTH sides to name a spirit (the line AND the candidate name) and a panel
 * with fat = 0 too, so a corrupt caloric row named for anything else still fails, and a liqueur, beer, wine or cocktail
 * never reaches this branch (they carry carbs). Admit-only: it never ranks anything. Same physics as
 * nonAlcoholicDrinkReason() in macro-plausibility.ts (kcal minus Atwater = the alcohol share).
 */
export const SPIRIT_WORD_RE = /\b(?:vodka|whiske?y|rum|ron|gin|tequila|mezcal|brandy|cognac|bourbon|scotch|liquor|spirits?|schnapps|absinthe|grappa|pisco|cacha[cç]a|ouzo|soju|shochu|baijiu|aquavit)\b/i;
export function isSpiritPanelForSpiritLine(
    nutrients: { fat?: number | null },
    candidateName?: string,
    queryLine?: string
): boolean {
    if (!candidateName || queryLine == null) return false;
    if ((nutrients.fat ?? 0) !== 0) return false;
    return SPIRIT_WORD_RE.test(candidateName) && SPIRIT_WORD_RE.test(queryLine);
}

/**
 * A zero-calorie MARKER word: the label (or the user) is saying the product is
 * the diet / zero / sugar-free variant. On its own it proves nothing — "Zero
 * Sugar Creamer" still has calories — so it never waives anything by itself.
 * hasNullOrInvalidMacros() uses it only for the ALL-ZERO branch, and only when
 * BOTH the user's line AND the candidate name carry one (see the header there).
 */
export const ZERO_CAL_MARKER_RE = /\b(diet|zero|sugar[\s-]*free|no[\s-]+sugar)\b/i;

/**
 * The marker waiver's COVERAGE condition. A marker on both sides is not enough:
 * a record from another product line of the same brand carries `zero` and was admitted for
 * `gatorade zero glacier cherry`, where it outranked the right record (winner
 * gate c6970-zerocal, 2026-10-25: fs_26665706 ->
 * fs_1395249). So the candidate must also COVER the line: every line token left
 * after dropping the marker words, the detected brand's tokens, purely numeric
 * tokens, units (STOP_WORDS) and WAIVER_STOPWORDS must appear among the
 * candidate NAME's tokens. Tokens on both sides are lowercased and split on
 * /[^a-z0-9]+/ — that fold is load-bearing: a name spelling "Dr." must give `dr`,
 * not `dr.`. The name only, not the brand: hasNullOrInvalidMacros() receives no
 * brandName, and widening its four call sites would move the transcribed
 * caller. Name-only is the stricter reading — it admits a subset.
 */
const WAIVER_STOPWORDS = new Set(['a', 'an', 'the', 'of', 'with', 'in', 'from', 'my', 'some', 'one']);
const waiverTokens = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
export function candidateCoversZeroCalLine(candidateName: string, queryLine: string): boolean {
    const markerFree = queryLine.toLowerCase().replace(new RegExp(ZERO_CAL_MARKER_RE.source, 'gi'), ' ');
    const brand = detectBrandInQuery(queryLine).matchedBrand;
    const brandTokens = new Set(brand ? waiverTokens(brand) : []);
    const nameTokens = new Set(waiverTokens(candidateName));
    return waiverTokens(markerFree)
        .filter(t => !/^[0-9]+$/.test(t) && !brandTokens.has(t) && !STOP_WORDS.has(t) && !WAIVER_STOPWORDS.has(t))
        .every(t => nameTokens.has(t));
}

/**
 * Check if a food name belongs to a category that MUST have calories.
 * Foods like salt, baking soda, and seasonings legitimately have 0 kcal
 * and are NOT covered by this list.
 */
function isFoodThatMustHaveCalories(candidateName?: string): boolean {
    if (!candidateName) return false; // No name = can't check, allow through
    return MUST_HAVE_CALORIES_PATTERNS.some(pattern => pattern.test(candidateName));
}

/**
 * Check if nutrition data has null or invalid macros (data quality issue).
 * Foods with null macros should be rejected from selection.
 * 
 * We are stricter for foods with significant calories - they should have
 * both protein AND carbs data (since these are the main calorie sources).
 * 
 * NOTE: If no nutrition data exists at all, we return FALSE (not invalid),
 * since we can't validate what we don't have. The data will be validated
 * later when the candidate is hydrated with full nutrition info.
 * 
 * THE ZERO-CALORIE MARKER WAIVER (queryLine). The all-zero branch below deletes
 * any 0/0/0/0 panel whose NAME matches MUST_HAVE_CALORIES_PATTERNS, and those
 * lists carry `pepper`, `grape`, `cherry` and `sugar`. So the genuine 0-kcal
 * drinks — fs_51053, fs_1627897,
 * fs_35448222 and fs_1683050, each named with one of those words — arrive
 * from the FatSecret lane at API rank #1 for exactly those lines and are deleted
 * before ranking, and a floor-hit sugared panel wins instead. The only waiver was
 * isExplicitlyZeroCal, which reads the name alone. MEASURED 2026-10-22 (s366) on
 * the box: 291 stored FatSecretFood rows carry an all-zero panel; the rule drops
 * 94 of them; 24 of those 94 carry a marker word and ALL 24 are genuine 0-kcal
 * drinks (diet or zero variants of sodas and sports drinks, several stored
 * more than once). The 94/24 split is the 291 names run through
 * MUST_HAVE_CALORIES_PATTERNS and ZERO_CAL_MARKER_RE; the 291, and the 55 of them
 * with a marker, re-derive (re-run 2026-10-24: 55 | 291) with
 *   SELECT count(*) FILTER (WHERE name ~* '\m(diet|zero|sugar[[:space:]-]*free|no[[:space:]-]+sugar)\M'),
 *          count(*)
 *     FROM "FatSecretFood"
 *    WHERE "nutrientsPer100g"::text <> '{}'
 *      AND coalesce(("nutrientsPer100g"->>'calories')::float, -1) = 0
 *      AND coalesce(("nutrientsPer100g"->>'protein')::float, 0) = 0
 *      AND coalesce(("nutrientsPer100g"->>'carbs')::float, 0) = 0
 *      AND coalesce(("nutrientsPer100g"->>'fat')::float, 0) = 0;
 * So the all-zero branch does NOT reject when the caller passes the line and
 * ZERO_CAL_MARKER_RE matches BOTH the line and the candidate name, AND the name
 * covers the line (candidateCoversZeroCalLine(), above). Both markers, because
 * either alone is the corrupt shape this branch exists for: `diet pepper` must
 * not admit an all-zero crushed red pepper record, and a plain `dr pepper` must not
 * admit an all-zero diet-soda record. Admit-only: this never ranks anything.
 * A call WITHOUT the line (the FDC cache check has no name either) is unchanged.
 * The line must reach EVERY caller that has it in scope — the token filter, the
 * mapper's Step 3c, and both cache-validity reads — or a downstream copy of the
 * same check re-deletes (or escapes) what the first one admitted.
 *
 * @param nutrients - The nutrition data to check
 * @param candidateName - Optional candidate food name, used to check if
 *   the food belongs to a category that MUST have calories (for the all-zero check)
 * @param queryLine - Optional raw user line; enables the zero-calorie marker
 *   waiver on the all-zero check (see above)
 */
export function hasNullOrInvalidMacros(
    nutrients?: { kcal?: number | null; calories?: number | null; protein?: number | null; carbs?: number | null; fat?: number | null; fiber?: number | null } | null,
    candidateName?: string,
    queryLine?: string
): boolean {
    // If nutrients object doesn't exist, we can't validate - allow through
    // (will be validated after hydration when we have actual data)
    if (!nutrients) return false;

    // Check for kcal (we accept either kcal or calories field)
    const calories = nutrients.kcal ?? nutrients.calories;

    // REJECT candidates where ALL key nutrition values are null/undefined
    // This catches bad data like a chain's green onion record where all values are undefined
    // Real foods should have at least calories defined
    const allNull = calories == null &&
        nutrients.protein == null &&
        nutrients.carbs == null &&
        nutrients.fat == null;
    if (allNull) {
        return true; // Bad data - no nutrition info at all
    }

    // If no calorie data but some macros exist, skip further validation
    // (partial data is better than no data)
    if (calories == null) return false;

    // Reject if ALL macros are null (at least one should be present)
    if (nutrients.protein == null && nutrients.carbs == null && nutrients.fat == null) {
        return true;
    }

    // For foods with significant calories (>50 kcal/100g), we need BOTH protein AND carbs
    // This catches cases like a red-lentil record with a little fat but null protein/carbs
    // (A high-kcal food whose fat explains little of it can't be valid - macros don't add up)
    if (calories > 50) {
        // If protein AND carbs are both null, that's suspicious for a caloric food
        if (nutrients.protein == null && nutrients.carbs == null) {
            return true;
        }
        // ALSO: If protein AND carbs are BOTH ZERO, that's equally suspicious
        // This catches corrupted data like a red-lentil record with P:0, C:0, little fat, high kcal
        // Real lentils have ~25g protein and ~60g carbs per 100g.
        //
        // THE TEST IS WHETHER A MACRO IS MISSING, SO ASK THAT — do not proxy it
        // with a flat fat threshold. The proxy this replaces was `fat <= 50`,
        // whose stated intent was to exempt "pure-fat foods (oils, butter, lard,
        // ghee)". That description is a category, and the predicate is a
        // quantity, so every genuine LOW-fat food with no sugar and no protein
        // was deleted as corrupted data — the whole zero-sugar / sugar-free
        // creamer, syrup and dressing class. Measured 2026-08-31 on the live
        // corpus: the old predicate fires on 2,262 `OffFood` rows, and on 2,242
        // of them (99.1%) the fat ALONE accounts for the stated calories to
        // within +/-30%, i.e. nothing is missing and the rejection is wrong. Of
        // the 20 it catches that fail that test, 12 are olives, seaweed and hot
        // sauce; only the 8 carrying fat = 0 (spices, herb tea, L-carnitine) are
        // the shape the comment above describes. Re-derive:
        //   SELECT count(*) FILTER (WHERE f*9 BETWEEN k*0.7 AND k*1.3), count(*)
        //     FROM (SELECT ("nutrientsPer100g"->>'calories')::float k,
        //                  ("nutrientsPer100g"->>'protein')::float p,
        //                  ("nutrientsPer100g"->>'carbs')::float c,
        //                  ("nutrientsPer100g"->>'fat')::float f FROM "OffFood"
        //           WHERE "nutrientsPer100g"->>'calories' IS NOT NULL) n
        //    WHERE k > 50 AND p = 0 AND c = 0 AND f <= 50;
        //
        // The live defect it caused: `2 tbsp coffee mate zero sugar French
        // vanilla` deleted `off_0050000659302` "French Vanilla Zero Sugar
        // Creamer" [Coffee mate] (66.7 kcal, P0 C0 F6.67 — a correct label) at
        // the token filter, leaving the brand-gapped REGULAR product
        // `off_0050017322756` at 233.3 kcal/100 g to win, and billed a real
        // alpha user 70 kcal for 20 (ASC AGiI-O, punch #38).
        //
        // The replacement keeps every true positive the guard was written for:
        // that red-lentil record's fat explains well under a tenth of its kcal,
        // so this still fires. A pure-fat oil at 100 g / 900 kcal
        // explains 100% and is exempt without needing to be named.
        const fatValue = nutrients.fat ?? 0;
        const caloriesExplainedByFat = fatValue * 9;
        if ((nutrients.protein ?? 0) === 0 && (nutrients.carbs ?? 0) === 0
            && caloriesExplainedByFat < calories * 0.5
            && !isSpiritPanelForSpiritLine(nutrients, candidateName, queryLine)) {
            return true;
        }
    }

    // Reject all-zero nutrition ONLY for foods that MUST have calories.
    // Foods like salt, baking soda, and seasonings legitimately have 0 kcal.
    // Only flag produce, meats, dairy, grains, etc. where 0 kcal is corrupted data
    // (e.g., a chain's green onion record with an all-zero panel — real green onions have ~32 kcal/100g)
    const allZero = calories === 0 &&
        (nutrients.protein ?? 0) === 0 &&
        (nutrients.carbs ?? 0) === 0 &&
        (nutrients.fat ?? 0) === 0;
    // Foods explicitly labeled "no calorie" or "zero calorie", or are known zero-calorie portions like cooking spray
    const nameForCheck = (candidateName || '').toLowerCase();
    const isExplicitlyZeroCal = /\b(no|zero)\s*calorie\b/i.test(nameForCheck) ||
        /\b(cooking\s*spray|pan\s*spray|baking\s*spray|spray\s*oil|oil\s*spray)\b/i.test(nameForCheck);
    // The marker waiver — see the function header. Needs the line AND the name.
    const isMarkedZeroCalOnBothSides = queryLine != null
        && ZERO_CAL_MARKER_RE.test(nameForCheck)
        && ZERO_CAL_MARKER_RE.test(queryLine)
        && candidateCoversZeroCalLine(nameForCheck, queryLine);
    if (allZero && !isExplicitlyZeroCal && !isMarkedZeroCalOnBothSides && isFoodThatMustHaveCalories(candidateName)) {
        return true;
    }

    // ============================================================
    // MACRO/CALORIE CONSISTENCY CHECK
    // ============================================================
    // Reject foods where macros and calories are inconsistent.
    // Two cases:
    // 1. Reported calories > 0, but computed calories from macros > 2x reported (GOLCHIN Jalapeño)
    // 2. Reported calories = 0, but macros imply significant calories (CRUSHED RED PEPPER CENTO: 0kcal, 91g carbs)

    const protein = nutrients.protein ?? 0;
    const carbs = nutrients.carbs ?? 0;
    const fat = nutrients.fat ?? 0;
    const fiber = nutrients.fiber ?? 0;

    // FIBRE. A US label reports TOTAL carbohydrate with fibre inside it, and
    // fibre yields ~0-2 kcal/g rather than 4 — so charging the whole carb figure
    // at 4 kcal/g systematically OVER-computes exactly the labels that lead with
    // fibre, and this check then reads them as corrupt. Measured 2026-08-28:
    // 477 retrieval-eligible OffFood rows fail this check on total carbs, 367 of
    // them carrying fibre >= 10 g/100 g. The class is every high-fibre product on
    // the shelf: `off_0856711006509` "Inked Keto Sourdough" (111 kcal, P 14.8,
    // C 40.7 of which 37 g fibre, F 3.7) computes 255.3 against a 222 ceiling and
    // is DELETED BEFORE RANKING — filterCandidatesByTokens calls this
    // unconditionally, so no ranking change can reach it. On net carbs it
    // computes 107.3 and is admitted. All seven 111-kcal Inked sourdough rows
    // fail identically.
    //
    // The rejection must hold on BOTH readings of the label, so the check is
    // charged on net carbs — the lower of the two — and stays admit-only.
    //
    // NOT relaxed when fibre EXCEEDS carbs. That is physically impossible and a
    // different defect (10,053 corpus rows, 1.22%, queued separately); granting
    // it the largest possible relaxation on the strength of an incoherent label
    // would let this fix quietly adopt a population it was never measured on.
    const chargeableCarbs = fiber > 0 && fiber <= carbs ? carbs - fiber : carbs;

    // Only check if we have at least one macro value
    if (protein > 0 || carbs > 0 || fat > 0) {
        const computedCalories = (protein * 4) + (chargeableCarbs * 4) + (fat * 9);

        if (calories > 0) {
            // Case 1: If computed is more than 2x reported, macros are clearly wrong
            // (e.g., carbs alone computing about ten times the reported kcal)
            if (computedCalories > calories * 2) {
                return true;  // Bad data - macros don't match calories
            }
        } else {
            // Case 2: calories = 0 but macros imply significant calories (> 10 kcal)
            // e.g., CRUSHED RED PEPPER CENTO: 0kcal but 91g carbs = 364 computed kcal
            // Allow small tolerance for trace amounts (< 10 computed kcal)
            //
            // EXCEPTION: Zero-calorie sweeteners (Splenda, Stevia, etc.) legitimately have
            // calories=0 with high carbs (e.g., 100g maltodextrin/dextrose bulking agent).
            // The serving is tiny (~1g), so per-100g carbs are high but actual calories are 0.
            const nameLower = (candidateName || '').toLowerCase();
            const isSweetener = /\b(sweetener|stevia|splenda|sucralose|aspartame|saccharin|erythritol)\b/.test(nameLower)
                || /\bno\s*calorie\b/.test(nameLower)
                || /\bzero\s*calorie\b/.test(nameLower)
                || /\bsugar\s*substitute\b/.test(nameLower);
            if (computedCalories > 10 && !isSweetener) {
                return true;  // Bad data - has macros but 0 calories
            }
        }
    }

    return false;
}


// ============================================================
// Simple Ingredient → Processed Product Validation
// ============================================================

// Categories of simple ingredients with expected calorie ranges
// Used to catch when fresh ingredients map to processed products
const SIMPLE_INGREDIENT_CATEGORIES: Array<{
    terms: string[];           // Terms that identify this category
    maxCalPer100g: number;     // Max expected calories for this category
    description: string;       // For logging
    processedIndicators: string[];  // Words that suggest processed product
}> = [
        // Fresh vegetables and produce (<60 kcal/100g typically)
        {
            terms: [
                'pepper', 'peppers', 'chili', 'chilli', 'chile', 'jalapeno', 'serrano', 'habanero',
                'tomato', 'tomatoes', 'onion', 'onions', 'garlic', 'ginger',
                'carrot', 'carrots', 'celery', 'cucumber', 'lettuce', 'spinach', 'kale',
                'broccoli', 'cauliflower', 'cabbage', 'zucchini', 'squash', 'eggplant',
                'mushroom', 'mushrooms', 'asparagus', 'artichoke', 'leek', 'leeks',
                'radish', 'radishes', 'turnip', 'turnips', 'beet', 'beets',
                'green bean', 'green beans', 'snap peas', 'snow peas',
            ],
            maxCalPer100g: 80,  // Fresh veg is typically 10-50 kcal/100g
            description: 'fresh_vegetable',
            processedIndicators: ['cream cheese', 'spread', 'dip', 'sauce', 'dressing', 'chips', 'fried', 'battered'],
        },
        // Fresh herbs (<50 kcal/100g)
        {
            terms: [
                'basil', 'cilantro', 'parsley', 'mint', 'oregano', 'thyme', 'rosemary',
                'dill', 'chives', 'tarragon', 'sage', 'bay leaf', 'bay leaves',
            ],
            maxCalPer100g: 60,
            description: 'fresh_herb',
            processedIndicators: ['pesto', 'sauce', 'dressing', 'spread', 'butter'],
        },
        // Fresh fruits (<80 kcal/100g typically)
        {
            terms: [
                'lemon', 'lime', 'orange', 'grapefruit', 'tangerine',
                'apple', 'pear', 'peach', 'plum', 'apricot', 'nectarine',
                'strawberry', 'strawberries', 'blueberry', 'blueberries',
                'raspberry', 'raspberries', 'blackberry', 'blackberries',
                'grape', 'grapes', 'cherry', 'cherries',
                'watermelon', 'cantaloupe', 'honeydew', 'melon',
                'pineapple', 'mango', 'papaya', 'kiwi',
            ],
            maxCalPer100g: 80,
            description: 'fresh_fruit',
            processedIndicators: ['jam', 'jelly', 'preserve', 'syrup', 'candy', 'dried', 'juice', 'pie', 'cake', 'smoothie'],
        },
        // Raw proteins (<200 kcal/100g for lean cuts)
        {
            terms: [
                'chicken breast', 'turkey breast', 'pork tenderloin', 'beef sirloin',
                'fish fillet', 'salmon fillet', 'tilapia', 'cod', 'halibut',
                'shrimp', 'prawns', 'scallops', 'crab', 'lobster',
                'tofu', 'tempeh', 'seitan',
            ],
            maxCalPer100g: 220,
            description: 'raw_protein',
            processedIndicators: ['breaded', 'battered', 'fried', 'nugget', 'patty', 'burger', 'stick', 'finger'],
        },
        // Spices and dried seasonings (<350 kcal/100g but usually used in tiny amounts)
        {
            terms: [
                'cumin', 'coriander seed', 'turmeric', 'paprika', 'curry powder',
                'chili powder', 'cayenne', 'cinnamon', 'nutmeg', 'clove', 'cloves',
                'cardamom', 'allspice', 'ginger powder', 'garlic powder', 'onion powder',
            ],
            maxCalPer100g: 400,
            description: 'spice',
            processedIndicators: ['blend', 'mix', 'rub', 'with', 'flavored'],
        },
        // Fresh dairy basics (<100 kcal/100g for milk/yogurt)
        {
            terms: [
                'milk', 'skim milk', 'lowfat milk', 'nonfat milk',
                'buttermilk', 'kefir',
            ],
            maxCalPer100g: 80,
            description: 'fresh_dairy_liquid',
            processedIndicators: ['shake', 'smoothie', 'ice cream', 'frozen', 'chocolate', 'flavored'],
        },
        // Eggs (<160 kcal/100g)
        {
            terms: ['egg', 'eggs', 'egg white', 'egg whites', 'egg yolk', 'egg yolks'],
            maxCalPer100g: 180,
            description: 'egg',
            processedIndicators: ['sandwich', 'muffin', 'biscuit', 'mcmuffin', 'croissant', 'burrito'],
        },
        // Grains dry (<380 kcal/100g)
        {
            terms: [
                'rice', 'quinoa', 'oats', 'barley', 'bulgur', 'couscous',
                'farro', 'millet', 'buckwheat',
            ],
            maxCalPer100g: 400,
            description: 'dry_grain',
            processedIndicators: ['cake', 'pudding', 'cereal bar', 'granola bar', 'crispy', 'puffed'],
        },
        // Legumes dry (<360 kcal/100g)
        {
            terms: [
                'lentil', 'lentils', 'chickpea', 'chickpeas', 'black beans',
                'kidney beans', 'pinto beans', 'navy beans', 'cannellini',
                'split peas', 'dal', 'dhal',
            ],
            maxCalPer100g: 380,
            description: 'legume',
            processedIndicators: ['hummus', 'falafel', 'burger', 'patty', 'chips', 'snack'],
        },
    ];

/**
 * Check if a simple ingredient query is incorrectly matching a processed product.
 * 
 * e.g., "chili peppers" (fresh veg, ~40 kcal) → "Chilli Peppers Cream Cheese" (233 kcal) = MISMATCH
 * e.g., "strawberries" (fresh fruit, ~32 kcal) → a strawberry jam record (several times that) = MISMATCH
 * 
 * Used both for candidate filtering AND alias validation.
 */
export function isSimpleIngredientToProcessedMismatch(
    query: string,
    candidateName: string,
    nutrients?: { kcal?: number | null; calories?: number | null } | null
): boolean {
    const queryLower = query.toLowerCase().trim();
    const candidateLower = candidateName.toLowerCase();

    // Only apply to simple queries (1-3 words)
    const queryWords = queryLower.split(/\s+/).filter(w => w.length > 2);
    if (queryWords.length > 4) return false;

    const caloriesPer100g = nutrients?.kcal ?? nutrients?.calories;

    for (const category of SIMPLE_INGREDIENT_CATEGORIES) {
        // Check if query matches this category
        const matchesTerm = category.terms.some(term =>
            queryLower.includes(term) || term.includes(queryLower)
        );

        if (!matchesTerm) continue;

        // Check 1: If we have calorie data and it exceeds threshold + candidate has processed indicators
        if (caloriesPer100g != null && caloriesPer100g > category.maxCalPer100g) {
            const hasProcessedIndicator = category.processedIndicators.some(ind =>
                candidateLower.includes(ind)
            );
            if (hasProcessedIndicator) {
                return true;  // Clear mismatch: high-cal processed product for simple ingredient
            }
        }

        // Check 2: Even without calorie data, flag if candidate has processed indicators
        // AND the calorie threshold is low (fresh produce/herbs)
        if (category.maxCalPer100g <= 100) {
            const hasProcessedIndicator = category.processedIndicators.some(ind =>
                candidateLower.includes(ind)
            );
            // Also check if query starts with candidate (good) vs candidate having extra product words
            const candidateHasExtraProductWords = candidateLower.length > queryLower.length + 20;

            if (hasProcessedIndicator && candidateHasExtraProductWords) {
                return true;
            }
        }
    }

    return false;
}

// `validateAliasMapping()` lived here until 2026-08-01. Its only consumer was
// the Step 6 alias loop in map-ingredient-with-fallback.ts, deleted with it
// (see the comment there): the loop wrote no synonym keys, only re-UPDATEd the
// primary row. All four checks it composed remain exported.
// isCategoryMismatch, isFoodTypeMismatch and hasNullOrInvalidMacros still have
// live consumers; isSimpleIngredientToProcessedMismatch is left with none by
// this removal — kept deliberately rather than widening the deletion, but it is
// dead weight and a fair thing to retire in a later pass.

// ============================================================
// Replacement/Replacer Mismatch (e.g., "egg replacer" vs "egg")
// ============================================================

const REPLACER_TERMS = [
    'replacer',
    'replacement',
    'substitute',
    'substitution',
];

export function isReplacementMismatch(
    query: string,
    candidateName: string,
    candidateBrand?: string | null
): boolean {
    const queryLower = query.toLowerCase();
    const candidateLower = [candidateName, candidateBrand].filter(Boolean).join(' ').toLowerCase();

    const queryWantsReplacement = REPLACER_TERMS.some(term => queryLower.includes(term));
    if (!queryWantsReplacement) return false;

    const candidateHasReplacement = REPLACER_TERMS.some(term => candidateLower.includes(term));
    return !candidateHasReplacement;
}


/**
 * Detect if a single-ingredient query incorrectly matches a multi-ingredient product
 * e.g., "green chilies" should NOT match "Diced Tomatoes & Green Chilies"
 * 
 * The query ingredient appears in the product, but it's NOT the primary ingredient.
 */
export function isMultiIngredientMismatch(normalizedName: string, candidateName: string): boolean {
    const queryLower = normalizedName.toLowerCase().trim();
    const candidateLower = candidateName.toLowerCase().trim();

    // Only apply to simple queries (1-2 words after filtering stop words)
    const queryWords = queryLower.split(/\s+/).filter(w => w.length > 2);
    if (queryWords.length > 3) return false; // Complex query, skip check

    // Check for multi-ingredient patterns: "X & Y", "X and Y", "X with Y"
    const multiMatch = candidateLower.match(/^(.+?)\s+(&|and|with)\s+(.+)$/i);
    if (!multiMatch) return false; // Not a multi-ingredient product

    const beforeConnector = multiMatch[1];
    const afterConnector = multiMatch[3];

    // This branch's premise is that the QUERY is a single ingredient appearing
    // in the candidate only as the SECONDARY component — "cheese" must not be
    // answered by "Mac and Cheese". That premise is false when the query is
    // itself an "X and Y" compound: the user asked for the dish, and the dish's
    // own last token naturally sits in the after-connector half.
    //
    // Without this guard the function returned true for a candidate whose name
    // is byte-identical to the query. "mac and cheese" split the candidate into
    // before="mac" / after="cheese", found queryMainToken "cheese" in the after
    // half and not the before half, and rejected EVERY candidate — including
    // the record literally named "Mac and Cheese" — leaving strict and relaxed
    // pools both empty and dropping the line to AI backfill at 28g/90kcal
    // against a real ~200g/~400kcal serving.
    //
    // The REVERSE CHECK below is what adjudicates compound queries, and it
    // still rejects a candidate matching only ONE side ("tomato and green chili
    // mix" vs "green raw tomatoes"), so narrowing here does not reopen that case.
    const queryIsCompound = /^(.+?)\s+(&|and|with)\s+(.+)$/i.test(queryLower);

    if (!queryIsCompound) {
        // Check if query matches the part AFTER the connector (secondary ingredient)
        const queryMainToken = queryWords[queryWords.length - 1]; // Last word is usually the main ingredient

        // If query's main token is in the "after" part but NOT in the "before" part,
        // the query is a secondary ingredient in this mixed product
        const inAfter = afterConnector.includes(queryMainToken);
        const inBefore = beforeConnector.includes(queryMainToken);

        if (inAfter && !inBefore) {
            return true; // Mismatch - query is secondary ingredient
        }
    }

    // REVERSE CHECK: If the QUERY contains "and"/"&"/"with" (is itself multi-ingredient),
    // reject single-ingredient candidates that only match ONE component.
    // e.g., "tomato and green chili mix" should NOT match "green raw tomatoes"
    // (candidate only has "tomato" but not "chili")
    const queryMultiMatch = queryLower.match(/^(.+?)\s+(&|and|with)\s+(.+)$/i);
    if (queryMultiMatch) {
        const queryBefore = queryMultiMatch[1];
        const queryAfter = queryMultiMatch[3];
        // Get significant words from each part
        const beforeWords = queryBefore.split(/\s+/).filter(w => w.length > 2 && !STOP_WORDS_SET.has(w));
        const afterWords = queryAfter.split(/\s+/).filter(w => w.length > 2 && !STOP_WORDS_SET.has(w));

        if (beforeWords.length > 0 && afterWords.length > 0) {
            const hasBeforeInCandidate = beforeWords.some(w => candidateLower.includes(w));
            const hasAfterInCandidate = afterWords.some(w => candidateLower.includes(w));
            // If candidate only matches ONE side of the "X and Y" query, it's incomplete
            if ((hasBeforeInCandidate && !hasAfterInCandidate) || (!hasBeforeInCandidate && hasAfterInCandidate)) {
                return true; // Mismatch - candidate only matches one component of multi-ingredient query
            }
        }
    }

    return false;
}

// Stop words set for multi-ingredient reverse check
const STOP_WORDS_SET = new Set([
    'raw', 'fresh', 'dried', 'dry', 'frozen', 'organic', 'natural', 'pure',
    'whole', 'ground', 'chopped', 'diced', 'sliced', 'minced', 'crushed',
    'green', 'red', 'yellow', 'white', 'black', 'mix',
]);

// ============================================================
// Meal/Product Mismatch
// ============================================================

/**
 * Detect if a raw ingredient query incorrectly matches a branded meal/dish.
 * e.g., "orange zest" should NOT match "ORANGE ZEST CHICKEN (HEALTHY CHOICE)"
 *       "cinnamon sticks" should NOT match a frozen-pizza brand's dessert sticks
 *       "yellow zucchini" should NOT match "Zucchini Lasagna"
 */

// Meal/dish words that indicate a prepared product, not a raw ingredient
const MEAL_PRODUCT_WORDS = new Set([
    // Proteins (these are DISHES, not to be confused with raw meat queries)
    'chicken', 'beef', 'pork', 'turkey', 'lamb', 'steak', 'meatball',
    'meatloaf', 'nugget', 'nuggets', 'tender', 'tenders', 'patty', 'patties',
    // Prepared dishes
    'lasagna', 'casserole', 'stew', 'risotto', 'paella', 'curry',
    'burrito', 'taco', 'enchilada', 'quesadilla', 'fajita',
    'pizza', 'calzone', 'stromboli',
    'dumpling', 'dumplings', 'wonton', 'wontons',
    // Baked goods
    'cake', 'cookie', 'cookies', 'brownie', 'brownies',
    'muffin', 'muffins', 'scone', 'scones', 'croissant',
    'pie', 'pastry', 'pastries',
    // Meal descriptors
    'dinner', 'lunch', 'breakfast', 'entree', 'meal',
    'bowl', 'wrap', 'sandwich',
    // Processed/frozen
    'frozen', 'medley', 'blend',
    // Side dish products
    'icing', 'frosting', 'dipping',
]);

// A RAW_INGREDIENT_INDICATORS set used to sit here — declared, referenced
// nowhere, and encoding the documented intent of the restaurant-brand rule
// below ("only reject if the query looks like a raw ingredient"). The A26(i)
// census IMPLEMENTED it as arm K6 and measured 0.58 : 1 fix:break, so reviving
// it is refuted rather than free; it is deleted here so the next reader does
// not rediscover it as an easy win. Owner:
// mobile sync-docs/reports/2026-08-28_a26i-the-meal-product-guard-census.md §5.

// Known restaurant/fast-food brands that sell prepared products, not raw ingredients
const RESTAURANT_BRANDS = [
    'digiorno', "digorno", 'pizza hut', 'dominos', "domino's",
    'mcdonald', "mcdonald's", 'burger king', 'wendy', "wendy's",
    'taco bell', 'subway', 'chick-fil-a', 'popeyes', "popeye's",
    'kfc', 'panda express', 'chipotle', 'olive garden',
    'applebee', "applebee's", 'chili\'s', 'outback',
    'panera', 'starbucks', 'dunkin', "dunkin'",
    'healthy choice', 'lean cuisine', 'stouffer', "stouffer's",
    'marie callender', 'hot pocket', 'totino', "totino's",
    'jack in the box', 'arby', "arby's", 'sonic',
    'freshii', 'wingstop', 'five guys',
    'el monterey', 'banquet', 'hungry-man',
];

// Supplement/sports-nutrition query markers. When present, produce macro
// CEILINGS are kept even for brand-named lookups (see filterCandidatesByTokens)
// so the same-brand flavor-variant sibling set stays constrained for rerank.
const SUPPLEMENT_QUERY_RE = /\b(protein|whey|isolate|casein|pre[\s-]?workout|bcaa|eaa|creatine|mass gainer|gainer|collagen|amino)\b/i;

// Single-word "brands" that are really generic descriptors — matching one of
// these in a query is NOT evidence the user named a specific brand, so they
// must not trigger the branded-query relaxation below.
const GENERIC_BRAND_WORDS = new Set([
    'original', 'light', 'natural', 'classic', 'organic', 'value', 'great',
    'simply', 'fresh', 'real', 'pure', 'gold', 'signature', 'select',
    'premium', 'store', 'brand', 'plain', 'regular', 'family', 'home',
]);

/**
 * Possessive/punctuation-insensitive brand normalization:
 * "Arby's" -> "arbys", "McDonald's" -> "mcdonalds", "Chick-fil-A" -> "chick fil a".
 */
function normalizeBrandForMatch(s: string): string {
    return s
        .toLowerCase()
        .replace(/['’`]/g, '')        // drop apostrophes so "arbys" == "arby's"
        .replace(/[^a-z0-9]+/g, ' ')  // other punctuation -> space
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * True when the QUERY explicitly names the candidate's brand/restaurant.
 *
 * When a user types "arbys curly fries" or "mcdonalds chicken nuggets", the
 * brand is part of the intent — the exact restaurant menu item is the CORRECT
 * match, not a mistake. The raw-ingredient guards (meal/product mismatch,
 * produce macro profiles) exist to stop generic queries like "cinnamon sticks"
 * from grabbing a branded product; they must NOT fire when the query itself
 * asked for that brand. This is possessive-insensitive so "arbys" matches the
 * candidate brand "Arby's" (the punctuation mismatch that was silently dropping
 * every restaurant menu item).
 *
 * Scoped to be conservative: a bare generic word ("original", "classic") that
 * happens to be an OFF brand does NOT count.
 */
export function queryTargetsCandidateBrand(
    query: string,
    candidateBrand?: string | null
): boolean {
    if (!candidateBrand) return false;
    const q = normalizeBrandForMatch(query);
    const brand = normalizeBrandForMatch(candidateBrand);
    if (!q || !brand) return false;
    const qPadded = ` ${q} `;
    const qTokens = new Set(q.split(' '));

    // 1) Full brand phrase appears in the query ("olive garden" ⊂ "olive garden breadsticks")
    if (brand.length >= 3 && qPadded.includes(` ${brand} `)) {
        if (!(brand.split(' ').length === 1 && GENERIC_BRAND_WORDS.has(brand))) return true;
    }

    // 2) Every significant brand token is present in the query (handles reorder / extra words).
    //    Ignore 1–2 char tokens ("a", "of") and require at least one non-generic token.
    const brandTokens = brand.split(' ').filter(t => t.length >= 3);
    if (
        brandTokens.length > 0 &&
        brandTokens.every(t => qTokens.has(t)) &&
        brandTokens.some(t => !GENERIC_BRAND_WORDS.has(t))
    ) {
        return true;
    }

    // 3) A known restaurant/prepared-food brand is named in BOTH the query and
    //    this candidate's brand ("chili's" query ↔ candidate brand "Chili's").
    for (const b of RESTAURANT_BRANDS) {
        const nb = normalizeBrandForMatch(b);
        if (nb.length < 3) continue;
        if (qPadded.includes(` ${nb} `) && ` ${brand} `.includes(` ${nb} `)) return true;
    }

    return false;
}

export function isMealProductMismatch(
    normalizedName: string,
    candidateName: string
): boolean {
    const queryLower = normalizedName.toLowerCase().trim();
    const candidateLower = candidateName.toLowerCase().trim();
    const queryWords = queryLower.split(/\s+/).filter(w => w.length > 1);

    // Skip if query itself mentions meal words (e.g., "chicken breast" should match chicken)
    // Also skip if query has >4 words (complex queries are likely specific products)
    if (queryWords.length > 4) return false;

    // Check each meal/product word in the candidate
    const candidateWords = candidateLower.split(/[\s,()]+/).filter(w => w.length > 2);

    for (const word of candidateWords) {
        if (!MEAL_PRODUCT_WORDS.has(word)) continue;

        // If the query also contains this word, it's fine
        // e.g., "chicken breast" query with "chicken" in candidate = OK
        if (queryWords.includes(word)) continue;

        // Candidate has a meal/dish word that the query doesn't mention.
        // For short queries (≤4 words), this means the candidate is a
        // prepared dish/meal, not the raw ingredient the user asked for.
        // e.g., "yellow zucchini" → "Zucchini Lasagna" (extraneous "lasagna")
        //       "orange zest" → "ORANGE ZEST CHICKEN" (extraneous "chicken")
        return true;
    }

    // A SECOND branch used to reject any candidate whose brand appeared in
    // RESTAURANT_BRANDS unless the query spelled that brand out. It is DELETED,
    // and the deletion is the measured change, not a cleanup.
    //
    // The A26(i) census froze the pre-filter pool over 449 queries (11,171
    // candidate pairs, 1,293 fires) and graded 256 fired pairs blind, then
    // adversarially re-read them. The guard is 80.9% correct refusals overall —
    // but the two branches are nothing alike. The meal-word branch above is
    // 1,193 of 1,293 fires (92%) at 15.1% losses, and every relaxation of it
    // tested breaks far more than it fixes (making the meal word carry the head
    // noun would break 94 to fix 25). The restaurant-brand branch was 119 fires
    // (8% of the volume) at 71.4% losses on chain queries [45.4, 88.3]: it
    // dropped the chain's own classic wings record for `wingstop classic wings`, a record
    // whose name lists tenders among other cuts for `popeyes chicken
    // tenders`, and six genuine DiGiorno pizzas from `digiorno pizza` because
    // the corpus names them by their frozen form. Deleting it outright measured
    // 10 FIXED / 4 BROKEN (2.50 : 1), better than every arm that tried to select
    // WITHIN it (K2 1.25, K1 0.85, K6 0.58) — those admit from both strata, and
    // the non-chain half of this branch is only 25% loss.
    //
    // TWO LIMITS, stated because they outrank the ratio. The decisive cell is
    // n=14, so the DIRECTION is safe (Wilson lower bound 45.4%, still a
    // majority) and the MAGNITUDE is soft — and no larger sample exists, 119
    // fires being the whole branch-2 population. And the bigger lever on chain
    // queries is not this rule at all: the caller's `brandTargeted` exemption
    // waives the guard on 3,153 pairs against the 729 it drops, so spelling the
    // brand disables it on 52% of the pool. Nothing in this function reaches
    // that; it is a separate item in filterCandidatesByTokens.
    //
    // Owner: mobile sync-docs/reports/2026-08-28_a26i-the-meal-product-guard-census.md.

    return false;
}

// ============================================================
// Modifier Pre-Filter (Aggressive)
// ============================================================

// Dietary modifiers that should only match when explicitly requested
const DIET_MODIFIERS = [
    // Fat-related (with both space and hyphen variants)
    'nonfat', 'non-fat', 'lowfat', 'low-fat', 'low fat', 'reduced fat', 'reduced-fat',
    'fat free', 'fat-free', 'lite', 'light', 'skim', 'part skim', 'part-skim',
    'fat reduced', 'extra lean', 'extra-lean',
    // Sweetness-related  
    'unsweetened', 'no sugar', 'sugar free', 'sugar-free', 'no added sugar',
    // Dietary restrictions
    'gluten free', 'gluten-free', 'dairy free', 'dairy-free', 'lactose free', 'lactose-free',
    'vegan', 'vegetarian', 'keto', 'paleo',
    // Sodium
    'low sodium', 'low-sodium', 'no salt', 'salt free', 'salt-free', 'reduced sodium', 'reduced-sodium',
    // Calorie
    'low calorie', 'low-calorie', 'diet', 'zero calorie', 'calorie free', 'calorie-free',
];

/**
 * Check if text contains any dietary modifiers
 */
function hasModifier(text: string): { hasMod: boolean; modifiers: string[] } {
    const lower = text.toLowerCase();
    const found = DIET_MODIFIERS.filter(mod => lower.includes(mod));
    return { hasMod: found.length > 0, modifiers: found };
}

/**
 * Check if candidate has unwanted modifiers that query doesn't have,
 * OR if candidate is MISSING required modifiers that query has.
 * 
 * e.g., "milk" → "Nonfat Milk" (unwanted modifier)
 * e.g., "lowfat milk" → "Whole Milk" (missing required modifier)
 */
function hasUnwantedModifier(normalizedName: string, candidateName: string): boolean {
    const queryMods = hasModifier(normalizedName);
    const candidateMods = hasModifier(candidateName);

    // If query has no modifiers but candidate does → unwanted
    if (!queryMods.hasMod && candidateMods.hasMod) {
        return true;
    }

    // If query HAS modifiers but candidate doesn't → missing required
    // e.g., "lowfat milk" query should NOT match "Whole Milk" candidate
    if (queryMods.hasMod && !candidateMods.hasMod) {
        return true;
    }

    // If both have modifiers, check if they're compatible
    // e.g., "lowfat milk" should not match "nonfat milk" or "whole milk"
    if (queryMods.hasMod && candidateMods.hasMod) {
        // Define equivalence classes for modifiers
        const MODIFIER_EQUIVALENCE = [
            // Low fat group
            ['lowfat', 'low-fat', 'low fat', 'reduced fat', 'reduced-fat', 'lite', 'light', 'part-skim', 'part skim'],
            // Nonfat group
            ['nonfat', 'non-fat', 'fat free', 'fat-free', 'skim'],
            // Sugar free group
            ['sugar free', 'sugar-free', 'no sugar', 'no added sugar', 'unsweetened'],
            // Low calorie group
            ['low calorie', 'low-calorie', 'diet', 'zero calorie', 'calorie free', 'calorie-free']
        ];

        const areModifiersEquivalent = (mod1: string, mod2: string) => {
            if (mod1 === mod2 || mod1.includes(mod2) || mod2.includes(mod1)) return true;
            return MODIFIER_EQUIVALENCE.some(group => group.includes(mod1) && group.includes(mod2));
        };

        // Check if at least one of the query modifiers is present in candidate (or equivalent)
        const hasMatchingMod = queryMods.modifiers.some(qMod =>
            candidateMods.modifiers.some(cMod => areModifiersEquivalent(qMod, cMod))
        );
        if (!hasMatchingMod) {
            return true;
        }
    }

    return false;
}

// ============================================================
// Critical Modifier Enforcement (Option A)
// Only catches nutritionally significant mismatches:
// - Fat content (2% → whole, lowfat → regular)
// - Calorie content (low calorie → regular)
// ============================================================

// Fat percentage modifiers that are nutritionally distinct
const FAT_PERCENTAGE_MODIFIERS = ['2%', '1%', 'skim', 'whole', 'half-and-half', 'half and half'];
const LOW_FAT_MODIFIERS = ['lowfat', 'low-fat', 'low fat', 'reduced fat', 'reduced-fat', 'lite', 'light', 'nonfat', 'non-fat', 'fat free', 'fat-free', 'skim', 'part-skim', 'part skim'];
const CALORIE_MODIFIERS = ['low calorie', 'low-calorie', 'diet', 'zero calorie', 'calorie free', 'calorie-free', 'sugar free', 'sugar-free'];
// The candidate-side satisfiers of a CALORIE_MODIFIERS query. Deliberately WIDER than the
// query-side list: "light"/"lite" are functionally "low calorie" on condiments and dressings,
// and "no sugar added"/"fat free" are what frozen treats print instead of "sugar free".
// Hoisted out of hasCriticalModifierMismatch() unchanged (2026-09-05) so the relaxed pass can
// read the SAME lists through hasCalorieModifierViolation() below.
const ALL_LOW_CAL_MODIFIERS = [
    ...CALORIE_MODIFIERS,
    'light', 'lite',  // These are equivalent to "low calorie" for condiments/dressings
    'no sugar added', 'no added sugar',  // Equivalent to "sugar free" for frozen treats
    'fat free', 'fat-free',  // Often used interchangeably with "sugar free" for frozen desserts
];

const MODIFIER_WORD_RE = new Map<string, RegExp>();

/**
 * Does `text` contain `modifier` as a WHOLE WORD (or whole phrase), rather than as a fragment of
 * a longer word? `text` and `modifier` must both already be lowercase.
 *
 * WHY THIS EXISTS. `CALORIE_MODIFIERS` is matched against the user's query with `includes()`, and
 * its only single-token member is `diet` — which is a prefix of the real deli brand `Dietz and
 * Watson`. A `dietz` line therefore enters the calorie branch, and every candidate that does not
 * itself carry a low-calorie word is then reported as a critical modifier mismatch.
 *
 * IT IS QUERY-SIDE ONLY, DELIBERATELY. `ALL_LOW_CAL_MODIFIERS` keeps `includes()` on the CANDIDATE
 * side, and that asymmetry is the point: the query side decides whether the check RUNS, so a
 * boundary there can only make it run less often. The candidate side decides whether a candidate
 * SATISFIES the check, so a boundary there would make more candidates violate — a removal
 * increase, the opposite direction, and it needs its own measured arm.
 *
 * **THE PREDICATE IS MONOTONE; THE PIPELINE IS NOT — do not call this "admit-only".** The relaxed
 * recovery fires only when the strict pass returns EMPTY, so admitting one more candidate
 * SUPPRESSES the retry and swaps a superset for a subset. `winner-diff.ts`'s own header names this
 * as NON-MONOTONE #2 under "admit-only by inspection is not a safety argument — burned this project
 * three separate times", and the gate measured it here: 2 of 12 cold seeds went `relaxed
 * true -> false` and LOST pool (11 -> 10 and 14 -> 12) while keeping their winners. Sizing for whoever takes that on (measured
 * 2026-09-07): 3,513 `OffFood` names contain `light` as a substring but not as a word, 514 contain
 * `lite`, and 518 rows over 56 brands carry `diet` that way in `brandName`.
 *
 * ONLY HALF THE `diet`-SUBSTRING CLASS IS CLOSED HERE, AND THE OTHER HALF IS LIVE. The same
 * `lower.includes('diet')` predicate is in `expandWithSynonyms()` in `gather-candidates.ts`, where
 * `DIETARY_SYNONYMS['diet']` expands a `dietz` line into junk retrieval variants
 * (`unsweetenedz and watson black forest ham`, `sugar freez and watson …`) that feed
 * `searchFdcLocal()`. Measured 2026-09-07 by executing the sibling `buildQueryVariants()` on this
 * tree: 8 variants, 7 junk. `gather-candidates.ts` is in `RETRIEVAL_PATHS`, so `winner-gate.sh`
 * exits 3 on any edit there and its own blind spot (a) is exactly this — the gate freezes the
 * gather output, so it can neither cause nor observe the retrieval half. Do not read this comment
 * as "the class is closed".
 *
 * THE DEFECT IS SELF-CANCELLING ON ITS OWN WITNESS, which is why it has never been seen. Measured
 * 2026-09-07 over 60 days AND all-time in `MappingEventLog`: exactly ONE distinct line matches
 * `diet` as a substring but not as a word — `dietz and watson black forest ham`, 5 events — and it
 * resolves CORRECTLY, to `off_2096383008540` "Black Forest Ham Dietz And Watson" at 56.699 g. It
 * survives because the winner's own NAME carries `Dietz`, so the identical substring bug on the
 * candidate side satisfies `ALL_LOW_CAL_MODIFIERS` and the violation never fires. The exposure is
 * a `dietz` line whose correct answer does NOT spell the brand; that has zero events on record.
 * Re-derive:
 *   SELECT lower("rawLine"), count(*) FROM "MappingEventLog"
 *   WHERE lower("rawLine") LIKE '%diet%' AND lower("rawLine") !~ '\\mdiet\\M' GROUP BY 1;
 */
function containsModifierWord(text: string, modifier: string): boolean {
    let re = MODIFIER_WORD_RE.get(modifier);
    if (!re) {
        re = new RegExp(`\\b${modifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
        MODIFIER_WORD_RE.set(modifier, re);
    }
    return re.test(text);
}

/**
 * The CALORIE-class half of hasCriticalModifierMismatch(), as a pure predicate: true when the
 * query carries one of CALORIE_MODIFIERS and the candidate name carries none of
 * ALL_LOW_CAL_MODIFIERS. **The two sides use DIFFERENT matching, deliberately (2026-09-07):** the
 * QUERY side matches whole words via containsModifierWord(), the CANDIDATE side keeps substring
 * `includes()`. That asymmetry is the fix for `diet` matching inside `Dietz`, and its direction is
 * the argument for it — see containsModifierWord()'s header. Both call sites still read THIS
 * function, so they cannot disagree with each other.
 *
 * It is a separate export because the RELAXED admission pass applies THIS class and only this
 * class (see the narrowing step in filterCandidatesByTokens()): the fat classes keep the relaxed
 * pass's leniency, which was written for them. The class boundary is the module's own
 * CALORIE_MODIFIERS list — `zero sugar`, `unsweetened` and `no sugar added` are NOT on the query
 * side today, and widening it is a deliberate edit to that list, pinned by
 * __tests__/relaxed-pass-keeps-calorie-modifiers.test.ts so it is never made by accident.
 */
export function hasCalorieModifierViolation(query: string, candidateName: string): boolean {
    const queryLower = query.toLowerCase();
    if (!CALORIE_MODIFIERS.some(m => containsModifierWord(queryLower, m))) return false;
    const candLower = candidateName.toLowerCase();
    return !ALL_LOW_CAL_MODIFIERS.some(m => candLower.includes(m));
}

/**
 * Check for CRITICAL modifier mismatches only.
 * These are nutritionally significant and should be enforced:
 * - "2% milk" should NOT match "Whole Milk" 
 * - "low calorie soda" should NOT match regular soda
 * 
 * For FatSecret/cache sources: STRICT - require modifier in name (FatSecret has proper naming)
 * For FDC: LENIENT - only reject explicit "whole" (FDC uses different naming conventions)
 */
export function hasCriticalModifierMismatch(
    query: string,
    candidateName: string,
    source: 'fatsecret' | 'fdc' | 'cache' | 'openfoodfacts' | 'ai_generated',
    nutrition?: { fat: number, per100g: boolean }
): boolean {
    const queryLower = query.toLowerCase();
    const candLower = candidateName.toLowerCase();

    // Check fat percentage (e.g., "2% milk" vs "whole milk")
    const queryFatPct = FAT_PERCENTAGE_MODIFIERS.find(m => queryLower.includes(m));
    const candFatPct = FAT_PERCENTAGE_MODIFIERS.find(m => candLower.includes(m));

    if (queryFatPct && candFatPct && queryFatPct !== candFatPct) {
        // Query asks for specific fat%, candidate has different fat%
        return true;
    }

    // Check low-fat modifiers - TIERED approach:
    // - STRICT: nonfat, fat-free, fat free, skim → candidate MUST have <=2g fat/100g OR nonfat/fat-free in name
    // - LENIENT: low-fat, reduced fat, light, lite → candidate can have any low-fat modifier

    const STRICT_NONFAT = ['nonfat', 'non-fat', 'fat free', 'fat-free', 'fatfree', 'extra light', 'extra-light', 'skim'];
    const NONFAT_CANDIDATES = ['nonfat', 'non-fat', 'fat free', 'fat-free', 'fatfree', 'fat not added', '0% fat', 'zero fat', 'skim'];

    const queryHasStrictNonfat = STRICT_NONFAT.some(m => queryLower.includes(m));
    const candHasNonfat = NONFAT_CANDIDATES.some(m => candLower.includes(m));

    if (queryHasStrictNonfat) {
        // If we have nutrition data, use macro verification (fat <= 2g per 100g)
        if (nutrition && nutrition.per100g && typeof nutrition.fat === 'number') {
            console.log(`[DEBUG] hasCriticalModifierMismatch: Evaluating ${candidateName}. nutrition.fat=${nutrition.fat}`);
            if (nutrition.fat > 2) {
                console.log(`[DEBUG] hasCriticalModifierMismatch: REJECTED ${candidateName}`);
                return true; // Reject: has too much fat for a nonfat request
            }
            // If fat <= 2g, it passes the nonfat requirement even without the word in the name
        } else {
            console.log(`[DEBUG] hasCriticalModifierMismatch: No valid nutrition for ${candidateName}. Proceeding to name check.`);
            // Fallback to name-based check if nutrition is missing
            const REPLACER_EXEMPTION_TERMS = ['substitute', 'substitution', 'replacer', 'replacement'];
            const candIsReplacer = REPLACER_EXEMPTION_TERMS.some(term => candLower.includes(term));
            
            if (!candHasNonfat && !candIsReplacer) {
                return true; // Reject - candidate doesn't meet strict nonfat requirement in name
            }
        }
    }

    // For other low-fat modifiers (light, low-fat, etc.), keep existing logic
    // IMPORTANT: lowfat/reduced-fat is DIFFERENT from nonfat/fat-free
    // "lowfat milk" should NOT match "Milk (Nonfat)" - they have different nutrition!
    const LENIENT_LOW_FAT = ['lowfat', 'low-fat', 'low fat', 'reduced fat', 'reduced-fat', 'lite', 'light', 'part-skim', 'part skim'];
    // Note: removed 'skim' from LENIENT_LOW_FAT as skim milk IS nonfat
    // Added 'part-skim' and 'part skim' for cheese queries like "part-skim mozzarella"
    const queryHasLowFat = LENIENT_LOW_FAT.some(m => queryLower.includes(m)) && !queryHasStrictNonfat;

    // Check if candidate has LENIENT low-fat modifiers (not nonfat)
    const candHasLenientLowFat = LENIENT_LOW_FAT.some(m => candLower.includes(m));
    const candHasWhole = candLower.includes('whole') && !candLower.includes('whole grain') && !candLower.includes('whole wheat');

    if (queryHasLowFat) {
        // Query wants LOW-FAT (1-2% fat), NOT nonfat/fat-free
        // Reject nonfat candidates - they are nutritionally different!
        if (candHasNonfat) {
            return true; // Reject - user wants lowfat, not nonfat
        }

        // For all sources: require the candidate to have a low-fat modifier
        // This prevents "reduced fat colby" from matching full-fat "COLBY AND MONTEREY JACK CHEESE"
        if (!candHasLenientLowFat) {
            // Special exception: FDC sometimes uses different naming without explicit modifiers
            // Only allow if candidate explicitly says "whole" (definitely wrong)
            // OR if it doesn't have any fat-related modifier at all (likely full-fat)
            if (source === 'fdc' && candHasWhole) {
                return true; // Reject - explicitly "whole" when query asks for low-fat
            }
            // For FatSecret/cache: always require low-fat modifier
            if (source === 'fatsecret' || source === 'cache') {
                return true; // Reject - candidate should have low-fat modifier
            }
            // For FDC with no "whole": still reject if we're looking for reduced-fat
            // (This catches cases like "COLBY CHEESE" when query is "reduced fat colby")
            if (source === 'fdc') {
                return true; // Reject - FDC candidate without low-fat modifier
            }
        }
    }

    // Check calorie modifiers. This is the ONE class the RELAXED pass also enforces, so it is
    // the shared predicate hasCalorieModifierViolation() (CALORIE_MODIFIERS on the query side,
    // ALL_LOW_CAL_MODIFIERS on the candidate side) rather than a second copy free to drift.
    // "Light Mayonnaise" still satisfies "low calorie mayonnaise"; a frozen treat's "no sugar
    // added" still satisfies "sugar free" — those equivalences live in ALL_LOW_CAL_MODIFIERS.
    if (hasCalorieModifierViolation(queryLower, candLower)) {
        return true;
    }

    // NOTE: Form/preparation modifiers (crushed, canned, cube, dried) are handled 
    // by scoring boost in simple-rerank.ts, NOT by hard filtering here.
    // This prevents rejecting valid candidates like a branded crushed tomatoes record
    // that ARE the correct product but don't have every modifier in the name.

    return false;
}

// ============================================================
// Strict Dietary Exclusion (Vegetarian/Vegan/Plant-Based)
// ============================================================

/**
 * STRICT dietary constraint filter.
 * When query contains vegetarian/vegan/plant-based, REJECT ALL meat candidates.
 * 
 * This ensures "vegetarian mince" NEVER maps to "ground beef", "deer meat", etc.
 * If no suitable plant-based candidates exist, the mapping should FAIL
 * and trigger AI fallback rather than produce a false mapping.
 * 
 * @returns true if candidate should be REJECTED (dietary violation)
 */
export function isDietaryConstraintViolation(
    rawLine: string,
    candidateName: string,
    candidateBrand?: string | null
): boolean {
    const queryLower = rawLine.toLowerCase();
    const candidateLower = [candidateName, candidateBrand].filter(Boolean).join(' ').toLowerCase();

    // Detect if query requires vegetarian/vegan/plant-based
    const VEGETARIAN_INDICATORS = [
        'vegetarian', 'vegan', 'plant-based', 'plant based', 'meatless',
        'meat-free', 'meat free', 'veggie', 'vegetable-based'
    ];
    const requiresVegetarian = VEGETARIAN_INDICATORS.some(ind => queryLower.includes(ind));

    if (!requiresVegetarian) {
        return false;  // No dietary constraint
    }

    // STRICT: Reject ANY meat-related candidate
    const MEAT_INDICATORS = [
        // Animal meats
        'beef', 'pork', 'chicken', 'turkey', 'lamb', 'mutton', 'veal', 'venison',
        'bison', 'buffalo', 'deer', 'elk', 'moose', 'caribou', 'goat', 'rabbit',
        'duck', 'goose', 'pheasant', 'quail', 'game meat', 'game bird',
        // Ground/processed meats
        'ground meat', 'ground beef', 'ground pork', 'ground turkey', 'ground chicken',
        'minced meat', 'minced beef', 'minced pork',
        'sausage', 'bacon', 'ham', 'prosciutto', 'salami', 'pepperoni',
        'hot dog', 'bratwurst', 'chorizo', 'kielbasa',
        // Seafood (for strict vegetarian)
        'fish', 'salmon', 'tuna', 'cod', 'tilapia', 'shrimp', 'prawn', 'crab',
        'lobster', 'scallop', 'mussel', 'clam', 'oyster', 'anchovy', 'sardine',
        // Bone/animal products
        'bone marrow', 'bone broth', 'gelatin', 'lard', 'tallow', 'suet',
        // Common patterns that indicate meat
        'raw meat', 'cooked meat', 'roast beef', 'steak', 'chop', 'rib',
    ];

    const hasMeatIndicator = MEAT_INDICATORS.some(meat => candidateLower.includes(meat));

    if (hasMeatIndicator) {
        // Log the rejection for debugging
        logger.debug('filter.dietary_constraint_violation', {
            query: rawLine,
            candidate: candidateName,
            reason: 'vegetarian_query_meat_candidate'
        });
        return true;  // REJECT - dietary constraint violation
    }

    return false;
}


// ============================================================
// Serving-vessel head nouns (relaxed pass only) -- see the block in filterCandidatesByTokens()
// ============================================================

/**
 * Serving vessels: a trailing `plate`/`platter` names how the food is served, not what it is.
 * `bowl`, `basket`, `box`, `board` and `combo` are deliberately NOT here: they are dish or product
 * heads in the corpus (burrito bowl, poke bowl, chicken strip basket, bento box, charcuterie board).
 */
export const VESSEL_WORDS: ReadonlySet<string> = new Set(['plate', 'plates', 'platter', 'platters']);

/**
 * Words that, directly before a vessel word, make the PAIR the dish (`dinner plate`, `combo plate`,
 * `kids plate`, `party platter`, `sampler platter`): the vessel word is then the head noun and must
 * stay the relax key. Measured set from the C70 S239 refute. Removing `dinner` re-opens
 * `dinner plate` -> a dinner ham or a dinner roll record.
 */
export const VESSEL_QUALIFIER_WORDS: ReadonlySet<string> = new Set([
    'breakfast', 'brunch', 'lunch', 'dinner', 'supper', 'meal', 'entree', 'combo', 'combination',
    'kids', 'kid', 'childrens', 'mixed', 'assorted', 'party', 'family', 'sampler', 'appetizer',
    'deli', 'big', 'small', 'large', 'huge', 'full', 'half', 'hot', 'cold', 'side', 'dessert',
    'snack', 'paper', 'special', 'house', 'value', 'mini', 'bbq', 'barbecue',
]);

// ============================================================
// Main Filter Function
// ============================================================

export function filterCandidatesByTokens(
    candidates: UnifiedCandidate[],
    normalizedName: string,
    options: FilterOptions = {}
): FilterResult {
    const { debug = false, rawLine, relaxed = false } = options;

    // s445a: a trailing `no|without|minus <part>` clause is a removal, not a food to require. Admission reads the HEAD only
    // (must-have, K2 head noun, coverage, mismatch checks); rawLine-based checks below keep the full line.
    const removal = parseRemovalClause(normalizedName, rawLine);
    normalizedName = removal.head;

    // Use rawLine for modifier detection if available, otherwise fall back to normalizedName
    const modifierCheckSource = rawLine || normalizedName;

    if (candidates.length === 0) {
        return { filtered: [], removedCount: 0 };
    }

    // Supplement queries ("... protein/whey/pre-workout ...") must KEEP the
    // macro ceilings even for branded lookups: the ceilings constrain the
    // same-brand flavor-variant sibling set that rerank consensus relies on.
    // Relaxing them there admits extra flavor SKUs (a bakery-flavoured protein
    // powder of the same brand) that shift the winner. Produce-flavor false positives
    // (strawberry Pop-Tart, spinach wrap) only occur on non-supplement foods.
    const isSupplementQuery = SUPPLEMENT_QUERY_RE.test(modifierCheckSource);

    // Extract must-have tokens
    const derivation: { coreTokens?: string[]; narrowBranch?: boolean } = {};
    let mustHaveTokens = deriveMustHaveTokens(normalizedName, derivation);

    // Is this a line whose final must-have slot keepAFoodToken() may have RE-AIMED onto a
    // head noun (K2)? The tolerant head-noun match in the loop below exists ONLY for that
    // situation — a dish the menu spells differently (a near-spelling, a compound word) —
    // and keepAFoodToken() itself acts only on a brand-detected line, so the tolerance
    // must be scoped the same way. Ungated, it fired on the last must-have token of EVERY
    // line, where that token is just the second core token: `5 tzatziki chips` admitted
    // a record whose name word is `chips` plus one letter (5-char shared prefix, 1 char apart) — a record
    // the pre-K2 filter deleted — and it WON, stably (3/3 cold on g0Wf3qBUpQkLOSTV2me4G
    // vs 3/3 a hummus-chips record on the master arm, 2026-08-26). Same predicate and
    // same input as keepAFoodToken() so the two sites cannot disagree.
    const headNounReAimable = detectBrandInQuery(normalizedName).isBranded;
    
    // In relaxed mode, only require the very last non-modifier token (the primary noun).
    //
    // EXCEPT on a brand-led line, where the last token is now the HEAD NOUN (K2) and the first
    // is the brand. Keeping the head there is what turns an emptied pool into a FOREIGN-BRAND
    // answer: `culvers butter burger` deleted all 3 candidates on the head requirement, relaxed
    // to `['burger']`, and won another brand's burger-buns record — a different company's product
    // billed under the brand the user named. Measured 2026-08-25 (K2 cold gate, owner
    // KindaHealthyMobile sync-docs/reports/2026-08-25_k2-the-head-noun-rule-and-the-two-guards-it-needed.md).
    // Relaxing to the BRAND instead is the pre-K2 admission for that line, which is wide but
    // never wrong about who made the food.
    //
    // S3 (2026-09-01): the brand is the FIRST relax key, no longer the ONLY one. On a chain whose
    // menu item the gather never returns, `[brandToken]` is unsatisfiable, so the pass that exists
    // to RESTORE an emptied pool restores nothing, `mapping.all_filtered` fires at the caller and
    // the line resolves to NOTHING — an empty diary row, which is strictly worse than a generic
    // record of the right food class. K2 gave this pass exactly one alternative token set and no
    // second try; the head noun is therefore kept here and retried BELOW, after the brand key has
    // run and come back empty. Measured over PR #407's 229 detection flips (8,102 lines,
    // cross-snapshot, two independent grading lenses, 2026-08-31): 20 BROKEN, of which 10 are this
    // mechanism and 6 lose their winner outright — `churchs coleslaw` admitted 16 -> 0 against a
    // base that bills it on fs_36346; and `churchs jalapeno cheese bombers` has the same shape.
    // Owner: KindaHealthyMobile
    // sync-docs/reports/2026-08-31_the-flat-brand-bonus-decides-both-rows.md section 2(b), plus the
    // session-33 grading comment on PR #407.
    //
    // WHAT IT IS A NO-OP ON, BY CONSTRUCTION AND NOT BY MEASUREMENT. The fallback reads the result
    // of running `[brandToken]` UNCHANGED, and this function is a pure per-candidate predicate with
    // no module-level mutable state, so it cannot reach any line whose brand relax admits >= 1 —
    // which is the whole `culvers butter burger` / Kowalskis class K2 was written for (K2's own
    // receipt has that line landing back on its Culver's record; the corpus carries 46 FatSecret
    // and 233 OFF `culver` rows). It is likewise byte-identical on: every line the caller does not
    // retry relaxed, i.e. every line whose STRICT filter admits >= 1; the two call sites that never
    // pass `relaxed`; and every line that is not brand-detected, where `brandToken` is undefined and
    // the relax key ALREADY is the head noun.
    //
    // THE ONE RESIDUAL, STATED NOT HIDDEN: where the brand relax IS empty, a foreign brand's product
    // can be admitted — the Kowalskis outcome — but only in the world where the alternative is an
    // empty diary row. That is the trade, not a gap in the argument.
    //
    // On master the trigger is reached in 16 of 190,833 `MappingEventLog` events
    // (`funnelStage='all_filtered'`), none of them chain lines, so a frozen-pool arm on master is
    // EXPECTED to report zero winner changes: that is this guard's no-collateral receipt, not a
    // blind instrument. The recovery evidence has to come from a replay on the #407 tree.
    let headNounRelaxFallback: string | null = null;
    if (relaxed && mustHaveTokens.length > 1) {
        const relaxDetection = detectBrandInQuery(normalizedName);
        const relaxBrandTokens = relaxDetection.isBranded && relaxDetection.matchedBrand
            ? new Set(foldApostrophes(relaxDetection.matchedBrand.toLowerCase()).split(/[^\w]+/).filter(Boolean))
            : new Set<string>();
        const brandToken = mustHaveTokens.find(t =>
            relaxBrandTokens.has(t) || relaxBrandTokens.has(foldApostrophes(t)));
        const requiredTokens = mustHaveTokens;
        const headNoun = mustHaveTokens[mustHaveTokens.length - 1];
        if (brandToken && brandToken !== headNoun) headNounRelaxFallback = headNoun;
        mustHaveTokens = [brandToken ?? headNoun];

        // VESSEL HEAD RE-AIM (C70 S239). `falafel plate` derives [falafel, plate]; no record carries
        // both, strict admits 0, and this relaxed pass keeps only the LAST slot, `plate`. The only
        // gathered record naming `plate` is a FatSecret veal cut that names the word,
        // which survives alone, skips simpleRerank() (single_candidate, 0.95) and clears
        // the save gate: the food vanishes. A trailing vessel word is how the food is served, not
        // what it is, so on that shape relax on the FOOD token before it, and keep the vessel word
        // as the FALLBACK key (the existing S3 second pass below) so that an empty food-token pass
        // returns exactly master's result. This is a re-aim with an ordered fallback, NON-MONOTONE
        // on its fire set (a line may lose master's `[plate]` admissions when the food token admits
        // >= 1); it is NOT admit-only. It is byte-identical to master on every line it does not fire on.
        //
        // Fires only when ALL hold: relaxed (we are inside that block); NOT branded
        // (`!relaxDetection.isBranded`, and not a brand-token test: on a brand line the brand key
        // and its S3 fallback already own the re-aim, and the brand's own `plate` is the dish, e.g.
        // `panda express plate`); >= 2 required tokens (block guard); the last required token is a
        // vessel word AND the line's last word; the token before it is not itself a vessel word and
        // not in VESSEL_QUALIFIER_WORDS (`dinner plate`, `kids plate`, `party platter` name the dish;
        // the food token there would admit a dinner ham, a kids' combo or a party snack mix).
        //
        // KNOWN RESIDUAL, STATED NOT HIDDEN: this fixes IDENTITY only. One falafel patty is ~17 g
        // against a plate's 68-102 g, so `falafel plate` bills one patty where veal billed a whole cut:
        // the right food, under-billed about 4-6x. That is a separate PORTION question.
        if (!relaxDetection.isBranded && VESSEL_WORDS.has(headNoun)) {
            const lastWord = normalizedName.trim().toLowerCase().split(/\s+/).pop()?.replace(/[^\w]+$/, '') ?? '';
            const prev = requiredTokens[requiredTokens.length - 2];
            if (lastWord === headNoun && !VESSEL_WORDS.has(prev) && !VESSEL_QUALIFIER_WORDS.has(prev)) {
                headNounRelaxFallback = headNoun;
                mustHaveTokens = [prev];
            }
        }
    }

    if (mustHaveTokens.length === 0) {
        // No tokens to filter by - keep all
        // s448a: window composition only (records naming the removed part yield slots to their lane-mates).
        return { filtered: demoteRemovedParts(candidates, removal.removed, removal.head), removedCount: 0 };
    }

    // Filter candidates. Named so the S3 fallback below can run the SAME predicate a second time
    // against a different required-token set; the body is unchanged and `mustHaveTokens` is a
    // `let` the closure reads on each call.
    const admit = (): UnifiedCandidate[] => candidates.filter(candidate => {
        const candidateName = normalizeCandidateName(candidate);
        // Possessive brands are invisible to the required-token check: "Trader
        // Joe's" tokenizes to {trader, joe}, so the query token `joes` matches
        // nothing and the entire Trader Joe's catalogue is filtered out before
        // rerank ever sees it (warm batch 01: `trader joes scandinavian
        // swimmers` went 12 candidates → 1, and the 1 survivor was the only
        // record whose brand string happened to omit the apostrophe).
        //
        // The folded spelling is *added* to the token set and tested *alongside*
        // the raw name, never substituted for it. That makes this change
        // admit-only by construction rather than by measurement: the token set
        // is a superset of today's and the regex tests are a disjunction over
        // today's, so no candidate that survives the check today can fail it
        // now. Substituting instead (fold in place) would drop `wendy's`-style
        // pairs, because the query side would then have to fold too.
        const candidateNameFolded = foldApostrophes(candidateName);
        const hasApostrophe = candidateNameFolded !== candidateName;
        const candidateTokens = hasApostrophe
            ? new Set([...tokenize(candidateName), ...tokenize(candidateNameFolded)])
            : tokenize(candidateName);
        const matchesName = (pattern: RegExp): boolean =>
            pattern.test(candidateName) || (hasApostrophe && pattern.test(candidateNameFolded));

        // Check for CRITICAL nutritional modifier mismatches (Option A)
        // This catches: 2% milk → Whole Milk, low calorie soda → regular soda
        // Does NOT block minor preferences like unsweetened, organic (handled by scoring)
        // SKIPPED in relaxed mode so "reduced fat"-class variants can match standard foods —
        // EXCEPT the CALORIE class, which the finished relaxed pool is narrowed by BELOW (the
        // hasCalorieModifierViolation() step after the S3 block; its comment owns why it is a
        // post-filter over the pool and not a flag read here).
        if (!relaxed && rawLine && hasCriticalModifierMismatch(rawLine, candidate.name, candidate.source, candidate.nutrition)) {
            if (debug) {
                logger.info('filter.candidates.critical_modifier_mismatch', {
                    query: rawLine,
                    candidate: candidate.name,
                });
            }
            return false;
        }

        // Replacement-specific mismatch (e.g., "egg replacer" should not match "egg")
        if (isReplacementMismatch(modifierCheckSource, candidate.name, candidate.brandName)) {
            if (debug) {
                logger.info('filter.candidates.replacement_mismatch', {
                    query: modifierCheckSource,
                    candidate: candidate.name,
                });
            }
            return false;
        }

        // Color contradiction filter (e.g., "green peppers" should NOT match "ROASTED RED BELL PEPPER STRIPS")
        // When raw line specifies a color, reject candidates with a contradicting color
        if (rawLine) {
            const COLOR_GROUPS: Record<string, string[]> = {
                'red': ['red'],
                'green': ['green'],
                'yellow': ['yellow'],
                'orange': ['orange'],
                'white': ['white'],
                'black': ['black'],
                'purple': ['purple'],
            };
            const rawLower = rawLine.toLowerCase();
            const candNameLower = candidate.name.toLowerCase();

            for (const [color, variants] of Object.entries(COLOR_GROUPS)) {
                const colorRegex = new RegExp(`\\b${color}\\b`, 'i');
                if (colorRegex.test(rawLower)) {
                    // Raw line specifies this color — check if candidate has a DIFFERENT color
                    for (const [otherColor, otherVariants] of Object.entries(COLOR_GROUPS)) {
                        if (otherColor === color) continue;
                        const otherRegex = new RegExp(`\\b${otherColor}\\b`, 'i');
                        if (otherRegex.test(candNameLower)) {
                            if (debug) {
                                logger.info('filter.candidates.color_contradiction', {
                                    query: rawLine,
                                    queryColor: color,
                                    candidate: candidate.name,
                                    candidateColor: otherColor,
                                });
                            }
                            return false;
                        }
                    }
                    break; // Only check the first matching color
                }
            }
        }
        if (rawLine && isWrongFormForContext(rawLine, normalizedName, candidate.name)) {
            return false;
        }

        // STRICT dietary constraint (vegetarian/vegan queries → reject ALL meat candidates)
        if (rawLine && isDietaryConstraintViolation(rawLine, candidate.name, candidate.brandName)) {
            if (debug) {
                logger.info('filter.candidates.dietary_constraint_violation', {
                    query: rawLine,
                    candidate: candidate.name,
                });
            }
            return false;
        }

        // Basic Token Check (Sanity Check)
        // Ensure at least the core identity is present
        const hasRequiredTokens = mustHaveTokens.every(token => {
            // Direct match in tokenized set (already word-bounded)
            if (candidateTokens.has(token)) {
                return true;
            }
            // Word boundary match in full name (prevents "ice" matching "rice")
            // Use regex with word boundaries instead of includes()
            const wordBoundaryRegex = new RegExp(`\\b${token}\\b`, 'i');
            if (matchesName(wordBoundaryRegex)) {
                return true;
            }

            // Dynamic singular/plural variant check
            // e.g., "strawberry" should match candidates with "strawberries"
            const variants = getSingularPluralVariants(token);
            for (const variant of variants) {
                if (variant !== token) {
                    if (candidateTokens.has(variant)) {
                        return true;
                    }
                    const variantRegex = new RegExp(`\\b${variant}\\b`, 'i');
                    if (matchesName(variantRegex)) {
                        return true;
                    }
                }
            }

            // Try synonym matches (for British → American translations)
            const synonyms = TOKEN_SYNONYMS[token];
            if (synonyms) {
                if (synonyms.some(syn =>
                    candidateTokens.has(syn) || matchesName(new RegExp(`\\b${syn}\\b`, 'i'))
                )) {
                    return true;
                }
            }

            // LAST RESORT, and only for the HEAD NOUN on a BRAND-DETECTED line — the final
            // must-have token, which since K2 is the dish there (`headNounReAimable` above owns
            // the scope and the tzatziki receipt). Requiring it word-bounded-exact deletes the
            // right record whenever the menu spells it differently, and that deletion happens
            // BEFORE buildRerankPool(), so no ranking change can recover it:
            //
            //   zaxby's chicken fingers  vs  a one-letter respelling of the head  (a near-spelling)
            //   pizza hut cheese sticks  vs  one compound word                 (a compound ending in the head)
            //
            // Two shapes, both deliberately narrow. A candidate token may END WITH the head
            // (compound), or share a >=5-character prefix with it AND be within 2 characters of
            // its length (near-spelling). The length guards are what stop this becoming
            // substring matching: `bar` may not find `barbecue`, and `wings` may not find
            // `wingstop` (prefix 5 but 3 characters longer, i.e. a different word).
            if (headNounReAimable && token === mustHaveTokens[mustHaveTokens.length - 1] && token.length >= 5) {
                for (const cand of candidateTokens) {
                    if (cand.length > token.length && cand.endsWith(token)) return true;
                    if (Math.abs(cand.length - token.length) <= 2
                        && cand.slice(0, 5) === token.slice(0, 5)) return true;
                }
            }
            return false;
        });

        if (!hasRequiredTokens) return false;

        // ============================================================
        // Disqualifier Token Check
        // ============================================================
        // Reject candidates with completely unrelated words (e.g., "cadillac" for "flaxseed meal")
        // This catches false positives where modifier tokens are ignored but unrelated words remain
        const UNRELATED_INDICATORS = new Set([
            'cadillac', 'cocktail', 'martini', 'margarita', 'daiquiri', 'mojito',
            'cosmopolitan', 'manhattan', 'negroni', 'aperol', 'spritz',
            'alcoholic', 'liqueur', 'liquor', 'spirits', 'bourbon', 'vodka', 'rum', 'gin', 'whiskey',
            'grill', 'restaurant', 'cafe', 'diner', 'bistro', 'kitchen',
            'auto', 'car', 'vehicle', 'truck', 'automotive'
        ]);

        // Scan the PRODUCT NAME, never the brand. A brand name is identity, not
        // evidence of relatedness: a brand ending in "Grill" says nothing about whether
        // one of its burritos answers "qdoba chicken burrito". Because
        // normalizeCandidateName() appends brandName, the word "grill" landed in the
        // scanned text and rejected ALL 8 of that brand's FatSecret records — likewise a brand
        // ending in "Kitchen" rejected its chicken burrito record on "kitchen". Measured on the
        // box: 476 ingested FatSecret records across 66 brands were unreachable this
        // way (grill 236, kitchen 107, restaurant 60, cafe 52, bistro 11, diner 10),
        // and the blackout was invisible because the loop skips words present in the
        // query — so it only spared you if you typed the brand's full legal name.
        // candidateName (name + brand) is still correct for the must-have check above,
        // where a query token legitimately matches the brand.
        const brandWords = new Set(
            (candidate.brandName ?? '').toLowerCase().split(/[^\w]+/).filter(w => w.length > 3)
        );
        const candidateWords = candidate.name.toLowerCase().split(/\s+/).filter(w => w.length > 3);
        const queryWords = new Set(normalizedName.toLowerCase().split(/\s+/).filter(w => w.length > 3));

        for (const word of candidateWords) {
            // Skip words that appear in query
            if (queryWords.has(word)) continue;

            // Skip brand-derived words. Sources differ on where the brand lives: OFF
            // bakes it into the name ("Qdoba, Tequila Lime Chicken") while FatSecret
            // keeps it separate, so scanning the name alone is not enough to spare a
            // venue-named brand on the OFF side.
            if (brandWords.has(word)) continue;

            // Skip words that are related to must-have tokens
            if (mustHaveTokens.some(token => word.includes(token) || token.includes(word))) continue;

            // Skip words that have synonyms (they're ingredient-related)
            if (TOKEN_SYNONYMS[word]) continue;

            // Check for completely unrelated indicators
            if (UNRELATED_INDICATORS.has(word)) {
                if (debug) {
                    logger.info('filter.candidates.disqualifier_word', {
                        query: normalizedName,
                        candidate: candidate.name,
                        disqualifier: word,
                    });
                }
                return false; // Reject - unrelated word found
            }
        }

        // Category mismatch detection (e.g., "almond milk" vs "chocolate candy")
        if (isCategoryMismatch(normalizedName, candidate.name, candidate.brandName)) {
            if (debug) {
                logger.info('filter.candidates.category_mismatch', {
                    query: normalizedName,
                    candidate: candidate.name,
                });
            }
            return false;
        }

        // Multi-ingredient product mismatch (e.g., "green chilies" vs "Diced Tomatoes & Green Chilies")
        if (isMultiIngredientMismatch(normalizedName, candidate.name)) {
            if (debug) {
                logger.info('filter.candidates.multi_ingredient_mismatch', {
                    query: normalizedName,
                    candidate: candidate.name,
                });
            }
            return false;
        }

        if (!relaxed && isFoodTypeMismatch(normalizedName, candidate.name, candidate.brandName)) {
            if (debug) {
                logger.info('filter.candidates.food_type_mismatch', {
                    query: normalizedName,
                    candidate: candidate.name,
                });
            }
            return false;
        }

        // Did the query explicitly name THIS candidate's brand/restaurant?
        // If so, the meal/product guard must not fire — the user asked for the
        // branded item, so retrieving that exact product is correct (this also
        // fixes the possessive mismatch: "arbys" vs brand "Arby's"). Checked
        // against both the normalized name and the raw line (either may carry
        // the brand token). See queryTargetsCandidateBrand.
        const brandTargeted =
            queryTargetsCandidateBrand(normalizedName, candidate.brandName) ||
            (!!rawLine && queryTargetsCandidateBrand(rawLine, candidate.brandName));

        // Meal/product mismatch (e.g., "orange zest" vs "ORANGE ZEST CHICKEN")
        if (!brandTargeted && isMealProductMismatch(normalizedName, candidate.name)) {
            if (debug) {
                logger.info('filter.candidates.meal_product_mismatch', {
                    query: normalizedName,
                    candidate: candidate.name,
                    brand: candidate.brandName,
                });
            }
            return false;
        }

        // Grain cooking state check (e.g., "4 cups quinoa" should NOT match dry QUINOA)
        // Volume units (cups) with grains → prefer cooked
        // Weight units (g, oz) with grains → prefer dry
        if (rawLine && isWrongCookingStateForGrain(rawLine, normalizedName, candidate.name)) {
            if (debug) {
                logger.info('filter.candidates.wrong_cooking_state', {
                    query: normalizedName,
                    rawLine,
                    candidate: candidate.name,
                });
            }
            return false;
        }

        // Helper to extract nutrients for checks
        let nutrientsToCheck: any = null;
        if (candidate.nutrition && candidate.nutrition.per100g) {
            // `fiber` is read off rawData rather than candidate.nutrition
            // because UnifiedCandidate.nutrition carries only kcal/protein/
            // carbs/fat — it structurally cannot hold it. Widening that shape
            // means editing gather-candidates.ts, which is RETRIEVAL_PATHS and
            // voids the frozen-pool gate this change is measured on. Without
            // this line the fibre rule below is dead on every candidate that
            // arrives with a per-100g nutrition block.
            const rawFiber = candidate.rawData?.nutrientsPer100g?.fiber;
            nutrientsToCheck = {
                calories: candidate.nutrition.kcal,
                protein: candidate.nutrition.protein,
                fat: candidate.nutrition.fat,
                carbs: candidate.nutrition.carbs,
                fiber: typeof rawFiber === 'number' && isFinite(rawFiber) ? rawFiber : null,
            };
        } else if (candidate.rawData && candidate.rawData.nutrientsPer100g) {
            nutrientsToCheck = candidate.rawData.nutrientsPer100g;
        } else {
            // Don't fall back to raw API response — it's not nutrition data.
            // FatSecret search results don't include per-100g nutrition;
            // they only have per-serving data in a different format.
            // Passing rawData here caused all FatSecret candidates to be
            // falsely rejected by hasNullOrInvalidMacros (all fields = null).
            nutrientsToCheck = null;
        }

        // Check for IMPOSSIBLE macros (bad API data)
        // e.g. a strawberry record with >100g carbs
        if (hasImpossibleMacros(nutrientsToCheck)) {
            if (debug) logger.info('filter.candidates.impossible_macros', { candidate: candidate.name, nutrients: nutrientsToCheck });
            return false;
        }

        // Check for NULL/INVALID macros (corrupted data)
        // e.g. a red-lentil record with P:0, C:0 and a high kcal - this is bad data
        if (hasNullOrInvalidMacros(nutrientsToCheck, candidate.name, modifierCheckSource)) {
            if (debug) logger.info('filter.candidates.null_or_invalid_macros', { candidate: candidate.name, nutrients: nutrientsToCheck });
            return false;
        }

        // Check for SUSPICIOUS macros that don't match expected profile
        // e.g. "strawberry" → FRUTSTIX (85 kcal/100g vs expected 32), "whey protein" with more carbs than protein
        // Use rawLine for this check as AI normalization may strip important modifiers like "unsweetened"
        const queryForMacroCheck = rawLine || normalizedName;
        // For deliberate branded FOOD lookups, ignore raw-produce macro CEILINGS
        // (a frosted strawberry toaster pastry or a chain's spinach feta wrap is
        // legitimately calorie-dense). Supplement queries keep the ceilings
        // (they constrain the flavor-variant sibling set rerank consensus uses).
        if (hasSuspiciousMacros(queryForMacroCheck, nutrientsToCheck, {
            ignoreCeilings: brandTargeted && !isSupplementQuery,
        })) {
            if (debug) logger.info('filter.candidates.suspicious_macros', { query: queryForMacroCheck, candidate: candidate.name, nutrients: nutrientsToCheck });
            return false;
        }

        return true;

    });

    let filtered = admit();

    // #308 — FULL-COVERAGE PREFERENCE on a long generic line, strict pass only.
    //
    // A generic line's must-have tokens are its first two core tokens, so on a long dish name they
    // are the modifiers and the dish is never required: `new york cheese pizza` -> ['new','york']
    // admits every "New York …" record, and a muenster cheese record won the line (Lane A S58).
    //
    // The rule: on a NON-brand-detected line with >= 4 core tokens, if any admitted candidate
    // carries EVERY core token, keep only those. If none does, the pool is exactly what it was.
    //
    // Why every core token, and not "append the head noun" (this PR's v1, RED on Lane A S59's two
    // cold gates). v1 required the LAST core token, and three things broke it:
    //   - the last token is often not the food: `greek yogurt vanilla extract nonfat`, `chicago dog
    //     hot portillo style` (a token-SORTED replay form), `grilled chicken meal prep`, `una coca
    //     cola de lata`. Full coverage never asks which token is the head, and is order-free, so a
    //     sorted form reads the same as its natural spelling.
    //   - on a brand-led line the detector misses (`jimmy johns turkey sub`, `mccanns steel cut
    //     rolled oats`), a record carrying the head but NOT the brand words displaced the brand's own
    //     record. Full coverage requires the brand words too, so such a record never qualifies.
    //   - v1 changed deriveMustHaveTokens() itself, so a strict pool with no head-bearing record
    //     EMPTIED, and the relaxed retry then required the head alone (`extract` -> Vanilla
    //     Extract; three right answers -> no winner). Here the preference is a narrowing WITHIN the
    //     shipped admitted set that yields to it when empty, and the relaxed pass is untouched, so
    //     this can never turn a non-empty pool into an empty one.
    //
    // So: covered ⊆ filtered by construction (more tokens under the same every() predicate), a
    // winner can change only on a line where some admitted record names the whole query and the
    // shipped winner did not, and every other line is byte-identical. Why >= 4: at 3 the first two
    // slots already cover two thirds of the name, and `grilled chicken breast` is pinned as a
    // non-brand line that must not move (possessive-brand-token-filter.test.ts).
    //
    // The tolerant compound / near-spelling match stays scoped to `headNounReAimable`
    // (brand-detected lines), which is exactly where this does not run.
    //
    // The SPECIALTY (`coconut milk`, `almond flour`, ...) and `&`/`and` COMPOUND branches now
    // participate too (S202, route 9). They require ONE token, so the head of the phrase was never
    // required: `coconut milk latte` -> ['coconut'] admitted plain Coconut Milk, and `cheese and
    // tomato omelet` -> ['cheese'] admitted a ham-and-cheese panini. Those branches mark
    // `derivation.narrowBranch` and expose their core tokens. Differences from the generic branch:
    //   - threshold 3, not 4: with a single required token, three core tokens already leave a
    //     head beyond the phrase that nothing demands (the generic branch requires two).
    //   - a SUBSET filter, not a second admit() with more tokens. admit() matches spelling exactly,
    //     so `ham and cheese omelette` dropped every `Omelet` record (refute F2/F8). The coverage
    //     test (`coversEveryToken()`) is singular/plural tolerant and spelling-folded
    //     (omelette/omelet), and covered is a subset of the admitted pool by construction.
    //   - function words and pure qualifiers are stripped from the coverage tokens
    //     (`narrowBranchCoverageTokens()`): `iced coffee with almond milk` otherwise required the
    //     word `with` and narrowed onto a Mocha record (refute F1).
    //   - a lone covering record is kept only if it adds at most
    //     NARROW_BRANCH_SINGLE_RECORD_MAX_EXTRA content words beyond the query: the only record
    //     covering `cheese and tomato omelet` was an omelet with chili, cheese, tomatoes and beans
    //     (refute F4), a worse answer than the pool it would have replaced.
    // The required token is unchanged, so the narrowing still yields when nothing covers the line.
    const coverageTokens = derivation.coreTokens;
    if (!relaxed && !headNounReAimable && coverageTokens !== undefined
        && coverageTokens.length >= (derivation.narrowBranch ? NARROW_BRANCH_FULL_COVERAGE_MIN_CORE : GENERIC_FULL_COVERAGE_MIN_CORE) && filtered.length > 1) {
        let covered: UnifiedCandidate[];
        if (derivation.narrowBranch) {
            const scored = filtered.map(c => ({ c, ...coversEveryToken(c, coverageTokens) })).filter(x => x.covers);
            covered = scored.length === 1 && scored[0].extra > NARROW_BRANCH_SINGLE_RECORD_MAX_EXTRA ? [] : scored.map(x => x.c);
        } else {
            const shippedTokens = mustHaveTokens;
            mustHaveTokens = coverageTokens;
            covered = admit();
            mustHaveTokens = shippedTokens;
        }
        if (covered.length > 0 && covered.length < filtered.length) {
            if (debug) {
                logger.info('filter.candidates.full_coverage_preferred', {
                    normalizedName,
                    coverageTokens,
                    before: filtered.length,
                    after: covered.length,
                });
            }
            filtered = covered;
        }
    }

    // The S3 second pass. ORDERED, never merged: it runs only on a pool the brand key emptied, so
    // it can turn zero candidates into some and can never displace one the brand key admitted.
    // Note it is slightly WIDER than the pre-K2 head relax it restores, because `headNounReAimable`
    // is true on exactly these (brand-detected) lines, so K2's compound / near-spelling last resort
    // applies to this token too (`sticks` finds `Breadsticks`). That is admit-only against an empty
    // pool: it can add, never subtract.
    //
    // Logged at WARN deliberately. It replaces a `logger.warn('mapping.all_filtered')` at the
    // caller, and the box runs at `warn` — logging the recovery at `info` would make this guard's
    // firing LESS observable in production than the failure it removes.
    if (relaxed && filtered.length === 0 && headNounRelaxFallback !== null) {
        mustHaveTokens = [headNounRelaxFallback];
        filtered = admit();
        logger.warn('filter.candidates.head_noun_relax_recovery', {
            normalizedName,
            headNoun: headNounRelaxFallback,
            admitted: filtered.length,
        });
    }

    // THE RELAXED PASS KEEPS THE CALORIE-CLASS MODIFIER CHECK (2026-09-05).
    //
    // The relaxed pass exists to REFILL a pool the strict must-have tokens emptied, and admit()
    // skips hasCriticalModifierMismatch() wholesale under `relaxed` so a `reduced fat` line can
    // still land on the standard food when no reduced-fat record exists. That leniency was
    // written for the FAT classes and silently covered the CALORIE class too. Measured on
    // `2 tbsp ghugh's sugar free honey mustard` (winner-diff `replay --verbose --debug`, master
    // 5411f7e, 2026-09-05): the strict pass empties (before:21 after:0 — the must-have `ghugh`
    // is unsatisfiable, the corpus spells the brand `G hughes`), the relaxed pass re-admits
    // twelve (before:21 after:12) INCLUDING the nine full-sugar brandless honey-mustard rows
    // at full-sugar densities that strict had just rejected for critical_modifier_mismatch, and
    // one of them wins the rerank at 0.236 against the G Hughes sugar-free record's 0.058. A
    // `sugar free` line billed as full-sugar honey mustard: the identity error IS the modifier.
    // Owner: PR "lane-a/relax-pass-keeps-calorie-modifiers" (backend) and its gate receipts.
    //
    // WHAT MOVES, AND THE PROPERTY THAT BOUNDS IT. Only candidates violating the CALORIE class
    // (hasCalorieModifierViolation — the module's own CALORIE_MODIFIERS / ALL_LOW_CAL_MODIFIERS
    // boundary) leave the relaxed pool; the fat classes keep today's leniency untouched. And if
    // removing them would leave the relaxed pool EMPTY, the pool is returned UNCHANGED — so no
    // line that resolves today loses its pool: THE POOL CANNOT EMPTY, and everything downstream of
    // that is MEASURED, NOT BOUNDED. An earlier draft of this line said "the only thing that can
    // change is the CHOICE", which overstates what the code guarantees — the choice moving is
    // exactly how a winner, a serving tier and a bill move with it, and none of those are bounded
    // by anything in this function. What bounds them is the gate receipt, not the control flow.
    // That is the STRONGER of the two empty-pool
    // properties: "the strict pool is non-empty" (what PR #395 shipped and was reverted for) is
    // not enough, because the relaxed pass is the pool on exactly these lines; S3 (#411) holds
    // the stronger one and so does this.
    //
    // WHY A POST-FILTER OVER THE FINISHED POOL, not a flag admit() reads. The S3 pass above is
    // ORDERED — brand key first, head noun only when the brand pass came back empty. A calorie
    // check applied INSIDE admit() could empty the brand-key pass on a line master never retries
    // and hand the head-noun retry a wider, foreign-brand pool — a second behaviour change riding
    // on the first. Narrowing the pool S3 finished with cannot change which S3 pass ran.
    // [reasoning from the control flow above; pinned by
    // __tests__/relaxed-pass-keeps-calorie-modifiers.test.ts, incl. the all-violate fallback]
    if (relaxed && rawLine && filtered.length > 0) {
        const kept = filtered.filter(c => !hasCalorieModifierViolation(rawLine, c.name));
        if (kept.length > 0 && kept.length < filtered.length) {
            // Logged at WARN and unconditionally, for the same reason the S3 block above says in
            // its own comment: the box runs at `warn` and `LOG_LEVEL` is absent from its `.env`,
            // so an `info` line inside `if (debug)` is invisible in production twice over. This
            // narrowing CHANGES WHICH RECORD WINS on the lines it fires on, and a behaviour
            // change whose firing cannot be observed on the host that serves it is not
            // instrumented at all. Cheap: it fires only when the pool actually shrank.
            logger.warn('filter.candidates.relaxed_calorie_modifier_narrowed', {
                normalizedName,
                rawLine,
                before: filtered.length,
                after: kept.length,
                removed: filtered.filter(c => !kept.includes(c)).slice(0, 3).map(c => c.name),
            });
            filtered = kept;
        }
    }

    const removedCount = candidates.length - filtered.length;

    if (debug && removedCount > 0) {
        logger.info('filter.candidates.removed', {
            normalizedName,
            mustHaveTokens,
            before: candidates.length,
            after: filtered.length,
            removed: candidates
                .filter(c => !filtered.includes(c))
                .slice(0, 3)
                .map(c => c.name),
        });
    }

    return {
        // s448a: window composition only; owner is the s448a report (mobile sync-docs/reports).
        filtered: demoteRemovedParts(filtered, removal.removed, removal.head),
        removedCount,
        reason: removedCount > 0 ? 'removed_by_must_have_tokens' : undefined,
    };
}

// ============================================================
// Token Derivation
// ============================================================

/** Core-token count at which filterCandidatesByTokens() prefers full-coverage records (#308). */
const GENERIC_FULL_COVERAGE_MIN_CORE = 4;
/** Core-token count at which the specialty / compound branches (one required token) prefer full coverage. */
const NARROW_BRANCH_FULL_COVERAGE_MIN_CORE = 3;
// Function words and pure qualifiers never become a coverage token (`iced coffee WITH almond milk`).
const COVERAGE_FUNCTION_WORDS = new Set(['and', 'with', 'for', 'the', 'of', 'in', 'on', 'or', 'plus', 'my', 'some', 'free', 'sugar', 'light', 'lite', 'low', 'fat', 'unsweetened', 'sweetened', 'organic']);
function narrowBranchCoverageTokens(tokens: string[]): string[] {
    return tokens.filter(t => !COVERAGE_FUNCTION_WORDS.has(t));
}
// The narrow-branch coverage test is a SUBSET filter over the admitted pool (covered is a subset of filtered by construction),
// singular/plural tolerant and spelling-folded, so `omelette` covers `Omelet` records.
export const COVERAGE_SPELLING_FOLD: Record<string, string> = { omelette: 'omelet', creme: 'cream', doughnut: 'donut', yoghurt: 'yogurt', chilli: 'chili', catsup: 'ketchup', bbq: 'barbecue', 'n': 'and' };
Object.setPrototypeOf(COVERAGE_SPELLING_FOLD, null); // s483 PROTO-KEY: a user word never reads an inherited key
function coverageForm(t: string): string {
    const f = COVERAGE_SPELLING_FOLD[t] ?? t;
    if (f.length > 4 && f.endsWith('ies')) return `${f.slice(0, -3)}y`;
    if (f.length > 4 && /(ches|shes|oes|xes)$/.test(f)) return f.slice(0, -2);
    if (f.length > 3 && f.endsWith('s') && !f.endsWith('ss')) return f.slice(0, -1);
    return f;
}
function coversEveryToken(candidate: UnifiedCandidate, coverage: string[]): { covers: boolean; extra: number } {
    const words = `${candidate.name} ${candidate.brandName ?? ''}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(coverageForm);
    const have = new Set(words);
    const want = coverage.map(coverageForm);
    const covers = want.every(t => have.has(t));
    const extra = [...have].filter(w => w.length > 2 && !want.includes(w) && !COVERAGE_FUNCTION_WORDS.has(w) && !/^\d/.test(w) && !['small', 'medium', 'large', 'regular', 'serving', 'piece'].includes(w)).length;
    return { covers, extra };
}
// A ONE-record narrowing is kept only when that record adds at most this many content words beyond the query (the lone covering record
// for `cheese and tomato omelet` was an omelet record that also names chili and beans).
const NARROW_BRANCH_SINGLE_RECORD_MAX_EXTRA = 2;

/**
 * `out.coreTokens` is set on the positional core-token path (the full core list the first two
 * slots were taken from) and, with `out.narrowBranch = true`, on the SPECIALTY and `&`/`and`
 * COMPOUND early returns (the stripped token list of the whole phrase, whose head those branches
 * never required). The British-term early return sets neither. The returned tokens are
 * unaffected by passing `out`.
 */
export function deriveMustHaveTokens(normalizedName: string, out?: { coreTokens?: string[]; narrowBranch?: boolean }): string[] {
    const tokens = normalizedName
        .toLowerCase()
        .split(/[^\w]+/)
        .filter(t => t.length > 2 && !STOP_WORDS.has(t));

    if (tokens.length === 0) return [];

    // Check if this is a specialty ingredient
    const nameLower = normalizedName.toLowerCase();

    // Plum/Roma/Petite tomatoes should require the tomato token (avoid plum fruit matches)
    if (/(plum|roma|petite)\s+tomato/.test(nameLower)) {
        return ['tomato'];
    }
    const isSpecialty = SPECIALTY_PATTERNS.some(p => p.test(nameLower));

    if (isSpecialty && tokens.length > 1) {
        // For specialty items, find the most distinctive token
        // Skip common qualifiers like "unsweetened" to find the main ingredient
        const qualifiers = new Set(['unsweetened', 'sweetened', 'organic', 'raw', 'fresh', 'dried']);

        const distinctiveTokens = tokens.filter(t => !qualifiers.has(t));
        if (distinctiveTokens.length > 0) {
            // Expose the full token list so the full-coverage preference can narrow
            // `coconut milk latte` to a record naming the latte; the required token is unchanged.
            if (out) { out.coreTokens = narrowBranchCoverageTokens(distinctiveTokens); out.narrowBranch = true; }
            // Return just the first distinctive token (e.g., "coconut" from "unsweetened coconut milk")
            return distinctiveTokens.slice(0, 1);
        }

        // Fallback to first token if all are qualifiers
        return tokens.slice(0, 1);
    }

    // For queries with dietary/modifier tokens, be more lenient
    // These are "nice to have" but shouldn't be required for basic matching
    const MODIFIER_TOKENS = new Set([
        'reduced', 'calorie', 'calories', 'lowfat', 'nonfat', 'light', 'lite',
        'fat', 'free', 'sugar', 'sodium', 'salt', 'unsalted', 'salted',
        'whole', 'skim', 'part', 'extra', 'lean', 'diet',
        // Pure qualifier words (intensity/negation — never food nouns)
        // e.g. "low fat popcorn" → 'low' must NOT become the required token
        'low', 'high', 'no', 'non', 'zero',
        // Dietary preference modifiers (these describe HOW the food is made, not WHAT it is)
        'vegetarian', 'vegan', 'plant', 'meatless', 'dairy',
        // Size/age modifiers
        'baby', 'mini', 'petite', 'small', 'large', 'jumbo', 'young', 'mature',
        // Unit-like words that shouldn't be mandatory tokens
        'bunch', 'bundle', 'sprig', 'stalk', 'head', 'clove',
        // Flavor/texture descriptors
        'buttery', 'nutty', 'tangy', 'zesty', 'spicy', 'mild',
        // Color/variety modifiers  
        'dark', 'golden', 'white', 'red', 'green', 'yellow', 'black',
        // Form modifiers
        'granules', 'granulated', 'flakes', 'powder', 'powdered', 'ground', 'dried', 'fresh', 'freshly', 'frozen',
        // Processing modifiers
        'toasted', 'roasted', 'raw', 'cooked', 'canned', 'diced', 'sliced', 'chopped',
        // Processing state modifiers — describe form, not identity
        // e.g. "1 tsp dry mustard" should not require both "dry" AND "mustard"
        'dry', 'wet', 'liquid', 'solid',
        // Cut-shape descriptors — describe how the food is cut, not what it is
        // e.g. "3 strips green peppers" should not require "strips" in every candidate
        // e.g. "2 cup strawberry halves" should not require "halves" in every candidate
        'strip', 'strips', 'floret', 'florets', 'wedge', 'wedges',
        'chunk', 'chunks', 'cube', 'cubes',
        'half', 'halves', 'quarter', 'quarters', 'third', 'thirds',
        // Texture modifiers
        'creamy', 'smooth', 'chunky', 'thick', 'thin',
        // Prep/state modifiers
        'undrained', 'drained', 'rinsed', 'peeled', 'seeded', 'pitted', 'shelled',
        'unsweetened', 'sweetened', 'organic', 'natural', 'pure', 'plain',
        // Cooking descriptors (often in candidate names, not core ingredient)
        'broth', 'bouillon', 'consomme', 'stock',
    ]);

    // Check if this is a multi-word British term that should match as a phrase
    // For these, we only require the non-British tokens (e.g., "peas" from "mange tout snap peas")
    const BRITISH_MULTI_WORD = [
        'mange tout', 'spring onion', 'spring onions',
        'single cream', 'double cream', 'icing sugar',
        'caster sugar', 'plain flour', 'self raising',
        'coriander leaves', 'rocket leaves',
    ];

    // Check if name CONTAINS any British multi-word term
    const containsBritishTerm = BRITISH_MULTI_WORD.some(term => nameLower.includes(term));
    if (containsBritishTerm) {
        // For British multi-word terms, only require tokens that AREN'T part of the British phrase
        // e.g., "mange tout snap peas" → only require "snap" or "peas"
        const britishTokens = new Set(['mange', 'tout', 'spring', 'single', 'double',
            'icing', 'caster', 'plain', 'self', 'raising', 'coriander', 'rocket']);
        const nonBritishTokens = tokens.filter(t => !britishTokens.has(t));

        if (nonBritishTokens.length > 0) {
            // Return just the non-British tokens (like "peas" or "snap")
            return nonBritishTokens.slice(0, 2);
        }
        // If all tokens are British terms, just return the last one
        return tokens.slice(-1);
    }

    // For compound ingredients with "&" or "and", only require ONE of the components
    // e.g., "baby spinach & kale" → only require "spinach" (not both "spinach" AND "kale")
    if (nameLower.includes('&') || nameLower.includes(' and ')) {
        const parts = nameLower.split(/\s*[&]\s*|\s+and\s+/);
        if (parts.length >= 2) {
            // Get core tokens from the first component only
            const firstPartTokens = parts[0].split(/[^\w]+/).filter(t =>
                t.length > 2 && !STOP_WORDS.has(t) && !MODIFIER_TOKENS.has(t)
            );
            if (firstPartTokens.length > 0) {
                // Same exposure for the compound branch (`cheese and tomato omelet`).
                if (out) {
                    out.coreTokens = narrowBranchCoverageTokens(tokens.filter(t => !MODIFIER_TOKENS.has(t)));
                    out.narrowBranch = true;
                }
                return firstPartTokens.slice(0, 1);  // Just require first component's core token
            }
        }
    }

    // Separate core tokens from modifier tokens
    const coreTokens = tokens.filter(t => !MODIFIER_TOKENS.has(t));

    // Require up to 2 core tokens so that qualifier-only matches are caught.
    // e.g. "low fat popcorn" → coreTokens=["popcorn"] ("low" is now a MODIFIER) → requires "popcorn"
    // e.g. "almond flour" → coreTokens=["almond","flour"] → requires both to be present
    if (coreTokens.length >= 1) {
        if (out) out.coreTokens = coreTokens;
        return keepAFoodToken(coreTokens.slice(0, 2), coreTokens, normalizedName);
    }

    // If ALL tokens are modifiers (rare), just use the first token
    return tokens.slice(0, 1);
}

// ============================================================
// Helper Functions
// ============================================================

function normalizeCandidateName(candidate: UnifiedCandidate): string {
    const parts = [candidate.name];
    if (candidate.brandName) parts.push(candidate.brandName);
    return parts.join(' ').toLowerCase();
}

function tokenize(text: string): Set<string> {
    return new Set(
        text
            .toLowerCase()
            .split(/[^\w]+/)
            .filter(t => t.length > 2)
    );
}

/**
 * Remove apostrophes so a possessive brand tokenizes as one word.
 *
 * `tokenize()` splits on `[^\w]+`, and the apostrophe is not a word character,
 * so "Trader Joe's" yields `{trader, joe}` — the orphan `s` is then dropped by
 * the `length > 2` filter. An apostrophe-free query token (`joes`) therefore has
 * nothing to match, and the plural rescue cannot bridge the gap either because
 * `singularize('joes')` hits the `-oes` branch and returns `jo`, not `joe`.
 *
 * Only `'` and its typographic variants are folded. Every other separator keeps
 * its current behaviour.
 */
function foldApostrophes(text: string): string {
    return text.replace(/['’`]/g, '');
}

/**
 * A brand-led query must still require something about the FOOD.
 *
 * `deriveMustHaveTokens()` takes the first two core tokens positionally, and
 * `filterCandidatesByTokens()` requires `every()` one of them — a hard reject with no
 * ratio and no coverage threshold. When the brand is two tokens long it fills both
 * slots and the food token is never required at all:
 *
 *     kirkland signature mini croissants -> ['kirkland','signature']
 *     great value fat free cheddar cheese -> ['great','value']
 *     sams club members mark chicken     -> ['sams','club']
 *
 * so ANY product of that brand satisfies admission. Measured live 2026-08-14:
 * `kirkland signature mini croissants` returned a filled pastry of that brand at
 * 25 g, several times under the generic form's bill. Single-token brands were
 * never affected — `costco mini croissants` -> ['costco','croissants'] already keeps the
 * food — so this is specifically a multi-token-brand defect, and it is brand-agnostic
 * rather than retailer-specific.
 *
 * This matters more than a ranking bug: the correct record is deleted BEFORE
 * `buildRerankPool()` is reached, so no reranking change can recover it. The empty-pool
 * relax pass does not save it either — the caller retries with `{relaxed:true}` only when
 * `filtered.length === 0`, and one surviving generic keeps the pool non-empty.
 *
 * The repair keeps ONE brand token (so the brand still constrains admission) and spends
 * the second slot on the first non-brand core token. It is a no-op unless all of:
 * the query is brand-detected, every selected token belongs to the brand, and a non-brand
 * core token exists — i.e. it cannot loosen a query that already required a food token.
 *
 * KNOWN LIMIT, measured 2026-08-14, deliberately not fixed here. A query naming TWO brands
 * is not repaired: `sams club members mark chicken` detects `members mark`, so the selected
 * `['sams','club']` read as non-brand tokens against that lexicon entry and the guard
 * correctly declines to touch them. The result is still brand-only and still requires no
 * food token. Repairing it needs multi-brand detection inside `detectBrandInQuery()`, which
 * is a brand-detector change — a different blast radius, and one the frozen-pool winner-diff
 * cannot observe at all (it replays `isBrandedQuery`/`targetBrand` frozen). Pinned by a test.
 */
function keepAFoodToken(selected: string[], allCore: string[], normalizedName: string): string[] {
    if (selected.length === 0) return selected;

    const detection = detectBrandInQuery(normalizedName);
    if (!detection.isBranded || !detection.matchedBrand) return selected;

    const brandTokens = new Set(
        foldApostrophes(detection.matchedBrand.toLowerCase()).split(/[^\w]+/).filter(Boolean)
    );
    if (brandTokens.size === 0) return selected;

    const isBrandToken = (t: string): boolean => brandTokens.has(t) || brandTokens.has(foldApostrophes(t));

    // K2 (2026-08-25): the food slot is the HEAD NOUN — the LAST non-brand core token — and it
    // is spent on EVERY brand-detected line, not only on one whose slots are all brand tokens.
    //
    // The pre-K2 rule took the first two core tokens in order, so on a brand-led line the food
    // slot went to whatever word happened to follow the brand — which in a menu item is the
    // MODIFIER, never the dish:
    //
    //   dairy queen chicken strip basket -> ['queen','chicken']  admits every chicken item and
    //                                       deletes the four chicken-strip-basket rows
    //   wendys biggie fries              -> ['wendys','biggie']  deletes every fries row
    //   papa johns chicken wings         -> ['papa','chicken']   deletes the flavoured wings rows
    //   el pollo loco chicken burrito    -> ['pollo','chicken']  admits every chicken item
    //
    // Requiring the head noun instead is the only PRE-WINDOW lever that puts the basket/wings/
    // fries rows inside the rerank window at all: the window is 10 per lane and preserves gather
    // order, so a record the modifier-shaped filter admits late is never scored
    // (`reports/2026-08-05_the-rerank-window-crowds-out-generics.md`).
    //
    // Two false-positive classes are known and accepted, both measured 2026-08-25:
    //   (a) a head noun the record spells differently — `pizza hut cheese sticks` against an FS
    //       compound word, `red robin tavern double burger` against OFF `Reds Tavern Double`.
    //       The match is word-bounded, so `sticks` does not find `breadsticks`; the relax pass
    //       re-requires the same head, and the line falls to the AI-stub lane.
    //   (b) a trailing flavour/size word that survived MODIFIER_TOKENS — `gatorade cool blue`
    //       -> `blue`. Mostly harmless: it admits the flavour SKU, which is what was asked for.
    // Owner, with the firing population and the winner-diff receipt:
    // KindaHealthyMobile sync-docs/reports/2026-08-25_n1-the-product-name-survives-normalization.md
    //
    // ORDERING. This rule must not ship before N1: pre-N1, `normalizeIngredientName()` INJECTED
    // the token this rule then requires — `chobani vanilla` normalized to `chobani vanilla
    // extract`, so the head noun was `extract`, a word the shopper never typed (33 corpus lines).
    const head = [...allCore].reverse().find(t => !isBrandToken(t));
    if (!head) return selected;  // a bare brand query ("kirkland signature"); nothing to add

    // The two slots are THE BRAND TOKEN and THE HEAD NOUN. Taking `selected[0]` verbatim (which
    // is how this rule was first written) LOOSENS admission whenever slot 0 is already the head:
    // `cinnamon chex` selected ['cinnamon','chex'] with head `cinnamon` collapsed to
    // ['cinnamon'], dropping the brand and admitting every cinnamon product. This rule must only
    // ever re-aim the second slot, never shrink the requirement.
    const brandSlot = selected.find(isBrandToken) ?? selected[0];
    if (brandSlot === head) return [head];
    return [brandSlot, head];
}
