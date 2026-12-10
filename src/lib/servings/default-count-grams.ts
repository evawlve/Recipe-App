/**
 * Default Count Grams
 * 
 * Step 7 of AI Cost Reduction Refactor:
 * Provides deterministic serving estimates for common count units without LLM.
 * Falls back to this before attempting LLM estimation.
 * 
 * Sources:
 * - USDA FoodData Central (primary)
 * - Common nutritional references
 * - FatSecret cached serving data analysis
 */

import { singularizeUnit } from '../mapping/count-label';
import { COUNT_NOUN_UNITS } from '../parse/unit';

// ============================================================
// Types
// ============================================================

export interface CountDefault {
    /** Weight in grams */
    grams: number;
    /** Confidence level (0.7-0.95 typically) */
    confidence: number;
    /** Source of this default */
    source: 'seed' | 'derived' | 'usda';
    /** Canonical seed key that matched (e.g. 'bread slice' for alias 'bread') */
    key?: string;
}

interface SeedEntry {
    /** Base gram weight for default size */
    grams: number;
    /** Confidence in this estimate */
    confidence: number;
    /** Optional size variants */
    sizes?: {
        small?: number;
        medium?: number;
        large?: number;
    };
    /** Aliases that should match this food */
    aliases?: string[];
    /**
     * Reachable ONLY when the whole name (after EXACT_ONLY_LEAD_RE's produce descriptors) is the key or an
     * alias: never by the last-two-words / last-word fallbacks, so a flavour or compound product name
     * (`Cape cod jalapeno`, `Jamón Serrano`, `Activia Prune`, `Sparkling Clementine`) cannot take the piece.
     */
    exactOnly?: boolean;
}

// ============================================================
// Seed Data: Common Count-Based Servings
// These are well-established weights from USDA and nutritional references
// ============================================================

const COUNT_DEFAULTS: Record<string, SeedEntry> = {
    // ===== EGGS =====
    'egg': { grams: 50, confidence: 0.95, sizes: { small: 38, medium: 44, large: 50 }, aliases: ['eggs', 'chicken egg'] },
    'egg white': { grams: 33, confidence: 0.9, aliases: ['egg whites'] },
    'egg yolk': { grams: 17, confidence: 0.9, aliases: ['egg yolks'] },

    // ===== FRUITS =====
    'apple': { grams: 182, confidence: 0.9, sizes: { small: 149, medium: 182, large: 223 }, aliases: ['apples'] },
    'banana': { grams: 118, confidence: 0.95, sizes: { small: 81, medium: 118, large: 136 }, aliases: ['bananas'] },
    'orange': { grams: 131, confidence: 0.9, sizes: { small: 96, medium: 131, large: 184 }, aliases: ['oranges'] },
    'lemon': { grams: 58, confidence: 0.85, aliases: ['lemons'] },
    'lime': { grams: 67, confidence: 0.85, aliases: ['limes', 'lime juice'] },
    'avocado': { grams: 201, confidence: 0.9, sizes: { small: 136, medium: 201, large: 304 }, aliases: ['avocados'] },
    'peach': { grams: 150, confidence: 0.85, sizes: { small: 130, medium: 150, large: 175 }, aliases: ['peaches'] },
    'pear': { grams: 178, confidence: 0.85, sizes: { small: 148, medium: 178, large: 209 }, aliases: ['pears'] },
    'plum': { grams: 66, confidence: 0.85, aliases: ['plums'] },
    'kiwi': { grams: 69, confidence: 0.85, aliases: ['kiwis', 'kiwifruit'] },
    'mango': { grams: 336, confidence: 0.85, aliases: ['mangos', 'mangoes'] },
    'grapefruit': { grams: 256, confidence: 0.85, sizes: { small: 200, medium: 256, large: 325 }, aliases: ['grapefruits'] },
    'strawberry': { grams: 12, confidence: 0.8, sizes: { small: 7, medium: 12, large: 18 }, aliases: ['strawberries'] },
    'blueberry': { grams: 1.5, confidence: 0.7, aliases: ['blueberries'] },

    // ===== SMALL PRODUCE, PER PIECE (s462 SMALL-PRODUCE-PIECE) =====
    // Without a row, a counted small fruit or chile found no per-piece weight:
    // `2 dates` billed the 100 g count floor (308 kcal) and `1 chipotle pepper`
    // the 164 g BELL pepper through the bare `pepper` alias below. Each weight is
    // the per-piece row of the generic (brandless, USDA-derived) FatSecret / FDC
    // record we already hold ('1 date' 8.3 g, '1 pepper' 14 g, '1 sprout' 19 g);
    // chipotle has no such row and takes the OffFood label median for chipotle
    // in adobo, `2 peppers (30 g)` (La Costena, La Morena). Specific
    // `<variety> pepper` keys win over the `pepper` alias for an exact name.
    //
    // EXACT-ONLY (s462 rf-produce): each of these words is also a FLAVOUR or a
    // compound name in the corpus (3,680 records end in one: cheese and chips
    // `... jalapeno`, `Jamón Serrano` ham, `Activia Prune`, `Sparkling
    // Clementine`, `Mamoul With Date`). Through the last-word fallback the
    // replay billed `2 slices jamon serrano` 50 -> 2 g, `1 activia prune` 125
    // -> 8.4 g and `1 sparkling clementine` 248 -> 74 g, so these rows answer
    // only a name that IS the produce (getDefaultCountServing()).
    //
    // DELIBERATELY ABSENT (measured on the s462 replay, not guessed):
    //   - apricot, fig, cherry: the parser moves `dried` into qualifiers, so
    //     `three dried apricots` reaches this table as `apricots` and billed a
    //     35 g FRESH apricot per piece (24 g -> 105 g on off_0869151200345);
    //   - raspberry (and cherry again): a flavour word at the end of a RECORD
    //     name. The ambiguous-unit rung reads the record name, so `1 scoop ghost
    //     whey` on "Ghost Clear Whey Blue Raspberry" fell from its cached 21.5 g
    //     scoop to a 1.9 g raspberry (303 organic events).
    'jalapeno pepper': { grams: 14, confidence: 0.85, exactOnly: true, aliases: ['jalapeno peppers', 'jalapeno', 'jalapenos', 'jalapeño pepper', 'jalapeño peppers', 'jalapeño', 'jalapeños'] },
    'serrano pepper': { grams: 6.1, confidence: 0.85, exactOnly: true, aliases: ['serrano peppers', 'serrano', 'serranos'] },
    'habanero pepper': { grams: 4.5, confidence: 0.8, exactOnly: true, aliases: ['habanero peppers', 'habanero', 'habaneros'] },
    'chipotle pepper': { grams: 15, confidence: 0.8, exactOnly: true, aliases: ['chipotle peppers'] },
    'date': { grams: 8.3, confidence: 0.85, exactOnly: true, aliases: ['dates'] },
    'medjool date': { grams: 24, confidence: 0.85, exactOnly: true, aliases: ['medjool dates'] },
    'prune': { grams: 8.4, confidence: 0.85, exactOnly: true, aliases: ['prunes'] },
    'lychee': { grams: 9.6, confidence: 0.85, exactOnly: true, aliases: ['lychees'] },
    'clementine': { grams: 74, confidence: 0.85, exactOnly: true, aliases: ['clementines'] },
    'tangerine': { grams: 84, confidence: 0.85, exactOnly: true, sizes: { small: 70, medium: 84, large: 98 }, aliases: ['tangerines'] },
    'brussels sprout': { grams: 19, confidence: 0.85, exactOnly: true, aliases: ['brussels sprouts', 'brussel sprout', 'brussel sprouts'] },

    // ===== VEGETABLES =====
    'potato': { grams: 213, confidence: 0.9, sizes: { small: 170, medium: 213, large: 284 }, aliases: ['potatoes'] },
    'sweet potato': { grams: 180, confidence: 0.9, sizes: { small: 130, medium: 180, large: 225 }, aliases: ['sweet potatoes'] },
    'tomato': { grams: 123, confidence: 0.9, sizes: { small: 91, medium: 123, large: 182 }, aliases: ['tomatoes'] },
    'grape tomato': { grams: 5, confidence: 0.85, sizes: { small: 4, medium: 5, large: 7 }, aliases: ['grape tomatoes'] },
    'cherry tomato': { grams: 17, confidence: 0.85, sizes: { small: 12, medium: 17, large: 22 }, aliases: ['cherry tomatoes'] },
    'onion': { grams: 150, confidence: 0.85, sizes: { small: 70, medium: 150, large: 225 }, aliases: ['onions'] },
    'carrot': { grams: 72, confidence: 0.85, sizes: { small: 50, medium: 72, large: 85 }, aliases: ['carrots'] },
    'baby carrot': { grams: 10, confidence: 0.85, aliases: ['baby carrots', 'baby cut carrots', 'baby-cut carrots'] },
    'celery stalk': { grams: 40, confidence: 0.85, aliases: ['celery stalks', 'celery'] },
    'cucumber': { grams: 301, confidence: 0.85, aliases: ['cucumbers'] },
    'persian cucumber': { grams: 60, confidence: 0.85, sizes: { small: 40, medium: 60, large: 90 }, aliases: ['persian cucumbers', 'mini cucumber', 'mini cucumbers', 'baby cucumber', 'baby cucumbers'] },
    'bell pepper': { grams: 164, confidence: 0.85, sizes: { small: 119, medium: 164, large: 186 }, aliases: ['bell peppers', 'pepper', 'peppers'] },
    'poblano pepper': { grams: 65, confidence: 0.85, aliases: ['poblano peppers', 'poblano'] },
    'anaheim pepper': { grams: 45, confidence: 0.85, aliases: ['anaheim peppers', 'anaheim chili', 'anaheim chile'] },
    'leek': { grams: 89, confidence: 0.85, aliases: ['leeks'] },
    'lettuce leaf': { grams: 15, confidence: 0.85, aliases: ['lettuce leaves', 'lettuce'] },
    'lettuce head': { grams: 500, confidence: 0.85, aliases: ['lettuce heads'] },
    'garlic clove': { grams: 3, confidence: 0.9, aliases: ['garlic cloves', 'clove garlic'] },
    'mushroom': { grams: 18, confidence: 0.8, aliases: ['mushrooms'] },
    'zucchini': { grams: 196, confidence: 0.85, sizes: { small: 118, medium: 196, large: 323 }, aliases: ['zucchinis', 'courgette'] },
    'broccoli floret': { grams: 11, confidence: 0.75, aliases: ['broccoli florets'] },
    'cauliflower floret': { grams: 13, confidence: 0.75, aliases: ['cauliflower florets'] },
    'corn ear': { grams: 103, confidence: 0.85, sizes: { small: 77, medium: 103, large: 127 }, aliases: ['corn on the cob', 'ear of corn'] },
    // THIN/LIGHT produce - important to have small weights
    'scallion': { grams: 15, confidence: 0.9, sizes: { small: 10, medium: 15, large: 25 }, aliases: ['scallions'] },
    'green onion': { grams: 15, confidence: 0.9, sizes: { small: 10, medium: 15, large: 25 }, aliases: ['green onions'] },
    'spring onion': { grams: 15, confidence: 0.9, sizes: { small: 10, medium: 15, large: 25 }, aliases: ['spring onions'] },
    'mint': { grams: 30, confidence: 0.85, aliases: ['fresh mint', 'mint bunch'] },
    'cilantro': { grams: 30, confidence: 0.85, aliases: ['fresh cilantro', 'cilantro bunch'] },
    'parsley': { grams: 30, confidence: 0.85, aliases: ['fresh parsley', 'parsley bunch'] },
    'basil': { grams: 30, confidence: 0.85, aliases: ['fresh basil', 'basil bunch'] },
    'thyme': { grams: 15, confidence: 0.85, aliases: ['fresh thyme', 'thyme bunch'] },
    'rosemary': { grams: 15, confidence: 0.85, aliases: ['fresh rosemary', 'rosemary bunch'] },

    // ===== BREAD & BAKED GOODS =====
    'bread slice': { grams: 30, confidence: 0.85, aliases: ['slice bread', 'bread'] },
    'tortilla': { grams: 45, confidence: 0.8, sizes: { small: 25, medium: 45, large: 70 }, aliases: ['tortillas'] },
    'english muffin': { grams: 57, confidence: 0.85, aliases: ['english muffins'] },
    'bagel': { grams: 98, confidence: 0.8, sizes: { small: 71, medium: 98, large: 131 }, aliases: ['bagels'] },
    'croissant': { grams: 57, confidence: 0.8, sizes: { small: 40, medium: 57, large: 67 }, aliases: ['croissants'] },
    'pancake': { grams: 38, confidence: 0.75, aliases: ['pancakes', 'hotcake'] },
    'waffle': { grams: 75, confidence: 0.8, aliases: ['waffles'] },
    'muffin': { grams: 113, confidence: 0.75, sizes: { small: 66, medium: 113, large: 139 }, aliases: ['muffins'] },
    'wonton wrapper': { grams: 7, confidence: 0.85, aliases: ['wonton wrappers', 'wonton skin', 'wonton skins', 'wonton wrap'] },

    // ===== DAIRY & CHEESE =====
    'cheese slice': { grams: 21, confidence: 0.85, aliases: ['slice cheese', 'american cheese slice', 'mozzarella slice', 'slice mozzarella', 'provolone slice', 'slice provolone'] },
    'cheese stick': { grams: 28, confidence: 0.85, aliases: ['string cheese', 'cheese sticks'] },

    // ===== MEAT & PROTEIN =====
    'ham slice': { grams: 25, confidence: 0.85, aliases: ['slice ham', 'deli ham slice', 'sliced ham'] },
    'chicken breast': { grams: 174, confidence: 0.85, sizes: { small: 140, medium: 174, large: 225 }, aliases: ['chicken breasts', 'breast', 'breasts'] },
    'chicken thigh': { grams: 116, confidence: 0.85, aliases: ['chicken thighs'] },
    'chicken wing': { grams: 34, confidence: 0.85, aliases: ['chicken wings', 'wing'] },
    'chicken skin': { grams: 15, confidence: 0.85, aliases: ['chicken skins', 'skin'] },
    // Breaded chicken pieces: the label serving is often a multi-piece "portion"
    // (e.g. Real Good "1 portion (112g)" ≈ 3 tenders), so a counted piece must use a
    // per-piece weight, NOT the whole portion — otherwise "3 tenders" bills 3×112=336g.
    // ~37g/tender matches USDA breaded chicken strip. Fully-qualified `chicken …`
    // aliases only, so "steak strips"/"beef tenderloin" can't be hijacked. (n-mq-21)
    'chicken tender': { grams: 37, confidence: 0.85, aliases: ['chicken tenders', 'chicken strip', 'chicken strips', 'chicken finger', 'chicken fingers', 'chicken tenderloin', 'chicken tenderloins'] },
    'chicken nugget': { grams: 18, confidence: 0.85, aliases: ['chicken nuggets'] },
    'bacon strip': { grams: 12, confidence: 0.85, aliases: ['bacon strips', 'strip bacon', 'bacon slice'] },
    'sausage link': { grams: 45, confidence: 0.8, aliases: ['sausage links', 'breakfast sausage'] },
    'sausage patty': { grams: 27, confidence: 0.8, aliases: ['sausage patties'] },
    'hot dog': { grams: 45, confidence: 0.85, aliases: ['hot dogs', 'frankfurter'] },
    'shrimp': { grams: 5, confidence: 0.75, sizes: { small: 3, medium: 5, large: 8 }, aliases: ['shrimps', 'prawn'] },

    // ===== NUTS & SEEDS =====
    'almond': { grams: 1.2, confidence: 0.85, aliases: ['almonds'] },
    'walnut half': { grams: 4, confidence: 0.85, aliases: ['walnut halves', 'walnut'] },
    'cashew': { grams: 1.5, confidence: 0.85, aliases: ['cashews'] },
    'pecan half': { grams: 2.5, confidence: 0.85, aliases: ['pecan halves', 'pecan'] },

    // ===== CONDIMENTS & SWEETENERS =====
    'sugar packet': { grams: 4, confidence: 0.9, aliases: ['packet sugar', 'sugar packets'] },
    'sweetener packet': { grams: 1, confidence: 0.9, aliases: [
        'packet sweetener', 'sweetener packets', 'splenda packet',
        // Bare-name aliases: "1 packet sweetener" often parses as foodName=sweetener, unit=packet
        'sweetener', 'splenda', 'sucralose', 'stevia packet', 'aspartame packet',
    ] },
    'ketchup packet': { grams: 9, confidence: 0.85, aliases: ['packet ketchup'] },
    'mustard packet': { grams: 5, confidence: 0.85, aliases: ['packet mustard', 'mustard'] },
    'mayonnaise packet': { grams: 12, confidence: 0.85, aliases: ['mayo packet', 'packet mayo'] },
    'butter pat': { grams: 5, confidence: 0.9, aliases: ['pat butter', 'pat of butter'] },

    // ===== PANTRY DEFAULTS (High Frequency) =====
    'garlic salt teaspoon': { grams: 6, confidence: 0.95, aliases: ['tsp garlic salt', 'garlic salt tsp'] },
    'garlic salt tbsp': { grams: 18, confidence: 0.95, aliases: ['tablespoon garlic salt', 'garlic salt tablespoon'] },
    'omega blended cooking oil tablespoon': { grams: 14, confidence: 0.95, aliases: ['tbsp omega blended cooking oil', 'omega blended cooking oil tbsp', 'omega blended cooking oil tablespoon'] },
    'omega blended cooking oil teaspoon': { grams: 4.7, confidence: 0.95, aliases: ['tsp omega blended cooking oil', 'omega blended cooking oil tsp', 'omega blended cooking oil teaspoon'] },

    // ===== STOCK & BOUILLON =====
    'bouillon cube': { grams: 4, confidence: 0.9, aliases: ['stock cube', 'broth cube', 'bullion cube'] },

    // ===== OTHER COMMON ITEMS =====
    'cookie': { grams: 30, confidence: 0.7, sizes: { small: 15, medium: 30, large: 45 }, aliases: ['cookies'] },
    // s485 GALLETAS-COUNT: a counted plain galleta is that many small biscuits. With no seed, `dos galletas` on the
    // serving-less brandless `Galletas` record off_0195602012701 fell to buildOffResult()'s whole-package rung (D)
    // (its first name token passes as a pseudo-brand) and billed two 113.4 g packages, 226.8 g (deploy 83 warm).
    // 7 g: the median per-piece weight of the OFF labels that count galletas (`N galletas (X g)`, n=10, median 6.85,
    // p25 5.6, p75 10.7; read-only SQL 2026-12-09), the default of daily-list item 60. EXACT-ONLY: a named kind
    // (`galletas marias`, `galletas saladas`, `galletas de chocolate`), a size word (`galletas grandes`) and a dish
    // (`atole de galleta`) never read it. The diminutive is the same biscuit: `dos galletitas` rode the same cache row.
    'galleta': { grams: 7, confidence: 0.6, exactOnly: true, aliases: ['galletas', 'galletita', 'galletitas'] },
    'cracker': { grams: 4, confidence: 0.75, aliases: ['crackers'] },
    // A cracker SLEEVE is a container unit, so the 4g per-piece seed above is
    // structurally barred from answering it (see CONTAINER_UNITS below) and the
    // request falls through to the AI estimator. That estimator PERSISTS what it
    // draws: after the 2026-07-30 refresh deleted every derived OffServing row,
    // the redraw came back 200g (was 150g) and upsertServing made it permanent,
    // turning golden case n-svk-05 into a standing red. A deterministic rung
    // stops the dice being rolled at all.
    // DERIVED, not measured: no saltine product in the OFF corpus carries a
    // sleeve serving (checked 2026-07-31 — servings are per-cracker, 25-48g).
    // 113g = the corpus's own 453g box (barcode 0011224490904 "Saltines", i.e.
    // 1 lb) over the standard 4 sleeves. Sits mid-band against the golden
    // assertion [70,170], and near the 150g the system used pre-refresh.
    'saltine crackers sleeve': {
        grams: 113, confidence: 0.8,
        aliases: ['sleeve saltine crackers', 'sleeve of saltine crackers', 'saltines sleeve', 'sleeve saltines'],
    },
    'olive': { grams: 4, confidence: 0.8, sizes: { small: 3, medium: 4, large: 5 }, aliases: ['olives'] },
    'kalamata olive': { grams: 4, confidence: 0.8, sizes: { small: 3, medium: 4, large: 5 }, aliases: ['kalamata olives', 'kalamata'] },
    'pickle': { grams: 35, confidence: 0.75, aliases: ['pickles'] },
    'ice cube': { grams: 30, confidence: 0.85, aliases: ['ice cubes', 'ice'] },
    'spray': { grams: 0.25, confidence: 0.9, aliases: ['sprays', 'squirt', 'squirts'] },
    // Cooking spray duration: 1 second of spray ≈ 0.25g oil
    'second': { grams: 0.25, confidence: 0.85, aliases: ['seconds'] },

    // ===== COUNT SNACKS (small discrete pieces) =====
    // Curated per-piece weights for common count-logged snacks. Without these,
    // buildOffResult's unitless-count branch found no per-piece and billed the
    // 100g no-serving default PER PIECE ("10 tortilla chips" → 1000g). Specific
    // entries also override generic seeds that were too heavy for a branded item
    // (goldfish vs the 4g 'cracker' seed; oreo vs the 30g 'cookie' seed; a 35g
    // Eggo vs the 75g 'waffle' seed). More-specific last-two-word aliases win
    // over the generic last-word match, so these take precedence.
    'tortilla chip': { grams: 2, confidence: 0.75, aliases: ['tortilla chips'] },
    'potato chip': { grams: 1, confidence: 0.7, aliases: ['potato chips', 'chips', 'chip'] },
    'pretzel': { grams: 2, confidence: 0.7, sizes: { small: 1, medium: 2, large: 6 }, aliases: ['pretzels', 'mini pretzel', 'mini pretzels'] },
    'rice cake': { grams: 9, confidence: 0.8, aliases: ['rice cakes'] },
    // Flavoured rice cakes weigh more than the plain 9 g cake, and a counted
    // line on a label-less flavoured record ("2 chocolate rice cakes" on
    // off_05903002) reached the plain seed through the last-two-words
    // fallback. EXACT names only: each key is three or more words, so the
    // last-two and last-word fallbacks can never return it for another food.
    // Grams are the US label medians (OffFood one-cake labels, s457 pd-rc):
    // chocolate 15 g (Quaker), caramel 13 g (12 of 14), white cheddar 11 g (5 of 5).
    'chocolate rice cake': { grams: 15, confidence: 0.8, aliases: ['chocolate rice cakes'] },
    'caramel rice cake': { grams: 13, confidence: 0.8, aliases: ['caramel rice cakes'] },
    'white cheddar rice cake': { grams: 11, confidence: 0.8, aliases: ['white cheddar rice cakes'] },
    'goldfish cracker': { grams: 0.5, confidence: 0.8, aliases: ['goldfish crackers', 'goldfish'] },
    'oreo': { grams: 11.3, confidence: 0.8, aliases: ['oreos', 'oreo cookie', 'oreo cookies'] },
    'eggo waffle': { grams: 35, confidence: 0.8, aliases: ['eggo waffles', 'eggo', 'eggos'] },
    'tater tot': { grams: 10, confidence: 0.75, aliases: ['tater tots', 'tots'] },
    'grape': { grams: 5, confidence: 0.8, sizes: { small: 3, medium: 5, large: 8 }, aliases: ['grapes'] },
    'm&m': { grams: 0.9, confidence: 0.7, aliases: ['m&ms', 'm and m', 'm and ms', 'mnm', 'mnms'] },
    'gummy bear': { grams: 2.3, confidence: 0.7, aliases: ['gummy bears'] },

    // ===== SUPPLEMENTS & POWDERS =====
    'protein powder scoop': { grams: 30, confidence: 0.9, aliases: ['scoop protein powder', 'protein scoop'] },
    'whey protein scoop': { grams: 30, confidence: 0.9, aliases: ['scoop whey protein', 'whey scoop'] },
    'whey protein isolate scoop': { grams: 30, confidence: 0.9, aliases: ['scoop whey isolate', 'isolate scoop'] },
    'collagen scoop': { grams: 11, confidence: 0.85, aliases: ['scoop collagen', 'collagen powder scoop'] },
    'creatine scoop': { grams: 5, confidence: 0.9, aliases: ['scoop creatine'] },
};

// Build lookup map with aliases. `exactOnly` rows go to their own map, which
// only the whole-name lookup reads (exactOnlyKey()).
const ALIAS_MAP = new Map<string, string>();
const EXACT_ONLY_ALIAS_MAP = new Map<string, string>();
for (const [key, value] of Object.entries(COUNT_DEFAULTS)) {
    const map = value.exactOnly ? EXACT_ONLY_ALIAS_MAP : ALIAS_MAP;
    map.set(key.toLowerCase(), key);
    if (value.aliases) {
        for (const alias of value.aliases) {
            map.set(alias.toLowerCase(), key);
        }
    }
}

// Leading words that leave the food the same produce piece (`3 pitted dates`,
// `3 pickled jalapenos`, `a jalapeno pepper`, `organic medjool dates`). `dried`
// is deliberately absent: a dried chile is not a fresh one's weight.
const EXACT_ONLY_LEAD_RE = /^(?:(?:a|an|fresh|raw|whole|pitted|pickled|organic|ripe|green|red|roasted|frozen|steamed)\s+)+/;

// The only units an exact-only row answers: a request for PIECES of the produce.
// `a serving of roasted brussels sprouts` reaches the seed lookup with unit
// `serving` on the FatSecret record "Roasted Brussels Sprouts" (the ambiguous
// rung reads the record name) and billed one 19 g sprout for a 112 g serving
// in the s462 rf-produce replay; a scoop / slice / packet is not a piece either.
const EXACT_ONLY_UNITS = new Set(['', 'each', 'piece', 'pieces', 'pc', 'pcs', 'whole', 'small', 'medium', 'large', 'mini']);

/** The exact-only seed key for a whole name, or undefined. Never a word match inside a longer name. */
function exactOnlyKey(nameLower: string): string | undefined {
    const n = nameLower.replace(/\s+/g, ' ');
    return EXACT_ONLY_ALIAS_MAP.get(n) ?? EXACT_ONLY_ALIAS_MAP.get(n.replace(EXACT_ONLY_LEAD_RE, ''));
}

// ============================================================
// Main Function
// ============================================================

/**
 * Get default grams for a count-based serving.
 * 
 * @param foodName - The food name to look up
 * @param unit - The unit (typically "each", "piece", or count)
 * @param size - Optional size qualifier
 * @returns Default weight info or null if not found
 * 
 * @example
 * getDefaultCountServing("egg", "each") // → { grams: 50, confidence: 0.95, source: 'seed' }
 * getDefaultCountServing("banana", "each", "medium") // → { grams: 118, confidence: 0.95, source: 'seed' }
 * getDefaultCountServing("tortilla", "each", "small") // → { grams: 25, confidence: 0.8, source: 'seed' }
 */
export function getDefaultCountServing(
    foodName: string,
    unit: string,
    size?: 'small' | 'medium' | 'large'
): CountDefault | null {
    // Sub-piece units (chunk, bite, strip) represent CUT portions of a food item.
    // Seed data has whole-item weights (e.g., mango = 336g) which would be wrong
    // for "14 mango chunks" (~12g each). Skip defaults and let LLM estimate.
    const SUB_PIECE_UNITS = new Set(['chunk', 'chunks', 'bite', 'bites', 'strip', 'strips', 'wedge', 'wedges', 'segment', 'segments']);
    if (SUB_PIECE_UNITS.has(unit.toLowerCase().trim())) {
        return null;
    }

    const nameLower = foodName.toLowerCase().trim();
    const unitLower = (unit || '').toLowerCase().trim();

    // Container/multi-piece units: a per-piece seed weight ('cracker' = 4g) must
    // never answer "1 sleeve of crackers". Only an exact "<name> <unit>" seed
    // entry (or the unit-only fallback below) may match for these.
    const CONTAINER_UNITS = new Set([
        'sleeve', 'sleeves', 'box', 'boxes', 'bag', 'bags', 'pack', 'packs',
        'package', 'packages', 'carton', 'cartons', 'tray', 'trays', 'tube', 'tubes',
        'roll', 'rolls', 'tin', 'tins', 'case', 'cases', 'jar', 'jars',
        'bottle', 'bottles', 'can', 'cans', 'pouch', 'pouches', 'tub', 'tubs',
        'container', 'containers',
        // Portion units (Cluster A pt2 Defect 4, Jul 2026): a per-piece seed
        // ('almond' = 1.2g) must never answer "1 handful of almonds" — a
        // handful is many pieces. Same only-exact-"<name> <unit>"-seed
        // contract as container units; the AI estimator handles them instead.
        'handful', 'handfuls', 'bowl', 'bowls', 'plate', 'plates',
        // Small-amount measures (s462 SMIDGE): a FRACTION of a serving, so a whole-item seed the food NAME
        // matches must never answer them: `1 smidge of pepper` billed the bell-pepper seed (164 g) on Black
        // Pepper (418 kcal), `1 smidge of avocado` a whole avocado (201 g); deploy 49 cold. An exact
        // "<name> <unit>" seed still answers (`butter pat` 5 g); everything else goes to the estimator.
        'smidge', 'smidges', 'smidgen', 'smidgens', 'dab', 'dabs', 'pat', 'pats', 'squeeze', 'squeezes',
    ]);
    const isContainerUnit = CONTAINER_UNITS.has(unitLower);

    // Find the canonical key using combined name + unit first (for specific unit overrides like "garlic salt tbsp")
    let canonicalKey = ALIAS_MAP.get(`${nameLower} ${unitLower}`)
        || (isContainerUnit ? undefined
            : (ALIAS_MAP.get(nameLower) ?? (EXACT_ONLY_UNITS.has(unitLower) ? exactOnlyKey(nameLower) : undefined)));

    // If not found directly, try partial matching
    // IMPORTANT: Try LONGER matches first! "organic grape tomatoes" should match
    // "grape tomato" (5g) not "tomato" (123g). Checking last-word first would
    // match "tomatoes" → "tomato" and miss the more specific "grape tomato" entry.
    if (!canonicalKey && !isContainerUnit) {
        const words = nameLower.split(/\s+/);

        // Try last two words first (more specific: "grape tomatoes" → "grape tomato")
        if (words.length >= 2) {
            const lastTwo = words.slice(-2).join(' ');
            canonicalKey = ALIAS_MAP.get(lastTwo);
        }

        // Then try last word only (less specific: "tomatoes" → "tomato")
        if (!canonicalKey) {
            const lastWord = words[words.length - 1];
            canonicalKey = ALIAS_MAP.get(lastWord);

            // ...and its singular. The comment above ("would match 'tomatoes'
            // → 'tomato'") describes what this lookup was believed to do; it
            // does not do it. ALIAS_MAP holds only the plural forms a seed
            // happened to enumerate by hand, so every seed whose plural was
            // not written out is unreachable by last-word match. Measured
            // 2026-08-26: `chicken wings` resolves (an enumerated alias) while
            // `buffalo wings`, `hot wings`, `boneless wings` and bare `wings`
            // all returned null, because the `chicken wing` seed lists `wing`
            // but not `wings`. That null is what left the wings class on the
            // 100 g-per-piece default.
            //
            // singularizeUnit() is the shipped count-noun singularizer
            // (mapping/count-label.ts) — reused rather than restated, because
            // this codebase already carries several forks of that rule.
            //
            // SCOPED to COUNT_NOUN_UNITS, and that scope is load-bearing.
            // Measured 2026-08-26 over the 4,102-line corpus: unscoped, the
            // fallback answered 46 lines that previously returned null — 36
            // correctly (every chicken-wings row across 8 chains, walnuts,
            // pecans, prawns) and 10 by CROSS-FOOD COLLISION, because a bare
            // plural singularizes onto a seed that names a different food:
            // `tgi fridays potato skins` and `fried pork skins` -> `skin` ->
            // the `chicken skin` seed at 15 g, and six candy-mint lines
            // (`tic tac mints`, `junior mints`, `thin mints`...) -> `mint` ->
            // the HERB seed at 30 g. Those are billing errors where there had
            // been an honest null, so the fallback is limited to the count-noun
            // vocabulary this change is about.
            //
            // Cost of the scope, stated rather than hidden: `walnuts`,
            // `pecans`, `prawns`, `candied pecans` and `mcdonalds hotcakes`
            // would all resolve correctly under the unscoped form and do not
            // resolve here. A general singularizer for the whole seed table is
            // a real and separate change — it needs the collision classes above
            // fixed first (the `skin` and `mint` aliases claim bare generic
            // nouns for specific foods), and its own diff.
            //
            // One known miss inside the scope: `turkey wings` -> 34 g, a
            // chicken wing's weight. Structurally indistinguishable from
            // `buffalo wings` (both are `<modifier> wings`) without a lexicon
            // that knows one modifier is a species and the other a flavour.
            if (!canonicalKey && COUNT_NOUN_UNITS.has(lastWord)) {
                const singular = singularizeUnit(lastWord);
                if (singular !== lastWord) canonicalKey = ALIAS_MAP.get(singular);
            }
        }
    }

    // If no match found by food name, check if the unit itself has a default (e.g., 'spray', 'second')
    if (!canonicalKey && unit) {
        canonicalKey = ALIAS_MAP.get(unit.toLowerCase().trim());
    }

    if (!canonicalKey) return null;

    const entry = COUNT_DEFAULTS[canonicalKey];
    if (!entry) return null;

    // Get gram weight based on size
    let grams = entry.grams;
    if (size && entry.sizes?.[size]) {
        grams = entry.sizes[size];
    }

    return {
        grams,
        confidence: entry.confidence,
        source: 'seed',
        key: canonicalKey,
    };
}

/**
 * Check if a food name has default count data available.
 */
export function hasDefaultCountData(foodName: string): boolean {
    const nameLower = foodName.toLowerCase().trim();
    return ALIAS_MAP.has(nameLower);
}

/**
 * Get all available size variants for a food.
 */
export function getDefaultSizes(foodName: string): {
    small?: number;
    medium?: number;
    large?: number;
} | null {
    const nameLower = foodName.toLowerCase().trim();
    const canonicalKey = ALIAS_MAP.get(nameLower);
    if (!canonicalKey) return null;

    const entry = COUNT_DEFAULTS[canonicalKey];
    return entry?.sizes || null;
}

// ============================================================
// Sub-Piece Defaults
// ============================================================

/**
 * Typical weight fraction for sub-piece units relative to whole-food weight.
 * A "chunk" of mango (~336g whole) is roughly 1/16 of the fruit (~20g).
 */
const SUB_PIECE_FRACTIONS: Record<string, number> = {
    'chunk': 0.06,    // ~1/16 of whole (mango chunk ~20g, apple chunk ~11g)
    'chunks': 0.06,
    'bite': 0.04,     // ~1/25 of whole
    'bites': 0.04,
    'wedge': 0.125,   // ~1/8 of whole (lemon wedge ~7g, apple wedge ~23g)
    'wedges': 0.125,
    'slice': 0.05,    // ~1/20 of whole
    'slices': 0.05,
    'strip': 0.03,    // ~1/33 of whole
    'strips': 0.03,
    'segment': 0.08,  // ~1/12 of whole (orange segment ~11g)
    'segments': 0.08,
    'sprig': 0.1,     // ~1/10 of bunch for herbs
    'sprigs': 0.1,
    'leaf': 0.02,     // ~1/50 of bunch for herbs
    'leaves': 0.02,
};

/**
 * Get default grams for a sub-piece unit (chunk, bite, wedge, strip, segment).
 * 
 * Derives per-piece weight as a fraction of the whole-food weight from seed data.
 * Used as a deterministic fallback before expensive & unreliable AI estimation.
 *
 * @example
 * getSubPieceDefault("mango", "chunk")   // → { grams: 20, confidence: 0.7, source: 'derived' }
 * getSubPieceDefault("apple", "wedge")   // → { grams: 23, confidence: 0.7, source: 'derived' }
 * getSubPieceDefault("unknown", "chunk") // → null
 */
export function getSubPieceDefault(
    foodName: string,
    subUnit: string
): CountDefault | null {
    const fraction = SUB_PIECE_FRACTIONS[subUnit.toLowerCase().trim()];
    if (fraction == null) return null;

    // Find the parent food's whole weight using "each" lookup
    // (passes through the existing alias/partial-match logic)
    const wholeFoodDefault = getDefaultCountServing(foodName, 'each');
    if (!wholeFoodDefault) return null;

    // Some aliases resolve to a seed entry that is ALREADY per-sub-piece
    // ('bread' → 'bread slice' = 30g). Applying the fraction again would
    // double-discount (bread slice → 1.5g), so return the seed weight as-is.
    const unitWord = subUnit.toLowerCase().trim().replace(/s$/, '');
    if (wholeFoodDefault.key && wholeFoodDefault.key.includes(unitWord)) {
        return {
            grams: wholeFoodDefault.grams,
            confidence: wholeFoodDefault.confidence,
            source: 'seed',
            key: wholeFoodDefault.key,
        };
    }

    const grams = Math.max(1, Math.round(wholeFoodDefault.grams * fraction));

    return {
        grams,
        confidence: 0.7,  // Lower confidence since it's a proportion estimate
        source: 'derived',
    };
}
