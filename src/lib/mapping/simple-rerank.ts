/**
 * Simple Reranking Module
 * 
 * Replaces AI reranking with a fast, deterministic scoring algorithm.
 * Uses token overlap, source preference, and name similarity.
 */

import { logger } from '../logger';
import { extractModifierConstraints, applyModifierConstraints, type ModifierConstraints, type ConstraintResult } from './modifier-constraints';
import { COVERAGE_SPELLING_FOLD, detectGrainCookingContext, isExplicitCookedGrainVolumeLine } from './filter-candidates';
import { DRY_GRAIN_PANEL_MIN_KCAL_PER_100G } from './estimate-state-guard';
import { assessRankTimePlausibility, isRegularDrinkRecord, namesTypedDrinkBrand, nonAlcoholicDrinkReason, unsaidDietDrinkReason } from './macro-plausibility';
import { CAFE_CUP_SIZE_WORDS, isPreparedDrinkLine } from './drink-cup-size';
import { isDenylistedOffRecord } from './corrupt-denylist';
import { normalizeNameKey } from '../search/dedupe-candidates';
import { applyBrandSpellingRepair, findBrandSpellingRepair, type BrandSpellingRepair } from './brand-spelling-repair';
import { findScoopPowderRepick, SCOOP_POWDER_REPICK } from './scoop-powder-repick';

export interface RerankCandidate {
    id: string;
    name: string;
    brandName?: string;
    foodType?: string;
    score: number;
    source: 'fatsecret' | 'fdc' | 'cache' | 'openfoodfacts' | 'ai_generated';
    nutrition?: {
        kcal: number;
        protein: number;
        carbs: number;
        fat: number;
        per100g: boolean;
    };
    /**
     * True when the query counts pieces ("13 tortilla chips") and this
     * candidate's OFF label serving natively enumerates that same piece
     * ("14 chips (28g)"). Precomputed by the mapper; earns COUNT_LABEL_BOOST
     * when the caller passes preferCountLabeled.
     */
    countLabelMatch?: boolean;
    /**
     * True when this candidate carries genuine gram-quantified serving data
     * (OFF label servingGrams, or FDC servings with grams) AND the request's
     * shape would actually bill by serving (unitless / count / container —
     * not an explicit weight or volume). Precomputed by the mapper; earns
     * SERVING_LABEL_BOOST so a serving-less record can't win a near-tie and
     * silently flatten a can/bar/sleeve request to 100g.
     */
    servingLabelMatch?: boolean;
    /**
     * TIE-ONLY, never scored (s458 TB). True when the request names an explicit
     * volume unit the serving matcher understands (cup / tbsp / tsp / fl oz / l /
     * pint / quart / gallon) and this record OWNS a gram-quantified serving in that
     * unit; false when the request names one and the record does not; undefined for
     * every other request. Read only by the last tiebreaker before the id seat.
     */
    volumeServingMatch?: boolean;
}

export interface AiNutritionEstimate {
    caloriesPer100g: number;
    proteinPer100g: number;
    carbsPer100g: number;
    fatPer100g: number;
    confidence: number;
}

export interface SimpleRerankResult {
    winner: RerankCandidate;
    confidence: number;
    reason: string;
}

/**
 * One candidate the RERANKER actually scored, keyed by foodId.
 *
 * This is NOT `topCandidates[].score` in the mapping-analysis file. That is the
 * raw cross-source RETRIEVAL score, which `simpleRerank()` consumes as
 * `Math.min(score, 1) * WEIGHTS.ORIGINAL_SCORE` — so an entire band of
 * above-1.0 retrieval scores clamps to one identical contribution and the
 * retrieval margin between them is not recoverable from the log (measured
 * 2026-09-10, Lane A S46: the FatSecret band 1.425 / 1.092 / 1.068 / 1.044 all
 * clamp to 0.450). `score` here is the post-rerank total that actually ordered
 * the pool.
 *
 * The pool is `buildRerankPool()`'s source×mode round-robin, NOT a prefix of
 * `filtered`, so no `MAPPING_ANALYSIS_TOP_N` value reproduces it — which is why
 * it is logged as its own array rather than as extra columns on `topCandidates`.
 */
export interface RerankScoredCandidate {
    foodId: string;
    /** The post-rerank total that ordered the pool. It is NOT
     *  `baseScore + nutritionScore`: a constraint penalty and up to four boosts
     *  (count-label, serving-label, decisive-brand, cooked-grain) and the
     *  brand-variant adjustment are folded in and are NOT recorded here, so the
     *  decomposition is not reconstructible from these three numbers. Read
     *  `score` as the ordering key and the other two as its two largest terms. */
    score: number;
    baseScore: number;
    nutritionScore: number;
    /** Whether this candidate hit the plausibility floor. Recorded because the
     *  sort has partitions ABOVE score — see `RerankOutcome.gap`. */
    plausibilityFloorHit: boolean;
    /** LOG-ONLY (s453-PB). True on the one OFF record the pool-band swap moved
     *  out of seat 0 (an OFF row whose per-100g kcal sits outside the band of the
     *  head-noun FatSecret/FDC consensus). Absent everywhere else; no score is
     *  changed by the swap, so read this to tell a swap from a score win. */
    poolBandDemoted?: true;
}

/**
 * What `simpleRerank()` RETURNED, recorded for the mapping-analysis log.
 *
 * READ `winner`, NEVER `winnerId`, to know what won. The distinction is the
 * whole point: `logger.debug('simple_rerank.result', …)` fires ABOVE the
 * MIN_RERANK_CONFIDENCE gate, so it names a top candidate on rows this function
 * then returns as `{ winner: null, reason: 'confidence_below_threshold' }` —
 * the same trap the adjacent `simple_rerank.sole_survivor` line was moved below
 * the gate to avoid. `winner === null && winnerId !== null` is exactly the
 * `under_gate:simple_rerank` class.
 *
 * `scoredCount === 0` with `candidateCount > 0` means the reranker
 * SHORT-CIRCUITED and scored nothing (the single-candidate paths, which judge on
 * the raw retrieval score) — not that it scored and found nothing. On those
 * paths every score field is null, because no rerank score exists to report.
 */
export interface RerankOutcome {
    /** The foodId this function returned as the winner; null on every
     *  null-winner path, gate refusal included. */
    winner: string | null;
    /** `scored[0]` — the reranker's first-ranked candidate, present even when
     *  the gate refused it. Null on the short-circuit paths.
     *
     *  NEVER READ THESE SCORES AT THE ABSTENTION LEGS. Writing a rerank or
     *  retrieval score where `RERANK_DECLINED_CONFIDENCE` is written today is
     *  the laundered-confidence defect, refuted 2026-08-05 and fixed in #256 /
     *  #267 — a decision the reranker REFUSED to make, stored as maximally
     *  confident. These fields exist to be read out of a log file, not by the
     *  pipeline. */
    winnerId: string | null;
    winnerScore: number | null;
    winnerBaseScore: number | null;
    winnerNutritionScore: number | null;
    /** `scored[1]` — positional runner-up. */
    runnerUp: string | null;
    runnerUpScore: number | null;
    /** The runner-up `gap` was actually computed against, after the Fix-50
     *  same-name dedupe. Differs from `runnerUp` when the positional second is
     *  a duplicate of the winner. */
    effectiveRunnerUp: string | null;
    effectiveRunnerUpScore: number | null;
    /** `winnerScore - effectiveRunnerUpScore`; null when nothing was scored,
     *  and 0 when `scored.length === 1` so there is no runner-up at all (the
     *  constraint massacre, not the Fix-50 dedupe — that one can only reassign
     *  `effectiveRunnerUp`, never null it, so `effectiveRunnerUp === null` is an
     *  exact test for the sole-survivor case).
     *
     *  IT CAN BE NEGATIVE. `scored.sort()` partitions on plausibility/denylist,
     *  decisive brand and cooked-grain ABOVE score, so a partition winner can
     *  rank first with a score BELOW its runner-up. A census reading a negative
     *  gap as corrupt data would be wrong; read `plausibilityFloorHit` on the
     *  pool entries before concluding anything from the ordering. */
    gap: number | null;
    confidence: number;
    /** Mirrors what this function RETURNED as `reason`. On a gate refusal that
     *  is the constant `'confidence_below_threshold'`, which is why the next
     *  field exists. */
    reason: string;
    /** The reason the reranker computed BEFORE the confidence gate —
     *  `exact_match`, `clear_winner`, `close_match`, `sole_survivor`,
     *  `branded_exact_match`, `cooked_grain_preference`. On a refusal this is
     *  the only place it survives, and without it the entry records LESS than
     *  the `logger.debug` line it replaces on exactly the refusal rows. */
    rerankReason: string;
    /** Candidates handed to this function. */
    candidateCount: number;
    /** Candidates the reranker scored. 0 on the short-circuit paths. */
    scoredCount: number;
    /** LOG-ONLY (2026-10-01, Lane A S64). The brand-spelling repair applied
     *  before scoring (brand-spelling-repair.ts): the user's token, the pool
     *  brand it was read as, and the record that anchored it. Null when none
     *  fired; absent on the short-circuit paths and on older log entries. */
    brandSpelling?: BrandSpellingRepair | null;
}

// ============================================================
// Scoring Weights
// ============================================================

const WEIGHTS = {
    EXACT_MATCH: 0.30,       // Exact name match bonus (INCREASED - precise matches should win)
    TOKEN_OVERLAP: 0.15,     // Token overlap ratio (slightly increased)
    // SOURCE_FATSECRET removed — FDC and FatSecret compete equally on name match quality
    NO_BRAND: 0.05,          // Prefer generic over branded (reduced)
    SHORT_NAME: 0.02,        // Prefer shorter, simpler names (minimal)
    ORIGINAL_SCORE: 0.45,    // API score (REDUCED - don't blindly trust API ranking)
    SIMPLE_INGREDIENT_BRAND_PENALTY: 0.1,  // Reduced - was 0.3 which over-penalized good branded matches
    EXTRA_TOKEN_PENALTY: 0.35,  // INCREASED - strongly penalize candidates with extra unrelated words
    TOKEN_BLOAT_PENALTY: 0.15,   // Penalty per excess token beyond +1 (max 0.45 total) - INCREASED
    // Phrase matching (Jan 2026)
    EXACT_PHRASE_BOOST: 0.15,  // Boost when candidate contains exact multi-word phrases from query
    // Nutrition scoring (Jan 2026)
    NUTRITION_CALORIE_SCORING: 0.12,  // Primary: calorie matching
    NUTRITION_MACRO_SCORING: 0.10,    // Secondary: macro sanity check (increased from 0.03)
    MISSING_MACRO_PENALTY: 0.15,      // Penalty for candidates with P:0, C:0 when AI expects values
    UNSPECIFIED_LEAN_PENALTY: 0.20,   // Penalty for lean variants when query doesn't specify lean %
    // Category-changing token penalty (Jan 2026)
    CATEGORY_CHANGE_PENALTY: 0.50,    // Heavy penalty when candidate has tokens that change food category
    // Semantic modifier matching (Jan 2026)
    MODIFIER_MATCH_BOOST: 0.20,       // Boost when candidate matches query's form modifiers (crushed, canned, dried, cube)
    WORD_COVERAGE_BONUS: 0.15,        // Bonus for candidates containing ALL query words in order
    // Attribute contradiction penalty (Fix 49, Feb 2026)
    ATTRIBUTE_CONTRADICTION_PENALTY: 0.35,  // Penalty when query says "green" but candidate says "red"
    // Missing cooking state penalty (Batch 4, Mar 2026)
    MISSING_COOKING_STATE_PENALTY: 0.40, // Penalty when query says "fried" but candidate doesn't
    // Count-labeled SKU preference (Cluster A pt2, Jul 2026)
    COUNT_LABEL_BOOST: 0.08,  // Tie-break toward SKUs whose label declares a per-piece count when the user is counting pieces. Deliberately small: must not beat EXACT_MATCH or token penalties.
    // Serving-shape preference (PR D pt2, Jul 2026)
    SERVING_LABEL_BOOST: 0.05,  // Tie-break toward records with real serving data when the request bills by serving. Smaller than COUNT_LABEL_BOOST: it must only break near-ties (equal-name energy-drink records with vs without a 250ml label), never override identity signals.
    // Decisive same-brand preference (brand-hijack fix, Jul 2026)
    DECISIVE_BRAND_BOOST: 0.35,  // Only fires behind hasDecisiveBrandContext + non-brand token coverage; a cross-brand candidate must not win on flavor-token coverage alone when the user named a brand unambiguously.
    // Cooked-grain preference for volume-unit lines (cooked-vs-dry fix, Jul 2026)
    GRAIN_COOKED_VOLUME_BOOST: 0.35,  // Fires only under softCooked grain context; paired with a partition tiebreak because a dry exact-match (a plain dry rice record, ~350 kcal/100g) otherwise outscores any cooked record on name quality.
    // Brand macro-consensus outlier demotion (fs displacement hardening, Jul 2026)
    CONSENSUS_OUTLIER_PENALTY: 0.25,  // Fires only with a detected target brand and >=3 nutrition-bearing same-product siblings whose majority agrees; demotes the record whose panel deviates hard from the sibling median (a protein bar whose protein share is far off its siblings — passes every absolute floor, only sibling agreement catches it). Sized to beat the max ORIGINAL_SCORE spread between a saturating outlier and unsaturated siblings (0.18) plus the fs branded prior (0.03), while staying below the 0.35 partitions.
};

// MINIMUM CONFIDENCE THRESHOLD (Jan 2026)
// Reject low-confidence winners to trigger fallback recovery.
// This prevents "burger relish" → "Black Bean Burger" at 0.68 confidence.
// NOTE: Lowered from 0.80 → 0.74 → 0.70 to allow close semantic matches like:
//   - "sugar free" ↔ "no sugar added" (cherry pie filling)
//   - "plum tomatoes" ↔ "whole peeled plum tomatoes" (0.741 conf)
//   - "green peppers cut in strips" ↔ "bell green raw peppers" (0.72 conf)
// Module scope since s453-PB: the pool-band swap after the sort reads it too.
const MIN_RERANK_CONFIDENCE = 0.70;


// Nutrition scoring thresholds
const NUTRITION_CALORIE_VARIANCE_THRESHOLD = 0.30;  // 30% difference triggers penalty
const NUTRITION_CONFIDENCE_GATE = 0.70;             // Only apply if AI confidence >= 0.7

// Brand macro-consensus thresholds (fs displacement hardening, Jul 2026)
const CONSENSUS_AGREE_TOLERANCE = 0.15;         // Siblings within ±15% of the median count as agreeing
const CONSENSUS_PROTEIN_OUTLIER_DEV = 0.20;     // >20% protein deviation from an agreed median = outlier
const CONSENSUS_KCAL_OUTLIER_DEV = 0.30;        // >30% kcal deviation from an agreed median = outlier
const CONSENSUS_MIN_PROTEIN_MEDIAN = 8;         // Only judge protein consensus on protein-relevant foods (g/100g)
const CONSENSUS_MIN_KCAL_MEDIAN = 50;           // Skip kcal consensus on near-zero-calorie foods where ratios are noise

// Modifiers/descriptors we should ignore in matching
// ⚠️ ONLY truly neutral words belong here. Form-changing tokens (powder, paste, seed, etc.)
// MUST remain visible to scoring so they get penalized via CATEGORY_CHANGING_TOKENS when the
// query doesn't ask for that form. See Fix 49 (Feb 2026).
const IGNORE_TOKENS = new Set([
    'raw', 'fresh', 'organic', 'natural', 'whole',
    'all', 'purpose', 'pure', 'real', 'original',
    'liquid',  // "liquid" rarely changes food identity (liquid vs solid creamer ≈ same)
]);

// Benign descriptor tokens - these add context but don't change food category
// These should receive REDUCED extra token penalty (not eliminated, but less harsh)
// e.g., "baby spinach", "organic spinach" are still spinach variants
//
// NOTE: Cooking-method tokens (fried, creamed, roasted, etc.) are intentionally
// NOT listed here. When the query is plain "tofu" and the candidate is "Fried Tofu",
// "fried" fundamentally changes the food — it must carry a full extra-token penalty.
// Only truly neutral descriptors (size, color, quality) belong here.
const BENIGN_DESCRIPTOR_TOKENS = new Set([
    // Size/age descriptors
    'baby', 'mini', 'small', 'medium', 'large', 'jumbo', 'giant', 'young', 'mature',
    // Freshness/source state (physical state, not cooking method)
    'raw', 'fresh', 'frozen', 'canned', 'dried', 'dehydrated',
    // Quality/type descriptors
    'organic', 'natural', 'wild', 'farmed', 'domestic', 'imported',
    // Color descriptors (for produce varieties)
    'red', 'green', 'yellow', 'orange', 'white', 'purple', 'black', 'golden',
    // Preparation descriptors (physical cut only — not cooking method)
    'chopped', 'diced', 'sliced', 'minced', 'crushed', 'ground', 'whole', 'halved',
    'shredded', 'grated', 'cubed', 'julienne', 'peeled', 'skinless', 'boneless',
    // Cut-shape descriptors (describe how food is cut, not what it is)
    // e.g. "3 strips green peppers" should still match "Green Bell Pepper"
    'strip', 'strips', 'sprig', 'sprigs', 'floret', 'florets',
    'wedge', 'wedges', 'chunk', 'chunks', 'clove', 'cloves',
    // Common variety descriptors
    'sweet', 'sour', 'bitter', 'spicy', 'hot', 'mild',
    // Plant parts
    'leaf', 'leaves', 'stalk', 'stalks', 'stem', 'stems', 'root', 'roots',
]);

// Tokens representing the DEFAULT (uncooked) state — get ZERO extra-token penalty when the
// query doesn't specify cooking state. Rationale: when a recipe says "chicken breast" or
// "grape tomatoes" with no qualifier, raw is the implicit default. FDC entries often append
// "raw" to their names (e.g. "grape raw tomatoes", "Chicken Breast, Raw"). Penalizing this
// would unfairly bias away from nutritionally accurate USDA data.
// Cooked states (baked, roasted, etc.) still get the normal 25% benign penalty — they
// represent a genuinely different food state from the unspecified raw default.
const RAW_STATE_TOKENS = new Set(['raw', 'uncooked']);

function querySpeaksCookingState(query: string): boolean {
    const ALL_COOKING_STATES = new Set([
        'raw', 'uncooked', 'fresh',
        'cooked', 'baked', 'boiled', 'steamed', 'roasted', 'grilled', 'fried',
        'braised', 'poached', 'smoked', 'cured', 'salted', 'pickled',
    ]);
    return tokenize(query).some(t => ALL_COOKING_STATES.has(t));
}

/**
 * Strip raw-state tokens from a candidate name for scoring purposes.
 * When the query doesn't specify cooking state, "grape raw tomatoes" → "grape tomatoes"
 * so it can achieve exact-match parity with a same-named FatSecret record.
 * This is purely for scoring — the original food name is still stored/displayed.
 */
function normalizeCandidateNameForScoring(candidateName: string, query: string): string {
    if (querySpeaksCookingState(query)) return candidateName;  // Query specifies state — don't strip
    const tokens = tokenize(candidateName);
    const filtered = tokens.filter(t => !RAW_STATE_TOKENS.has(t));
    return filtered.join(' ');
}

// ============================================================
// Prep Modifier Stripping (Feb 2026)
// ============================================================
// Strips non-nutritional prep modifiers from the rerank query so scoring
// operates on food identity only. "green peppers cut in strips" → "green peppers"
//
// IMPORTANT: Identity-changing modifiers (dried, ground, roasted, etc.) are
// NEVER stripped — they change what the food IS, not how it's prepared.

/** Prep words that describe physical cutting/shape — safe to strip */
// NOT 'mashed' (C70 S239, cloud-36 C8): "mashed potatoes" is a dish, not raw potatoes (#509's normalization twin).
const PREP_CUTTING_WORDS = new Set([
    'cut', 'diced', 'chopped', 'minced', 'sliced', 'julienned', 'cubed',
    'halved', 'quartered', 'shredded', 'grated', 'torn',
    'strips', 'chunks', 'pieces', 'rings', 'wedges',
]);

/** Prep actions that don't change nutritional identity */
const PREP_ACTION_WORDS = new Set([
    'peeled', 'seeded', 'cored', 'deveined', 'trimmed', 'pitted',
    'husked', 'shelled', 'stemmed', 'deseeded', 'washed', 'rinsed',
    'drained', 'squeezed', 'pressed',
]);

/** Size qualifiers used as prep instructions, not food size */
const PREP_SIZE_QUALIFIERS = new Set([
    'finely', 'roughly', 'coarsely', 'thinly', 'thickly',
]);

/** All prep words combined for fast lookup */
const ALL_PREP_WORDS = new Set([
    ...PREP_CUTTING_WORDS,
    ...PREP_ACTION_WORDS,
    ...PREP_SIZE_QUALIFIERS,
]);

/**
 * Strip non-nutritional prep modifiers from a rerank query.
 * This ensures scoring operates on food identity only.
 *
 * Safe to strip: "cut in strips", "finely diced", "peeled and deveined"
 * NOT stripped:  "dried", "ground", "roasted", "frozen", "canned" (identity-changing)
 *
 * @example
 *   stripPrepModifiers("green peppers cut in strips") → "green peppers"
 *   stripPrepModifiers("finely diced onion")          → "onion"
 *   stripPrepModifiers("ground cinnamon")             → "ground cinnamon"  // preserved
 *   stripPrepModifiers("dried cranberries")           → "dried cranberries" // preserved
 */
export function stripPrepModifiers(query: string): string {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);

    // Filter out prep words and connectors ("in", "and", "or") that only appear
    // between prep phrases (we only strip connectors if they're adjacent to prep words)
    const CONNECTORS = new Set(['in', 'and', 'or', 'into']);
    const filtered: string[] = [];

    for (let i = 0; i < words.length; i++) {
        const word = words[i];

        if (ALL_PREP_WORDS.has(word)) {
            continue; // Strip prep word
        }

        // Strip connectors only if surrounded by prep context
        // e.g., "cut in strips" → strip "in" because "cut" and "strips" are both prep
        if (CONNECTORS.has(word)) {
            const prevIsPrep = i > 0 && ALL_PREP_WORDS.has(words[i - 1]);
            const nextIsPrep = i < words.length - 1 && ALL_PREP_WORDS.has(words[i + 1]);
            if (prevIsPrep || nextIsPrep) {
                continue; // Strip connector in prep context
            }
        }

        filtered.push(word);
    }

    // Safety: never return empty — fall back to original query
    if (filtered.length === 0) {
        return query.toLowerCase().trim();
    }

    return filtered.join(' ');
}

/**
 * Detect if the query is for fresh produce or unprocessed meat.
 * Used as a tiebreaker to prefer FDC (USDA) data for these categories
 * since FDC has authoritative nutritional data for raw produce and meats.
 */
function isProduceOrMeat(query: string): boolean {
    const q = query.toLowerCase();
    // Common produce keywords
    const PRODUCE = [
        'tomato', 'tomatoes', 'pepper', 'peppers', 'onion', 'onions', 'garlic',
        'spinach', 'kale', 'lettuce', 'arugula', 'cucumber', 'zucchini', 'squash',
        'broccoli', 'cauliflower', 'carrot', 'carrots', 'celery', 'asparagus',
        'mushroom', 'mushrooms', 'eggplant', 'artichoke', 'beet', 'beets',
        'potato', 'potatoes', 'sweet potato', 'yam', 'corn', 'pea', 'peas',
        'bean', 'beans', 'lentil', 'lentils', 'chickpea', 'chickpeas',
        'apple', 'apples', 'banana', 'bananas', 'orange', 'lemon', 'lime',
        'grape', 'grapes', 'berry', 'berries', 'strawberry', 'blueberry',
        'raspberry', 'cherry', 'cherries', 'mango', 'pineapple', 'peach',
        'pear', 'plum', 'watermelon', 'melon', 'avocado',
    ];
    // Unprocessed meat/seafood keywords
    const MEAT = [
        'chicken', 'turkey', 'beef', 'pork', 'lamb', 'veal', 'bison', 'venison',
        'salmon', 'tuna', 'cod', 'tilapia', 'shrimp', 'scallop', 'lobster',
        'crab', 'clam', 'oyster', 'halibut', 'trout', 'sardine', 'anchovy',
        'duck', 'goose', 'rabbit',
    ];
    return [...PRODUCE, ...MEAT].some(term => q.includes(term));
}

// Synonyms for matching (bidirectional)
const SYNONYMS: Record<string, string[]> = {
    'zest': ['peel', 'rind'],
    'peel': ['zest', 'rind'],
    'rind': ['zest', 'peel'],
    // Spelling variants (include singular forms since tokenizer stems words)
    'scallop': ['skallop'],   // Singular/stemmed form
    'skallop': ['scallop'],
    'scallops': ['skallops'],  // Plural form (for raw text matching)
    'skallops': ['scallops'],
};
Object.setPrototypeOf(SYNONYMS, null); // s483 PROTO-KEY: a user word never reads an inherited key

// Brands known to produce nutrition bars/snacks that shouldn't match produce
const BAR_BRANDS = new Set([
    'luna', 'clif', 'kind', 'rxbar', 'larabar', 'quest', 'perfect bar',
    'power crunch', 'think!', 'one', 'built', 'barebells', 'pure protein',
]);

// ============================================================
// Category-Changing Tokens (Jan 2026)
// ============================================================
// Tokens that completely transform the food category when present.
// If the query is for a simple ingredient like "spinach" but the 
// candidate has "noodles", it's a completely different food category.
// These should NOT just get an "extra token" penalty - they should
// get a HEAVY penalty because they change the entire nature of the food.

const CATEGORY_CHANGING_TOKENS = new Set([
    // Pasta/noodle products (turn produce → carb-heavy pasta)
    'noodle', 'noodles', 'pasta', 'spaghetti', 'linguine', 'fettuccine',
    'macaroni', 'lasagna', 'ravioli', 'tortellini', 'gnocchi', 'penne',
    'fusilli', 'rigatoni', 'rotini', 'vermicelli',
    // Baked goods (turn ingredients → high-calorie desserts)
    'cake', 'pie', 'tart', 'cookie', 'cookies', 'muffin', 'bread',
    'cupcake', 'cheesecake', 'brownie', 'pastry', 'croissant', 'donut',
    'waffle', 'pancake', 'biscuit', 'scone',
    // Prepared dishes (turn raw → complex dishes)
    'soup', 'stew', 'casserole', 'salad', 'sandwich', 'burger', 'wrap',
    'pizza', 'quesadilla', 'enchilada', 'burrito', 'taco',
    'bowl', 'entree', 'platter',  // Fix 49: prepared-meal containers
    // Sauces / condiments (turn raw produce → processed product)
    'marinara', 'bisque', 'gravy', 'relish',
    // Beverages/processed (turn solid → liquid/processed)
    'smoothie', 'shake', 'juice', 'drink', 'beverage', 'soda', 'lemonade',
    'julep', 'cocktail', 'spritzer',
    // Snacks/confections
    'candy', 'candies', 'chocolate', 'bar', 'chip', 'chips', 'fries',
    'fritter', 'nugget', 'nuggets', 'stick', 'sticks',
    'patty', 'patties', 'mints',
    'caramel', 'candied', 'glazed', 'coated', 'frosted',  // Fix 49: confection modifiers
    // Spreads/condiments
    'dip', 'spread', 'hummus', 'guacamole', 'sauce', 'dressing',
    'jam', 'jelly', 'preserves', 'butter',
    // Pickled/preserved products (turn fresh herb → preserved product)
    'pickle', 'pickles', 'pickled',
    // Processed meat products
    'sausage', 'sausages', 'hot dog', 'bratwurst', 'chorizo', 'salami',
    // Part-of-whole (when query is for whole fruit/veg)
    // e.g. "lemons" → "lemon peel" or "lemon zest" is wrong unless query asks for it
    'peel', 'rind',
    // Dairy products (when not queried)
    'ice cream', 'yogurt', 'pudding', 'custard', 'mousse',
    // Grain/legume cross-contamination (turn simple grain → multi-ingredient product)
    // e.g., "quinoa" ≠ "Lentil Quinoa Rice Mix"
    'lentil', 'lentils', 'rice',
    // ============================================================
    // Form-change tokens (Fix 49, Feb 2026)
    // ============================================================
    // These change the PHYSICAL FORM of a food, producing a fundamentally
    // different product with different caloric density / nutritional profile.
    //   "tomato" (18 kcal/100g)  ≠ "Tomato powder" (302 kcal/100g)
    //   "fennel" (31 kcal/100g)  ≠ "Fennel Seed"   (345 kcal/100g)
    // Only penalized when NOT present in the query — "garlic powder" query
    // still matches "Garlic Powder" fine since "powder" is in the query.
    'powder', 'powdered',
    'flake', 'flakes',
    'paste',
    'puree',
    'concentrate',
    'extract',
    'seed', 'seeds',
    'oil',           // "olive" ≠ "olive oil"
    'flour',         // "almond" ≠ "almond flour"
    'granulated',    // "garlic" ≠ "granulated garlic"
    'dry',           // "milk" ≠ "dry milk" (42 vs 355 kcal/100g)
]);

/**
 * Check if candidate has category-changing tokens that are NOT in the query.
 * This catches "spinach" → "Spinach Noodles" type mismatches.
 * 
 * Synonym-aware: if the query uses "zest" and the candidate has "peel",
 * the penalty is suppressed because they are declared synonyms.
 * 
 * Returns the penalty amount (0 to CATEGORY_CHANGE_PENALTY)
 */
export function getCategoryChangePenalty(query: string, candidateName: string): number {
    const queryLower = query.toLowerCase();
    const candLower = candidateName.toLowerCase();

    // Build an expanded set of query tokens including declared synonyms
    // so that "lemon zest" query doesn't penalize "Lemon Peel" candidate
    const queryWords = queryLower
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 2);
    const expandedQueryTokens = new Set(queryWords);
    for (const word of queryWords) {
        const synList = SYNONYMS[word];
        if (synList) {
            for (const syn of synList) expandedQueryTokens.add(syn);
        }
    }

    // Tokenize candidate name
    const candidateWords = candLower
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 2);

    // Count the candidate's category-changing tokens, split by whether the query
    // (or a declared synonym) spells them.
    //
    // A25 (Aug 2026): this used to return the FLAT penalty on the FIRST unmatched
    // in-set token, which INVERTS on a query that names its own category. Measured
    // on `kirkland protein bar chocolate chip`: every real Kirkland protein bar is
    // named for a cookie-dough flavour and paid 0.50 for `cookie` — its own
    // flavour — while a chewy granola bar record paid NOTHING, because
    // `granola` is not in the set and its other in-set tokens (chocolate/chip/bar)
    // were all exempt for being in the query. The guard charged the five correct
    // products 0.50 each and let through the one product that had genuinely changed
    // category, by a margin of 0.008.
    //
    // So the charge is the UNMATCHED SHARE of the candidate's in-set tokens.
    //
    // INVARIANT — when the candidate shares NO in-set token with the query
    // (matchedInSet === 0) the ratio is 1 and this returns the full flat penalty,
    // byte-identical to the old behaviour. That is the ENTIRE population the penalty
    // was designed for ("spinach" -> Spinach Noodles, "tomato" -> Tomato powder,
    // "quinoa" -> Lentil Quinoa Rice Mix, "lemons" -> Lemon Peel). The charge softens
    // ONLY where the candidate also carries in-set tokens the query DID ask for —
    // exactly the case a flat first-hit charge cannot tell apart from a real category
    // change. Pinned in both directions by simple-rerank.test.ts.
    //
    // Sizing (frozen-pool, noise floor 0 both trees, 2026-08-28): the charge moves on
    // 15/75 cold grocery rows and 40/179 event-log rows, 117 candidates in all, ALL
    // downward, and decides exactly ONE winner across 328 rows — the case above. Owner:
    // sync-docs/reports/2026-08-28_a25-design-the-charge-becomes-the-unmatched-share.md
    // (mobile repo).
    const seenInSet = new Set<string>();
    let unmatchedInSet = 0;
    let matchedInSet = 0;
    for (const word of candidateWords) {
        if (!CATEGORY_CHANGING_TOKENS.has(word)) continue;
        if (seenInSet.has(word)) continue;   // distinct tokens: "chip ... chips" must not double-count
        seenInSet.add(word);
        if (expandedQueryTokens.has(word)) matchedInSet++;
        else unmatchedInSet++;
    }

    if (unmatchedInSet === 0) return 0; // No parasitic category-changing tokens

    return WEIGHTS.CATEGORY_CHANGE_PENALTY * (unmatchedInSet / (unmatchedInSet + matchedInSet));
}

// ============================================================
// Attribute Contradiction Penalty (Fix 49, Feb 2026)
// ============================================================
// When the query specifies a distinguishing attribute (e.g., a color like "green")
// and the candidate specifies a DIFFERENT value for the same attribute (e.g., "red"),
// apply a heavy penalty. This is stronger than a simple extra-token penalty because
// it represents a direct contradiction, not just unrelated information.
//
// Example: "green peppers" → "ROASTED RED BELL PEPPER STRIPS (MEZZETTA)"
//   Query has color "green", candidate has color "red" → contradiction penalty.
//
// This is general and scalable: covers all color-distinguished produce varieties
// (red/green/yellow peppers, red/green/yellow onions, etc.) without per-food rules.

const FOOD_COLORS = new Set([
    'red', 'green', 'yellow', 'orange', 'white', 'purple',
    'black', 'golden', 'brown', 'pink', 'blue',
]);

function getAttributeContradictionPenalty(query: string, candidateName: string): number {
    const queryTokens = tokenize(query);
    const candTokens = tokenize(candidateName);

    const queryColors = queryTokens.filter(t => FOOD_COLORS.has(t));
    const candColors = candTokens.filter(t => FOOD_COLORS.has(t));

    // Only fire when query specifies exactly one color and candidate specifies
    // a different one (with the query's color absent from the candidate).
    // This avoids false positives for multi-color queries like "red and green peppers".
    if (queryColors.length === 1 && candColors.length >= 1) {
        const queryColor = queryColors[0];
        const candHasQueryColor = candTokens.some(t => t === queryColor);
        const candHasDifferentColor = candColors.some(c => c !== queryColor);

        if (!candHasQueryColor && candHasDifferentColor) {
            logger.debug('getAttributeContradictionPenalty.color_mismatch', {
                query,
                candidate: candidateName,
                queryColor,
                candColors,
            });
            return WEIGHTS.ATTRIBUTE_CONTRADICTION_PENALTY;
        }
    }

    // Default-ripeness penalty: when query mentions "tomato" without specifying "green",
    // penalize candidates with "green" since green tomatoes are unripe/specialty.
    // Most recipe references to "tomatoes", "petite tomatoes", "cherry tomatoes" etc.
    // mean red/ripe varieties. Use a softer penalty (50%) to prefer red without hard-blocking.
    if (queryColors.length === 0) {
        const queryLower = query.toLowerCase();
        const candLower = candidateName.toLowerCase();
        const ASSUMED_RED_FOODS = ['tomato', 'tomatoes'];
        const isAssumedRed = ASSUMED_RED_FOODS.some(f => queryLower.includes(f));
        if (isAssumedRed && /\bgreen\b/.test(candLower)) {
            logger.debug('getAttributeContradictionPenalty.default_ripeness', {
                query,
                candidate: candidateName,
                reason: 'green_tomato_without_explicit_green_query',
            });
            return WEIGHTS.ATTRIBUTE_CONTRADICTION_PENALTY * 0.5;
        }
    }

    return 0;
}

// ============================================================
// Missing Cooking State Penalty (Batch 4, Mar 2026)
// ============================================================
// When the query explicitly asks for a cooking state (like "fried", "roasted", "baked")
// and the candidate does not contain that state, apply a harsh penalty. This prevents
// "fried shallots" from matching raw "Shallots" and losing all its oil density.

const COOKING_STATES = new Set([
    'fried', 'roasted', 'baked', 'steamed', 'boiled', 'grilled', 'smoked',
    'poached', 'braised', 'toasted', 'caramelized', 'sautéed', 'sauteed'
]);

function getMissingCookingStatePenalty(query: string, candidateName: string): number {
    const queryTokens = tokenize(query);
    const candTokens = tokenize(candidateName);

    // Find all explicitly requested cooking states in the query
    const requestedStates = queryTokens.filter(t => COOKING_STATES.has(t));
    
    // If no specific cooking states were requested, no penalty
    if (requestedStates.length === 0) return 0;

    // Check if the candidate is missing ANY of the requested states
    const missingState = requestedStates.some(state => !candTokens.includes(state));

    if (missingState) {
        logger.debug('getMissingCookingStatePenalty.fired', {
            query,
            candidate: candidateName,
            requestedStates,
            candTokens
        });
        return WEIGHTS.MISSING_COOKING_STATE_PENALTY;
    }

    return 0;
}

// ============================================================
// Canned Bean Contradiction Penalty (Batch 4)
// ============================================================
// When the query requests "canned beans", penalize candidates with dry bean nutrition.
// Canned beans are typically < 150 kcal/100g due to water weight.
// Dry beans are typically > 300 kcal/100g.
// This allows the AI to correctly choose branded canned beans (e.g. Bush's Best)
// over raw FDC equivalents lacking the "canned" specification.
function getCannedBeanContradictionPenalty(query: string, candidate: RerankCandidate): number {
    const queryLower = query.toLowerCase();
    
    // Only apply if user requested legumes (using word boundaries to prevent 'pea' matching 'peanut')
    const isLegumeRequest = /\b(bean|beans|chickpea|chickpeas|lentil|lentils|pea|peas)\b/.test(queryLower);
    if (!isLegumeRequest) return 0;

    // Do NOT penalize if the user explicitly requested dry/dried/raw forms 
    // or if they specified "green beans" / "string beans" / "vanilla beans" / "coffee beans"
    if (queryLower.includes('dry') || queryLower.includes('dried') || queryLower.includes('raw')) return 0;
    if (/(vanilla|coffee|jelly|cocoa|castor)\s+bean/.test(queryLower)) return 0;
    
    // DEBUG: Let's see what the nutrition actually is!
    logger.debug('getCannedBeanContradictionPenalty.checking', { candidate: candidate.name, nutrition: candidate.nutrition });

    // If the candidate has > 200 kcal/100g, it is a dry legume.
    if (candidate.nutrition && candidate.nutrition.per100g && candidate.nutrition.kcal != null) {
        if (candidate.nutrition.kcal > 200) {
            logger.debug('getCannedBeanContradictionPenalty.fired', {
                query,
                candidate: candidate.name,
                kcal: candidate.nutrition.kcal,
                reason: 'dry_bean_selected_for_canned_request',
            });
            // Massive penalty to forcefully override the FDC API bonus
            return 0.6;
        }
    }
    
    return 0;
}

// ============================================================
// Processed Meat Penalty (Batch 5, Mar 2026)
// ============================================================
// When the query is for plain/unprocessed meat or poultry (chicken breast, turkey,
// ground beef, etc.), penalize candidates that have >2g carbs/100g. Plain raw meat
// has near-zero carbs. Carbs indicate the product is breaded, seasoned, marinated,
// or is processed deli meat (with fillers). This prevents:
//   "chicken breast" → "CHICKEN BREAST (GIANT EAGLE)" (7.2g carbs, pre-seasoned)
//   "lean ground turkey" → "LEAN TURKEY (HERITAGE FARM)" (16.2g carbs, seasoned)
//   "chicken halves" → "CHICKEN (BUDDIG)" (16.1g carbs, deli lunch meat)

const PLAIN_MEAT_QUERIES = [
    'chicken', 'chicken breast', 'chicken thigh', 'chicken leg', 'chicken wing',
    'chicken half', 'chicken halves', 'chicken quarter',
    'turkey', 'turkey breast', 'ground turkey', 'lean turkey', 'lean ground turkey',
    'beef', 'ground beef', 'steak', 'sirloin', 'ribeye', 'filet',
    'pork', 'pork chop', 'pork loin', 'pork tenderloin', 'ground pork',
    'lamb', 'lamb chop', 'ground lamb', 'veal',
    'duck', 'duck breast', 'goose',
];

// Skip penalty if query contains these words (user wants processed/seasoned form)
const PROCESSED_MEAT_SKIP_TERMS = [
    'breaded', 'fried', 'seasoned', 'marinated', 'glazed', 'teriyaki',
    'bbq', 'barbecue', 'buffalo', 'deli', 'lunch meat', 'lunchmeat',
    'nugget', 'nuggets', 'tender', 'tenders', 'strip', 'strips',
    'patty', 'patties', 'sausage', 'hot dog', 'jerky',
];

/**
 * A soup or a stew is a DISH, not plain meat, whatever meat it names (s479 CALDO-CUP). PLAIN_MEAT_QUERIES is a SUBSTRING
 * test, so `chicken soup` read as plain chicken: every real chicken soup (3 to 8 g carbs per 100 g, its noodles and
 * vegetables) was charged 0.25 or 0.40, and a record whose panel is not a soup's was not. With OFF Lew's & Son "Chicken
 * Soup" (97 kcal, 15.9 g protein, 2 g carbs) in the pool it won 1.116 to 0.916 and a cup billed 232 kcal; two thin
 * stew records won the same way. So the check is waived when all four hold:
 *   - the QUERY is the dish: no cut of meat and no `dumplings` follows the word. `beef stew meat`, `stew beef`, `beef soup bones`
 *     stay meat; `chicken soup dumplings` are dumplings (17 g carbs), and a "Chicken Dumpling Soup" would pass them.
 *   - the CANDIDATE is named one too. Without this arm a brand-narrowed pool (a beef-stew brand's line: a cutlet and a jerky)
 *     cleared the confidence floor and billed the jerky.
 *   - its panel is a served soup's, at most SOUP_MAX_CARBS_PER_100G and SOUP_MAX_KCAL_PER_100G: a dry mix or a noodle pack (46 to
 *     75 g carbs) is still charged, and so is a protein or bone-broth powder (5 to 15 g carbs, 320 to 440 kcal).
 *   - it is not `cream of ...`: there the charge keeps a condensed can behind the served soup (a cup would double).
 * Closed at soup and stew. The whole-query rule for every dish (`orange chicken`, `chicken caesar salad`) was built and HELD
 * (2026-10-25, 86743c1c): it moved chain dishes to other brands. `chili` is out (a flavour and two brand names); `broth`,
 * `stock` and `bouillon` are out (near zero carbs when served, so the check is right about them).
 */
const SOUP_DISH_QUERY = /\b(?:soups?|stews?)\b(?!\s+(?:dumplings?|meats?|bones?|beef|pork|lamb|veal|chicken|turkey|cubes?|chunks?)\b)/i;
const SOUP_DISH_NAME = /\b(?:soups?|stews?)\b(?!\s+dumplings?\b)/i;
const SOUP_MAX_CARBS_PER_100G = 15;
const SOUP_MAX_KCAL_PER_100G = 250;

function isServedSoup(query: string, name: string, panel: { kcal: number; carbs: number }): boolean {
    return SOUP_DISH_QUERY.test(query) && !/\bcream of\b/i.test(query) && SOUP_DISH_NAME.test(name)
        && panel.carbs <= SOUP_MAX_CARBS_PER_100G && panel.kcal <= SOUP_MAX_KCAL_PER_100G;
}

function getProcessedMeatPenalty(query: string, candidate: RerankCandidate): number {
    const queryLower = query.toLowerCase();

    // Only apply to plain meat queries
    const isPlainMeatQuery = PLAIN_MEAT_QUERIES.some(term => queryLower.includes(term));
    if (!isPlainMeatQuery) return 0;

    // Skip if user explicitly wants processed form
    if (PROCESSED_MEAT_SKIP_TERMS.some(term => queryLower.includes(term))) return 0;

    // Check candidate nutrition for unexpected carbs
    if (!candidate.nutrition?.per100g || candidate.nutrition.carbs == null) return 0;

    // Plain meat has 0-1g carbs/100g. Anything >2g is processed/seasoned.
    const carbsPer100g = candidate.nutrition.carbs;
    if (isServedSoup(query, candidate.name, candidate.nutrition)) return 0;
    if (carbsPer100g > 2) {
        logger.debug('getProcessedMeatPenalty.fired', {
            query,
            candidate: candidate.name,
            carbs: carbsPer100g,
            reason: 'unexpected_carbs_in_meat',
        });
        // Scale penalty by how many carbs: 2-5g = moderate, >5g = heavy
        return carbsPer100g > 5 ? 0.40 : 0.25;
    }

    return 0;
}

// ============================================================
// Core Scoring Logic
// ============================================================

// Simple English plural stemmer (banana/bananas, onion/onions)
function stem(word: string): string {
    if (word.endsWith('ies') && word.length > 4) {
        return word.slice(0, -3) + 'y';  // berries → berry
    }
    if (word.endsWith('es') && word.length > 3) {
        if (word.endsWith('ches') || word.endsWith('shes') || word.endsWith('sses') || word.endsWith('xes')) {
            return word.slice(0, -2);  // peaches → peach
        }
        if (word.endsWith('oes')) {
            return word.slice(0, -2);  // potatoes → potato
        }
    }
    if (word.endsWith('s') && word.length > 3 && !word.endsWith('ss')) {
        return word.slice(0, -1);  // onions → onion, bananas → banana
    }
    return word;
}

function tokenize(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(t => t.length > 1 && !IGNORE_TOKENS.has(t))
        .map(t => stem(t));  // Apply stemming to all tokens
}

/** Check if two tokens match (including synonyms) */
function tokensMatch(queryToken: string, candidateToken: string): boolean {
    if (queryToken === candidateToken) return true;
    // s456 BB: the admission layer's spelling folds, both directions, so a requested `barbecue` is not charged VARIANT_QUALIFIER_PENALTY on `BBQ` (ASC rows 28/29). Every tokensMatch() caller inherits it; getWordCoverageBonus() folds separately, through coverageSpellingMatch() (s457 R2).
    if ((COVERAGE_SPELLING_FOLD[queryToken] ?? queryToken) === (COVERAGE_SPELLING_FOLD[candidateToken] ?? candidateToken)) return true;
    const synonyms = SYNONYMS[queryToken];
    return synonyms ? synonyms.includes(candidateToken) : false;
}

function computeTokenOverlap(query: string, candidateName: string): number {
    const queryTokens = new Set(tokenize(query));
    const candidateTokens = tokenize(candidateName);

    if (queryTokens.size === 0 || candidateTokens.length === 0) {
        return 0;
    }

    // Count matches including synonyms
    const matches = candidateTokens.filter(ct =>
        [...queryTokens].some(qt => tokensMatch(qt, ct))
    ).length;
    // Jaccard-like: matches / union size
    const union = new Set([...queryTokens, ...candidateTokens]).size;
    return matches / union;
}

function isExactMatch(query: string, candidateName: string): boolean {
    const queryTokens = tokenize(query);
    const candTokens = tokenize(candidateName);

    // Exact match = candidate contains all query tokens (or synonyms) with no significant extras
    if (queryTokens.length === 0) return false;

    // All query tokens must be in candidate (including synonyms)
    const allQueryInCandidate = queryTokens.every(qt =>
        candTokens.some(ct => tokensMatch(qt, ct))
    );
    // Candidate should not have extra tokens (prevents "banana" → "Banana Peppers")
    const extraTokens = candTokens.filter(ct =>
        !queryTokens.some(qt => tokensMatch(qt, ct))
    );

    return allQueryInCandidate && extraTokens.length === 0;
}

/**
 * Calculate boost for candidates that contain exact multi-word phrases from the query.
 * This helps break ties when token-based matching scores similarly.
 * 
 * Example: Query "fat free mayonnaise"
 * - "Fat Free Mayonnaise" contains "fat free" → gets boost
 * - "Light Mayonnaise" does NOT contain "fat free" → no boost
 * 
 * @param query - The normalized ingredient name  
 * @param candidateName - The candidate food name
 * @returns Boost value (0 to WEIGHTS.EXACT_PHRASE_BOOST)
 */
function getExactPhraseBoost(query: string, candidateName: string): number {
    const queryLower = query.toLowerCase();
    const candLower = candidateName.toLowerCase();

    // Important multi-word modifiers that should be matched exactly
    const IMPORTANT_PHRASES = [
        'fat free', 'nonfat', 'non fat', 'non-fat',
        'low fat', 'lowfat', 'reduced fat',
        'sugar free', 'no sugar', 'unsweetened',
        'low sodium', 'no salt', 'reduced sodium',
        'extra lean', 'lean',
        'whole grain', 'whole wheat', 'multigrain',
        'fire roasted', 'fire-roasted',
        'sun dried', 'sun-dried',
        'oven roasted', 'oven-roasted',
    ];

    // Check if query contains any important phrases
    for (const phrase of IMPORTANT_PHRASES) {
        if (queryLower.includes(phrase)) {
            // Query has this phrase - check if candidate has it too
            if (candLower.includes(phrase)) {
                return WEIGHTS.EXACT_PHRASE_BOOST;  // Full boost
            }
        }
    }

    return 0;  // No boost
}

/**
 * Calculate boost for candidates that match the query's semantic modifiers.
 * 
 * Semantic modifiers are words that describe the FORM of the ingredient:
 * - Preparation: crushed, diced, sliced, minced, ground, cubed
 * - Preservation: canned, dried, frozen, fresh
 * - Form variants: cube (stock cube → bouillon cube requires "cube" match)
 * 
 * Example: Query "crushed tomatoes"
 * - "Crushed Tomatoes (Canned)" contains "crushed" AND "canned" → gets boost
 * - "Tomatoes" does NOT contain "crushed" → no boost
 * 
 * Example: Query "beef stock cube"  
 * - "Beef Bouillon Cube" contains "cube" → gets boost
 * - "Beef Stock" does NOT contain "cube" → no boost
 * 
 * @param query - The normalized ingredient name
 * @param candidateName - The candidate food name
 * @returns Boost value (0 to WEIGHTS.MODIFIER_MATCH_BOOST)
 */
function getModifierMatchBoost(query: string, candidateName: string): number {
    const queryLower = query.toLowerCase();
    const candLower = candidateName.toLowerCase();

    // Semantic modifiers that change the nature/form of the ingredient
    const SEMANTIC_MODIFIERS = [
        // Preparation modifiers (change texture/form)
        'crushed', 'diced', 'sliced', 'minced', 'ground', 'cubed', 'pureed', 'mashed',
        'chopped', 'shredded', 'grated', 'julienne', 'halved', 'quartered',
        // Preservation/state modifiers (change nutritional density)
        'canned', 'dried', 'frozen', 'fresh', 'dehydrated', 'pickled', 'smoked',
        'roasted', 'toasted', 'blanched',
        // Form variants (important for stocks/broths)
        'cube', 'cubes', 'bouillon', 'concentrate', 'paste', 'powder', 'liquid',
        // Fat/lean modifiers
        'lean', 'extra lean', 'low fat', 'fat free', 'whole',
    ];

    // Find modifiers present in the query
    const queryModifiers = SEMANTIC_MODIFIERS.filter(mod => queryLower.includes(mod));

    if (queryModifiers.length === 0) {
        return 0;  // No modifiers in query, no boost needed
    }

    // Count how many query modifiers appear in the candidate
    let matchCount = 0;
    for (const mod of queryModifiers) {
        if (candLower.includes(mod)) {
            matchCount++;
        }
    }

    // Boost based on proportion of modifiers matched
    if (matchCount === 0) {
        // PENALTY: Query has modifiers but candidate has NONE of them
        // e.g., "crushed tomatoes" → "Tomatoes" (no "crushed")
        return -WEIGHTS.MODIFIER_MATCH_BOOST * 0.5;  // Half penalty
    }

    // Partial to full boost based on match ratio
    const matchRatio = matchCount / queryModifiers.length;
    return matchRatio * WEIGHTS.MODIFIER_MATCH_BOOST;
}

// s457 R2: getWordCoverageBonus() honours the admission layer's spelling folds (bbq<->barbecue, doughnut<->donut, ...), plural-
// tolerant. ADDITIVE and fold-only: it fires only when at least one word IS a fold spelling, so it never takes coverage away and
// never adds a plain plural match (`berries`/`berry`) the predicate below does not already make.
function coverageSpellingMatch(queryWord: string, candidateWord: string): boolean {
    const fq = COVERAGE_SPELLING_FOLD[queryWord] ?? COVERAGE_SPELLING_FOLD[stem(queryWord)];
    const fc = COVERAGE_SPELLING_FOLD[candidateWord] ?? COVERAGE_SPELLING_FOLD[stem(candidateWord)];
    if (fq === undefined && fc === undefined) return false;
    return (fq ?? stem(queryWord)) === (fc ?? stem(candidateWord));
}

/**
 * Calculate bonus for candidates where ALL query words appear in order.
 * 
 * This gives preference to candidates that fully contain the query as a phrase
 * rather than just having overlapping tokens.
 * 
 * Example: Query "crushed tomatoes"
 * - "Crushed Tomatoes" → all words present, gets bonus
 * - "Crushed Red Tomatoes" → all words present, gets bonus  
 * - "Tomatoes" → missing "crushed", no bonus
 * - "Tomato Crush" → wrong order, reduced bonus
 * 
 * @param query - The normalized ingredient name
 * @param candidateName - The candidate food name
 * @returns Bonus value (0 to WEIGHTS.WORD_COVERAGE_BONUS)
 */
function getWordCoverageBonus(query: string, candidateName: string): number {
    const queryLower = query.toLowerCase();
    const candLower = candidateName.toLowerCase();

    // Tokenize both (skip very short words)
    const queryWords = queryLower.split(/\s+/).filter(w => w.length > 2);
    const candWords = candLower.split(/\s+/).filter(w => w.length > 2);

    if (queryWords.length === 0) return 0;

    // Check if ALL query words appear in candidate
    let allPresent = true;
    let inOrderCount = 0;
    let lastFoundIndex = -1;

    for (const qWord of queryWords) {
        // Allow plural/singular matching
        const found = candWords.findIndex((cWord, idx) =>
            idx > lastFoundIndex && (
                cWord === qWord ||
                cWord === qWord + 's' ||
                cWord === qWord + 'es' ||
                qWord === cWord + 's' ||
                qWord === cWord + 'es' ||
                cWord.startsWith(qWord) ||
                qWord.startsWith(cWord) ||
                coverageSpellingMatch(qWord, cWord)
            )
        );

        if (found === -1) {
            allPresent = false;
            break;
        }

        // Track if words appear in order
        if (found > lastFoundIndex) {
            inOrderCount++;
        }
        lastFoundIndex = found;
    }

    if (!allPresent) {
        return 0;  // Not all words present, no bonus
    }

    // Full bonus if all words are in order, partial if rearranged
    const orderRatio = inOrderCount / queryWords.length;
    return orderRatio * WEIGHTS.WORD_COVERAGE_BONUS;
}


/**
 * Calculate penalty for candidates with excessive tokens vs query.
 * A simple query like "chilli peppers" (2 tokens) shouldn't highly rank
 * a complex product like "Chilli Peppers Cream Cheese (VIOLIFE)" (5+ tokens).
 * 
 * This catches compound products that happen to contain the query words
 * but are categorically different (fresh ingredient vs processed product).
 * 
 * @param query - The normalized ingredient name
 * @param candidateName - The candidate food name
 * @param isBranded - If true (user wants branded), be more lenient
 * @returns 0 (no penalty) to 0.45 (heavy penalty)
 */
function getTokenBloatPenalty(
    query: string,
    candidateName: string,
    isBranded?: boolean
): number {
    // Remove parenthetical brand names for token counting
    // e.g., "Chilli Peppers Cream Cheese (VIOLIFE)" → "Chilli Peppers Cream Cheese"
    const candidateClean = candidateName.replace(/\([^)]+\)/g, '').trim();

    // Tokenize both (filters out 1-char tokens)
    const queryTokens = query.toLowerCase().split(/\s+/).filter(t => t.length > 1);
    const candTokens = candidateClean.toLowerCase().split(/\s+/).filter(t => t.length > 1);

    const excess = candTokens.length - queryTokens.length;

    // If user explicitly wants branded items, be lenient (allow up to +3 tokens)
    if (isBranded && excess <= 3) return 0;

    // Allow only 1 extra token with no penalty (e.g., "Fresh" or "Organic")
    // STRICTER than before - was 2, now 1 (Jan 2026)
    if (excess <= 1) return 0;

    // Graduated penalty: 0.15 per excess token beyond +1, capped at 0.45
    // STRICTER than before - penalty per token increased (Jan 2026)
    return Math.min(0.45, (excess - 1) * WEIGHTS.TOKEN_BLOAT_PENALTY);
}

/**
 * Penalty for candidates with lean/fat percentages when query doesn't specify one.
 * 
 * Problem: "ground beef" → "Organic 85% Lean Ground Beef" instead of generic.
 * Generic ground beef (~80/20) has different nutrition than lean variants.
 * 
 * Regex patterns match: "85%", "93% lean", "85/15", "90/10", "(lean)" alone, etc.
 * 
 * @param query - The normalized ingredient name
 * @param candidateName - The candidate food name
 * @returns Penalty (0 or UNSPECIFIED_LEAN_PENALTY)
 */
function getLeanPercentagePenalty(query: string, candidateName: string): number {
    const queryLower = query.toLowerCase();
    const candLower = candidateName.toLowerCase();

    // Patterns that indicate query specifies lean preference
    const LEAN_QUERY_PATTERNS = [
        /\b\d{2,3}\s*%/,              // "85%", "93 %"
        /\b\d{2,3}\s*\/\s*\d{1,2}\b/, // "85/15", "90/10"
        /\blean\b/,                   // "lean", "extra lean"
    ];

    // Check if query already specifies lean - no penalty if so
    const querySpecifiesLean = LEAN_QUERY_PATTERNS.some(p => p.test(queryLower));
    if (querySpecifiesLean) {
        return 0;  // User wants lean - don't penalize lean candidates
    }

    // Patterns that indicate candidate is a lean variant
    const LEAN_CANDIDATE_PATTERNS = [
        /\b\d{2,3}\s*%\s*(lean)?/i,   // "85% lean", "93%"
        /\b\d{2,3}\s*\/\s*\d{1,2}\b/, // "85/15", "90/10"
        /\(lean\)/i,                  // "(lean)" label
    ];

    // Only apply to ground meat queries to avoid false positives
    const GROUND_MEAT_TERMS = ['ground beef', 'ground turkey', 'ground pork', 'ground chicken', 'ground lamb'];
    const isGroundMeatQuery = GROUND_MEAT_TERMS.some(term => queryLower.includes(term));

    if (!isGroundMeatQuery) {
        return 0;  // Only penalize for ground meat queries
    }

    // Check if candidate has lean percentage
    const candidateHasLean = LEAN_CANDIDATE_PATTERNS.some(p => p.test(candLower));
    if (candidateHasLean) {
        return WEIGHTS.UNSPECIFIED_LEAN_PENALTY;
    }

    return 0;
}

/**
 * Extract lean percentage from food name for display annotation.
 * Returns the lean % (e.g., "85%") or null if not found.
 * 
 * This is used to annotate food names when a lean variant is selected
 * for a generic ground meat query, so users know what they're getting.
 * 
 * @param candidateName - The food name to extract from
 * @returns The lean percentage string (e.g., "85% Lean") or null
 */
export function extractLeanPercentage(candidateName: string): string | null {
    // Match patterns like "85%", "85% Lean", "93% lean"
    const percentMatch = candidateName.match(/\b(\d{2,3})\s*%\s*(lean)?/i);
    if (percentMatch) {
        return `${percentMatch[1]}% Lean`;
    }

    // Match patterns like "85/15", "90/10"
    const ratioMatch = candidateName.match(/\b(\d{2,3})\s*\/\s*(\d{1,2})\b/);
    if (ratioMatch) {
        return `${ratioMatch[1]}% Lean`;
    }

    return null;
}

/**
 * Check if query is for generic ground meat (no lean % specified).
 * Used to determine if we should annotate the food name with lean %.
 */
export function isGenericGroundMeatQuery(query: string): boolean {
    const queryLower = query.toLowerCase();

    // Check if it's a ground meat query
    const GROUND_MEAT_TERMS = ['ground beef', 'ground turkey', 'ground pork', 'ground chicken', 'ground lamb'];
    const isGroundMeatQuery = GROUND_MEAT_TERMS.some(term => queryLower.includes(term));
    if (!isGroundMeatQuery) return false;

    // Check if query already specifies lean
    const LEAN_QUERY_PATTERNS = [
        /\b\d{2,3}\s*%/,              // "85%", "93 %"
        /\b\d{2,3}\s*\/\s*\d{1,2}\b/, // "85/15", "90/10"
        /\blean\b/,                   // "lean", "extra lean"
    ];

    return !LEAN_QUERY_PATTERNS.some(p => p.test(queryLower));
}

function computeSimpleScore(candidate: RerankCandidate, query: string, isBranded?: boolean, targetBrand?: string): number {
    let score = 0;

    // Normalize candidate name for scoring: strip raw-state tokens when query doesn't specify.
    // e.g. FDC "grape raw tomatoes" → scored as "grape tomatoes" → exact-match parity with
    // a same-named FatSecret record. The original name is preserved for display.
    const scoringName = normalizeCandidateNameForScoring(candidate.name, query);

    // 1. Exact match bonus
    if (isExactMatch(query, scoringName)) {
        score += WEIGHTS.EXACT_MATCH;
    }

    // 2. Token overlap
    const overlap = computeTokenOverlap(query, scoringName);
    score += overlap * WEIGHTS.TOKEN_OVERLAP;

    // 2b. Penalty for extra tokens (words in candidate but not in query)
    // This prevents "banana" → "Banana Peppers" by penalizing the extra "peppers"
    const queryTokens = tokenize(query);
    const candTokens = tokenize(scoringName);
    // Don't count synonyms as extra tokens (e.g., "peel" isn't extra when query is "zest")
    const extraTokens = candTokens.filter(ct =>
        !queryTokens.some(qt => tokensMatch(qt, ct))
    );

    if (queryTokens.length > 0 && extraTokens.length > 0) {
        // Separate extra tokens into three buckets:
        // 1. Raw-state extras (raw, uncooked) — ZERO penalty when query doesn't specify cooking state
        //    These are the implicit default; FDC names often include "raw" for produce/meat.
        // 2. Other benign extras (baby, organic, baked, roasted…) — 25% penalty
        //    Cooked states ARE penalized since they differ from the raw default.
        // 3. Problematic extras (noodles, sauce, etc.) — full penalty
        const querySpecifiesCookingState = querySpeaksCookingState(query);
        const rawStateExtras = extraTokens.filter(t =>
            RAW_STATE_TOKENS.has(t) && !querySpecifiesCookingState
        );
        const remainingExtras = extraTokens.filter(t =>
            !(RAW_STATE_TOKENS.has(t) && !querySpecifiesCookingState)
        );
        const benignExtras = remainingExtras.filter(t => BENIGN_DESCRIPTOR_TOKENS.has(t));
        const problematicExtras = remainingExtras.filter(t => !BENIGN_DESCRIPTOR_TOKENS.has(t));

        if (rawStateExtras.length > 0) {
            logger.debug('computeSimpleScore.raw_state_exempt', {
                query,
                candidate: candidate.name,
                exempted: rawStateExtras,
            });
        }

        // Full penalty for problematic extras
        if (problematicExtras.length > 0) {
            const extraRatio = problematicExtras.length / (queryTokens.length + extraTokens.length);
            score -= extraRatio * WEIGHTS.EXTRA_TOKEN_PENALTY;
        }

        // Reduced penalty (25% of full) for benign descriptors
        // "baby spinach" has "baby" as benign → small penalty, still viable
        if (benignExtras.length > 0) {
            const benignRatio = benignExtras.length / (queryTokens.length + extraTokens.length);
            score -= benignRatio * WEIGHTS.EXTRA_TOKEN_PENALTY * 0.25;
        }
        // cookingStateExtras: zero penalty (no deduction applied)
    }

    // 2c. Token bloat penalty (catches compound products for simple queries)
    // e.g., "chilli peppers" (2 tokens) → "Chilli Peppers Cream Cheese" (4 tokens) = penalty
    const tokenBloatPenalty = getTokenBloatPenalty(query, candidate.name, isBranded);
    score -= tokenBloatPenalty;

    // 2c-2. Category-changing token penalty (Jan 2026)
    // Heavy penalty when candidate has parasitic tokens that completely change the food category
    // e.g., "spinach" → "Spinach Noodles" (noodles is category-changing)
    const categoryChangePenalty = getCategoryChangePenalty(query, candidate.name);
    score -= categoryChangePenalty;

    // 2d. Exact phrase boost (Jan 2026)
    // Boost candidates that contain exact multi-word phrases from query
    // e.g., "fat free mayonnaise" → "Fat Free Mayonnaise" gets boost over "Light Mayonnaise"
    const phraseBoost = getExactPhraseBoost(query, candidate.name);
    score += phraseBoost;

    // 2e. Lean percentage penalty (Jan 2026)
    // Penalize lean variants (85%, 93/7, etc.) when query doesn't specify lean
    // e.g., "ground beef" should prefer generic (~80/20) over "85% Lean Ground Beef"
    const leanPenalty = getLeanPercentagePenalty(query, candidate.name);
    score -= leanPenalty;

    // 2f. Semantic modifier match boost (Jan 2026)
    // Boost candidates that match the query's form modifiers (crushed, canned, dried, cube)
    // e.g., "crushed tomatoes" → "Crushed Tomatoes (Canned)" gets boost over "Tomatoes"
    // e.g., "beef stock cube" → "Beef Bouillon Cube" gets boost over "Beef Stock"
    const modifierBoost = getModifierMatchBoost(query, candidate.name);
    score += modifierBoost;

    // 2g. Word coverage bonus (Jan 2026)
    // Bonus for candidates where ALL query words appear (in order preferred)
    // e.g., "crushed tomatoes" → "Crushed Tomatoes" gets bonus over "Tomatoes"
    const wordCoverageBonus = getWordCoverageBonus(query, candidate.name);
    score += wordCoverageBonus;

    // 2h. Attribute contradiction penalty (Fix 49, Feb 2026)
    // Heavy penalty when query specifies one color/variety and candidate has a different one.
    // e.g., "green peppers" → "Red Bell Pepper" gets penalty (green ≠ red)
    const contradictionPenalty = getAttributeContradictionPenalty(query, candidate.name);
    score -= contradictionPenalty;

    // 2i. Missing cooking state penalty (Batch 4, Mar 2026)
    // Heavy penalty when query explicitly specifies a cooking state and candidate doesn't match.
    // e.g., "fried shallots" → "Shallots" gets penalty.
    const cookingStatePenalty = getMissingCookingStatePenalty(query, candidate.name);
    score -= cookingStatePenalty;
    
    // 2j. Canned Bean Contradiction Penalty (Batch 4, Mar 2026)
    // Heavy penalty when the query asks for canned beans, but the candidate has dry bean nutrition (>200 kcal/100g).
    const cannedBeanPenalty = getCannedBeanContradictionPenalty(query, candidate);
    score -= cannedBeanPenalty;

    // 2k. Processed Meat Penalty (Batch 5, Mar 2026)
    // Penalize meat candidates with unexpected carbs (>2g/100g = breaded/seasoned/deli)
    const processedMeatPenalty = getProcessedMeatPenalty(query, candidate);
    score -= processedMeatPenalty;

    // 3. Source tiebreaker — FDC wins for produce and unprocessed meat
    // When name-match scores are equal, prefer FDC (USDA) for its authoritative
    // nutritional accuracy on raw produce and meats (e.g. grape tomatoes, where the FDC
    // and FatSecret panels disagree widely). This is a small nudge, not a blanket preference.
    if (candidate.source === 'fdc' && isProduceOrMeat(query)) {
        score += 0.03;  // Small enough not to override a genuine name-quality difference
    }

    // Source tiebreaker — fatsecret wins for branded/SKU queries. fatsecret
    // Premier records carry label-derived serving panels and brand data that
    // crowdsourced OFF rows often lack. Same magnitude as the FDC prior
    // above: a tiebreaker between equal name matches, not a blanket
    // preference.
    if (candidate.source === 'fatsecret' && (isBranded || targetBrand)) {
        score += 0.03;
    }


    // 4. Prefer generic over branded (but smarter about it)
    if (!candidate.brandName) {
        // Prefer generic ONLY when the user didn't name a brand. When the query
        // names a brand (isBranded, or the static/lexicon detector matched one),
        // a brandless candidate is a WORSE match — granting it the no-brand bonus
        // is what let brandless records beat "ghost" et al. Suppress it here so
        // the brand-match bonus below wins deterministically without the LLM.
        if (!isBranded && !targetBrand) {
            score += WEIGHTS.NO_BRAND;
        }
    } else {
        const brandLower = candidate.brandName.toLowerCase().trim();
        const queryLower = query.toLowerCase().trim();

        // Check if query effectively IS the brand or contains it clearly
        // e.g. query "egg beaters" matches brand "egg beaters"
        // The third arm folds the period out of both sides (foldBrandPunct) so
        // brand spelled with "Dr." is contained in the line "diet dr pepper". It is a
        // whole-token test, padded with spaces, because a folded initialism is
        // short ("U.S." -> "us" would otherwise match "hummus"); an empty fold
        // (a brand that is only punctuation) never matches.
        const foldedBrand = foldBrandPunct(brandLower);
        const queryContainsBrand = queryLower.includes(brandLower) || brandLower.includes(queryLower)
            || (foldedBrand.length > 0
                && (' ' + foldBrandPunct(queryLower) + ' ').includes(' ' + foldedBrand + ' '));

        if (queryContainsBrand) {
            // User asked for this brand - give a positive bonus (not just zero penalty).
            // This is the key fix for ties like the named brand's ketchup vs "TOMATO KETCHUP (WEIS)"
            // when the query is "Heinz Tomato Ketchup".
            if (isBranded) {
                // Strong bonus: query explicitly names this brand AND we know it's a branded query.
                score += 0.25;
            } else if (targetBrand && brandLower === targetBrand.toLowerCase()) {
                // Static brand detector matched this exact brand — moderate bonus
                score += 0.15;
            }
            // If neither isBranded nor targetBrand: no penalty but no bonus either
        } else {
            const queryWords = queryLower.split(/\s+/).filter(w => w.length > 2);
            const candNameLower = candidate.name.toLowerCase();

            // Check if branded item has BETTER token coverage than a generic would
            // e.g., "unsweetened coconut milk" → a branded record of exactly that name has ALL query tokens
            const allQueryTokensInName = queryWords.every(qw => candNameLower.includes(qw));

            // Count tokens in the candidate name (excluding brand in parens) vs query
            const candidateNameOnly = candidate.name.replace(/\([^)]+\)/g, '').trim();
            const candidateNameTokens = candidateNameOnly.toLowerCase().split(/\s+/).filter(w => w.length > 2);
            const extraCandidateTokens = candidateNameTokens.filter(ct => !queryWords.some(qw => ct.includes(qw) || qw.includes(ct)));
            const hasExtraNameTokens = extraCandidateTokens.length > 0;

            if (allQueryTokensInName && !hasExtraNameTokens) {
                // Branded item matches ALL query tokens AND has no extra name tokens - no penalty
                // e.g., that same-named branded record for "unsweetened coconut milk"
            } else if (allQueryTokensInName && hasExtraNameTokens) {
                // Branded item covers all query tokens BUT has extra tokens in its name
                // e.g., a branded plum-tomato marinara record for "plum tomato"
                // → The extra name tokens indicate it's a different product
                score -= WEIGHTS.SIMPLE_INGREDIENT_BRAND_PENALTY;
            } else if (queryWords.length <= 2) {
                // Apply brand penalty for simple ingredients where branded doesn't have full coverage
                score -= WEIGHTS.SIMPLE_INGREDIENT_BRAND_PENALTY;
            }

            // Extra penalty for known bar/snack brands on produce-like queries
            if (BAR_BRANDS.has(brandLower)) {
                // Severe penalty - Luna, Clif, etc. should never match "lemon zest"
                score -= WEIGHTS.SIMPLE_INGREDIENT_BRAND_PENALTY * 2;
            }
        }
    }

    // 5. Prefer shorter, simpler names
    const nameLength = candidate.name.length;
    if (nameLength < 30) {
        score += WEIGHTS.SHORT_NAME * (1 - nameLength / 60);
    }

    // 6. Original API score (normalized to 0-1)
    score += Math.min(candidate.score, 1) * WEIGHTS.ORIGINAL_SCORE;

    return score;
}

// ============================================================
// Nutrition Scoring (Jan 2026)
// ============================================================

/**
 * Compute nutrition score based on AI estimate vs candidate's actual nutrition.
 * Only applies when:
 * - AI confidence >= NUTRITION_CONFIDENCE_GATE (0.7)
 * - Candidate has per-100g nutrition data
 * 
 * Returns a score between -WEIGHTS.NUTRITION_CALORIE_SCORING and +WEIGHTS.NUTRITION_CALORIE_SCORING
 */
function computeNutritionScore(
    candidate: RerankCandidate,
    aiEstimate?: AiNutritionEstimate
): { score: number; reason?: string } {
    // Skip if no AI estimate or low confidence
    if (!aiEstimate || aiEstimate.confidence < NUTRITION_CONFIDENCE_GATE) {
        return { score: 0 };
    }

    // Skip if candidate doesn't have per-100g nutrition
    if (!candidate.nutrition?.per100g || candidate.nutrition.kcal == null) {
        return { score: 0 };
    }

    let score = 0;
    const reasons: string[] = [];

    // 1. Calorie scoring (primary signal - weight 0.12)
    const estimatedCalories = aiEstimate.caloriesPer100g;
    const actualCalories = candidate.nutrition.kcal;

    if (estimatedCalories > 0 && actualCalories >= 0) {
        const calorieDiff = Math.abs(actualCalories - estimatedCalories) / estimatedCalories;

        if (calorieDiff <= NUTRITION_CALORIE_VARIANCE_THRESHOLD) {
            // Within threshold: small bonus based on closeness
            const closenessBonus = (1 - (calorieDiff / NUTRITION_CALORIE_VARIANCE_THRESHOLD));
            score += closenessBonus * WEIGHTS.NUTRITION_CALORIE_SCORING * aiEstimate.confidence;
            reasons.push(`kcal_match:+${(closenessBonus * WEIGHTS.NUTRITION_CALORIE_SCORING * aiEstimate.confidence).toFixed(3)}`);
        } else if (calorieDiff > 2.0) {
            // EXTREME mismatch (>200% off) — heavy penalty to reject wrong food categories
            // e.g., kettle corn (545 kcal/100g) vs expected plain corn (~86 kcal/100g) = 533% off
            // This penalty is strong enough to overcome API score advantages
            const extremePenalty = 0.35 * aiEstimate.confidence;
            score -= extremePenalty;
            reasons.push(`kcal_extreme_mismatch:-${extremePenalty.toFixed(3)}`);
        } else {
            // Outside threshold but not extreme: standard penalty
            const penaltyAmount = Math.min(calorieDiff, 1);  // Cap at 100% difference
            score -= penaltyAmount * WEIGHTS.NUTRITION_CALORIE_SCORING * aiEstimate.confidence;
            reasons.push(`kcal_mismatch:-${(penaltyAmount * WEIGHTS.NUTRITION_CALORIE_SCORING * aiEstimate.confidence).toFixed(3)}`);
        }
    }

    // 2. Missing macros detection (Option B fix)
    // If candidate shows P:0, C:0 but AI expects meaningful values, it's likely bad data
    const candidateProtein = candidate.nutrition.protein ?? 0;
    const candidateCarbs = candidate.nutrition.carbs ?? 0;
    const candidateFat = candidate.nutrition.fat ?? 0;

    const aiExpectsProtein = aiEstimate.proteinPer100g > 5;
    const aiExpectsCarbs = aiEstimate.carbsPer100g > 5;

    // Check for suspiciously missing macros (P:0 AND C:0 when both expected)
    if (aiExpectsProtein && aiExpectsCarbs && candidateProtein === 0 && candidateCarbs === 0) {
        score -= WEIGHTS.MISSING_MACRO_PENALTY * aiEstimate.confidence;
        reasons.push('missing_macros');
    }

    // 3. Macro sanity check (secondary signal)
    // Penalize if macros are WAY off (50% variance)
    const macroDiffThreshold = 0.50;
    if (aiExpectsProtein) {
        const proteinDiff = Math.abs(candidateProtein - aiEstimate.proteinPer100g) / aiEstimate.proteinPer100g;
        if (proteinDiff > macroDiffThreshold) {
            score -= WEIGHTS.NUTRITION_MACRO_SCORING * aiEstimate.confidence;
            reasons.push('protein_mismatch');
        }
    }
    if (aiEstimate.fatPer100g > 3) {
        const fatDiff = Math.abs(candidateFat - aiEstimate.fatPer100g) / aiEstimate.fatPer100g;
        if (fatDiff > macroDiffThreshold) {
            score -= WEIGHTS.NUTRITION_MACRO_SCORING * aiEstimate.confidence;
            reasons.push('fat_mismatch');
        }
    }

    // 4. Unexpected carbs in protein-dominant foods (Mar 2026)
    // When AI expects near-zero carbs (<2g/100g) and high protein (>15g/100g) — typical
    // of raw meat/poultry — but candidate shows meaningful carbs (>1g/100g), it's likely
    // a seasoned/breaded/processed branded product, not the plain ingredient.
    // e.g., CHICKEN BREAST (GIANT EAGLE) has 1% carbs → seasoned, not raw.
    const aiExpectsNearZeroCarbs = aiEstimate.carbsPer100g < 2;
    const aiExpectsHighProtein = aiEstimate.proteinPer100g > 15;
    if (aiExpectsNearZeroCarbs && aiExpectsHighProtein && candidateCarbs > 1) {
        score -= WEIGHTS.NUTRITION_MACRO_SCORING * aiEstimate.confidence;
        reasons.push('unexpected_carbs_in_protein');
    }

    return {
        score,
        reason: reasons.length > 0 ? reasons.join(',') : undefined
    };
}

// ============================================================
// Decisive Brand Gate (brand-hijack fix, Jul 2026)
// ============================================================

/**
 * Product-form tokens that, adjacent to a detected single-word brand token,
 * make the brand reading unambiguous ("ghost protein", "built bar") as opposed
 * to coincidental English usage ("ghost pepper", "one apple").
 */
export const BRAND_PRODUCT_CONTEXT_TOKENS: ReadonlySet<string> = new Set([
    'protein', 'whey', 'isolate', 'casein', 'powder', 'shake', 'bar', 'bars',
    'energy', 'drink', 'preworkout', 'pre-workout', 'bcaa', 'aminos',
    'creatine', 'gamer', 'greens', 'electrolytes', 'hydration',
]);

/**
 * A brand hit is "decisive" only when the evidence spans two words: either the
 * detected brand itself is multi-word ("one bar", "optimum nutrition"), or the
 * single brand token sits directly next to a product-form token in the text.
 * Single-word brands that double as common English words ("ghost", "one",
 * "built") never qualify on their own.
 *
 * BOTH branches now test that the brand is actually IN the text. The single-token
 * branch always did (`indexOf` === -1 declines). The multi-token branch did not:
 * it was a bare `return true` on token count alone, so any >= 2-word brand was
 * declared decisive for a query that never named it. That is not cosmetic —
 * `deriveMappingCacheKey()` PREFIXES the key with a decisive brand, so a brand the
 * text does not contain silently moves the read/write key onto a row nothing else
 * addresses, and the brandless `legacyKey` fallback cannot rescue it because it
 * derives from `normalizedName`, which carries the query's own words. The same
 * predicate also gates the brand-mismatch save gate, sub-threshold admission and
 * DECISIVE_BRAND_BOOST, so an absent brand was spending all five.
 *
 * The multi-token brand does NOT always come from the text. `detectBrandInQuery()`
 * rebuilds `matchedBrand` from the query's own tokens, but `options.brand` is the
 * AI segmenter's field ("brand: explicit brand name, else \"\"") and is a model
 * output — measured live, it emits `Noodles and Company` for an item whose rawText
 * is `buttered noodles`. See brandPhrasePresentInText() for why the test is a
 * contiguous TOKEN match and not a substring.
 */
export function hasDecisiveBrandContext(text: string, targetBrand: string): boolean {
    const brandTokens = targetBrand.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (brandTokens.length === 0) return false;
    if (brandTokens.length >= 2) return brandPhrasePresentInText(text, targetBrand);
    const tokens = text.toLowerCase().split(/[\s,()[\]{}]+/).filter(t => t.length > 0);
    const idx = tokens.indexOf(brandTokens[0]);
    if (idx === -1) return false;
    const prev = tokens[idx - 1];
    const next = tokens[idx + 1];
    return (prev !== undefined && BRAND_PRODUCT_CONTEXT_TOKENS.has(prev))
        || (next !== undefined && BRAND_PRODUCT_CONTEXT_TOKENS.has(next));
}

/**
 * The tokenizer splits on whitespace and brackets, so an apostrophe stays glued
 * inside its token: "Member's Mark" yields "member's". The brand lexicon's
 * detected form is routinely apostrophe-free ("members mark"), so the two sides
 * never met and possessive-first brands failed a match against their own
 * records. Folding `'` / `’` / `` ` `` out of both sides fixes that; it is an
 * admit-only relaxation, because dropping characters can only merge token forms
 * and therefore can only turn a false match into a true one.
 */
function foldApostrophes(token: string): string {
    return token.replace(/['’`]/g, '');
}

/**
 * The same defect as foldApostrophes(), with a period. The tokenizer keeps `.`
 * glued inside its token, so a record whose brand spells "Dr." yields `dr.` while
 * the line (and the detector's brand) say `dr pepper`. Measured 2026-10-25 on
 * the gate snapshot (DEBUG_RERANK_SCORES): on the line `diet dr pepper` the brand's
 * own record, fs_51053, lost DECISIVE_BRAND_BOOST and the brand bonus
 * to another brand's record fs_127590169, which matches through its NAME
 * token `dr` (1.445 vs 1.045). Population (box, 2026-10-25):
 *   select count(*), count(distinct "brandName") from "FatSecretFood"
 *   where "brandName" like '%.%';   -- 108 | 44  (OffFood: 26248 | 7075)
 *
 * A period is removed unless a digit sits on BOTH sides, so `dr.` -> `dr`,
 * `a.1.` -> `a1`, and a decimal `1.5` is left alone. Admit-only in the same
 * sense as the apostrophe fold: dropping a character can only merge token
 * forms. Initialisms fold short ("U.S." -> `us`), which is why the
 * computeSimpleScore() use is a whole-token test and never a bare substring.
 */
export function foldBrandPunct(s: string): string {
    return s.replace(/(?<!\d)\.|\.(?!\d)/g, '');
}

/**
 * Connector words carried by brand names ("Ben & Jerry's", "Good & Gather",
 * "dietz and watson"). Dropped from BOTH sides before the adjacency test, which
 * is what makes the `&`-vs-`and` spelling irrelevant. `&` needs no entry: it is
 * one character and the length filter below already removes it — the same filter
 * `detectBrandInQuery()` applies, which is why a detector-derived brand can never
 * contain `&` in the first place.
 */
const BRAND_PRESENCE_CONNECTORS = new Set(['and']);

/**
 * The token view both sides of the presence test are compared in. Deliberately
 * the SAME shape `detectBrandInQuery()` tokenizes into — same delimiter class,
 * same `length > 1` filter — because that is what makes the presence test a
 * provable no-op on detector-derived brands (below). Plus two folds:
 *   - apostrophes, so "dave's" / "daves" are one token (foldApostrophes);
 *   - a trailing plural/possessive "s" on tokens long enough to survive it, so
 *     "Ben & Jerry's" still matches the line "ben jerry". Both folds only ever
 *     MERGE token forms, i.e. they can only make the test more permissive, which
 *     is the safe direction for a change that strictly removes decisiveness.
 */
function brandPresenceTokens(s: string): string[] {
    return s.toLowerCase()
        .split(/[\s,()[\]{}]+/)
        .map(foldApostrophes)
        .filter(t => t.length > 1 && !BRAND_PRESENCE_CONNECTORS.has(t))
        .map(t => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t));
}

/**
 * Is the multi-token brand actually named in the text? CONTIGUOUS token match,
 * and the choice is load-bearing. Two alternatives were rejected:
 *
 *   SUBSTRING (`text.includes(brand)`) — rejected. `detectBrandInQuery()` returns
 *   `originalTokens.slice(i, i + size).join(' ')`, a phrase REBUILT from the
 *   query's tokens, so a brand written in the line with a comma, bracket or
 *   double space is not a substring of that line. It also fails on every
 *   re-punctuation the segmenter performs ("Ben & Jerry's" for a line reading
 *   "ben and jerrys", "M&M's" for "m and ms"). Those are queries that DO name
 *   the brand, so a substring test would strip decisiveness from them — the
 *   opposite of the defect being fixed.
 *
 *   ALL TOKENS PRESENT, ORDER-FREE — rejected as not meaning what decisiveness
 *   claims. The brand was found as a contiguous n-gram; an order-free test would
 *   declare "365 whole foods market" named by a line reading "whole wheat market
 *   foods". Adjacency is the predicate that FOUND the brand, so reusing it keeps
 *   one definition of "the query named this brand" across detection and use.
 *
 * The consequence worth stating: on a brand from `detectBrandInQuery()` this
 * returns true BY CONSTRUCTION — same tokenizer, same length filter, same
 * adjacency, and the folds only widen it — so the whole behaviour change is
 * confined to brands that did not come from the text, i.e. the segmenter's
 * `options.brand`. A brand with no testable content tokens returns true rather
 * than guess, preserving the prior behaviour where the test cannot run.
 */
function brandPhrasePresentInText(text: string, targetBrand: string): boolean {
    const brand = brandPresenceTokens(targetBrand);
    if (brand.length === 0) return true;
    const hay = brandPresenceTokens(text);
    for (let i = 0; i + brand.length <= hay.length; i++) {
        if (brand.every((bt, j) => hay[i + j] === bt)) return true;
    }
    return false;
}

/**
 * Whole-token brand match: the candidate must carry the detected brand's first
 * token as a full word — in its brand field OR its name, because OFF records
 * often embed the brand in the name with an empty brand field ("Ghost Whey
 * Protein (Cinnabon)", brand ""). Substring matching is unsafe ("one" would
 * match "Toblerone"); requiring every detected token is too strict because
 * lexicon entries can be brand+form ("one bar" vs brand "ONE Brands").
 *
 * Comparison is apostrophe-insensitive on both sides (see foldApostrophes) so
 * "Member's Mark" / "members mark" / "Members Mark" are one brand, not three.
 * It is period-insensitive the same way (see foldBrandPunct), so a brand spelled with "Dr."
 * and the same brand spelled without the period are one brand.
 */
export function candidateMatchesTargetBrand(brandName: string | undefined, candidateName: string, targetBrand: string): boolean {
    const brandTokens = targetBrand.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (brandTokens.length === 0) return false;
    const target = foldBrandPunct(foldApostrophes(brandTokens[0]));
    if (target.length === 0) return false;
    const candTokens = `${candidateName} ${brandName ?? ''}`.toLowerCase()
        .split(/[\s,()[\]{}]+/)
        .map(t => foldBrandPunct(foldApostrophes(t)))
        .filter(Boolean);
    return candTokens.includes(target);
}

/**
 * The decisive boost additionally requires the same-brand candidate to look
 * like the product the user described: its NAME (not brand) must cover at
 * least one non-brand query token. Keeps a brand's energy-drink record from hijacking
 * "ghost protein cinnamon roll" just for sharing the brand.
 *
 * EXPORTED 2026-08-25 for a second caller with the same question:
 * `attemptServingFailureFallback()` in map-ingredient-with-fallback.ts, which
 * accepts a substitute record when the winner cannot hydrate and until now
 * asked only `hasCoreTokenMismatch()`. Exported rather than restated because a
 * restated copy is free to drift, and the mapper already imports from this
 * module — this adds no coupling that was not there.
 */
export function coversNonBrandQueryToken(candidateName: string, query: string, targetBrand: string): boolean {
    const brandTokens = new Set(targetBrand.toLowerCase().trim().split(/\s+/).filter(Boolean));
    const queryTokens = query.toLowerCase().split(/[\s,()[\]{}]+/)
        .filter(t => t.length > 2 && !brandTokens.has(t));
    if (queryTokens.length === 0) return false;
    const nameLower = candidateName.toLowerCase();
    return queryTokens.some(t => nameLower.includes(t));
}

// ============================================================
// Same-brand variant precision (restaurant/QSR fix, Jul 2026)
// ============================================================
// When the user names a brand and the exact record is retrieved at top score,
// the reranker still mis-selects a SIBLING variant, because the distinguishing
// signal — an explicit size ("medium"), a count ("10 piece"), or an extra
// qualifier ("Double", "Ultimate", "Deluxe") — is either stripped from the
// rerank query by upstream normalization ("arbys curly fries medium" →
// "arbys curly fries", so Small/Medium/Large tie) or too weakly penalized
// (one extra "double" token diluted across a 4-token query ≈ 0.07).
//
// These adjustments read the RAW LINE (which retains size/count/qualifiers even
// when the normalized rerank query dropped them) and are gated on a branded
// context, so they never touch the generic-ingredient golden cases.

const VARIANT_SIZE_TOKENS: Record<string, string> = {
    small: 'small', sm: 'small', kids: 'small', kid: 'small', child: 'small',
    childs: 'small', snack: 'small', mini: 'small', junior: 'small', jr: 'small',
    medium: 'medium', med: 'medium', regular: 'medium', reg: 'medium',
    large: 'large', lg: 'large', big: 'large',
};
Object.setPrototypeOf(VARIANT_SIZE_TOKENS, null); // s483 PROTO-KEY: a user word never reads an inherited key
const VARIANT_SIZE_ALL = new Set(Object.keys(VARIANT_SIZE_TOKENS));

// Distinguishing qualifier tokens that describe a DIFFERENT SKU than the plain
// product (a multiplier, a specialty build, or a bundled meal). Penalized only
// when present in the candidate but ABSENT from the query — a curated list
// (not "any extra token") so descriptive names (a place-named cheese curds record)
// are never falsely demoted.
const VARIANT_QUALIFIER_TOKENS = new Set([
    'double', 'triple', 'quad', 'quadruple',
    'ultimate', 'deluxe', 'supreme', 'premium', 'signature', 'gourmet',
    'loaded', 'stuffed', 'bunless', 'animal',
    'spicy', 'buffalo', 'bbq', 'barbecue', 'honey', 'sriracha', 'nashville',
    'combo', 'bundle', 'platter', 'family', 'party',
    'mega', 'monster', 'king', 'giant', 'colossal',
]);

// Neutral connectors / style words that carry no variant identity — excluded
// from the "extra qualifier" scan so they can't masquerade as distinguishing.
const VARIANT_STOPWORDS = new Set([
    'on', 'in', 'of', 'the', 'and', 'with', 'for', 'to', 'or', 'an', 'at',
    'style', 'hand', 'tossed', 'crust', 'oz', 'fl', 'inch', 'slice',
    'slices', 'piece', 'pieces', 'pc', 'pcs', 'ct', 'count', 'meal',
]);

/**
 * Resolve an explicit size class from free text, or null if none present.
 * `cupWords` also reads the cafe cup words (tall = small, grande = medium, venti = large, short,
 * trenta; CAFE_CUP_SIZE_WORDS in drink-cup-size.ts). Callers pass it only on a prepared-drink
 * line: `short` and `grande` are ordinary words elsewhere (`short ribs`, `burrito grande`).
 */
function resolveVariantSize(text: string, cupWords = false): string | null {
    const lower = text.toLowerCase();
    if (/\b(?:extra[\s-]?large|x[\s-]?large|xl)\b/.test(lower)) return 'xlarge';
    for (const tok of tokenize(text)) {
        const mapped = VARIANT_SIZE_TOKENS[tok] ?? (cupWords ? CAFE_CUP_SIZE_WORDS[tok] : undefined);
        if (mapped) return mapped;
    }
    return null;
}

/** Resolve an explicit piece-count from free text, or null if none present. */
function resolveVariantCount(text: string): number | null {
    const m = text.toLowerCase().match(/\b(\d{1,3})\s*(?:piece|pieces|pcs?|count|ct)\b/);
    if (m) return parseInt(m[1], 10);
    return null;
}

/** Brand + brand-field tokens to exclude when inspecting a candidate name. */
function brandExclusionTokens(targetBrand: string | undefined, brandName: string | undefined): Set<string> {
    const out = new Set<string>();
    for (const t of tokenize(targetBrand ?? '')) out.add(t);
    for (const t of tokenize(brandName ?? '')) out.add(t);
    return out;
}

// Adjustment magnitudes. Sizing rationale: size/count classes routinely tie at
// ~0.60 on name quality (same brand, same core tokens), so the mismatch penalty
// must exceed that spread to reorder them; the match boost is smaller so it only
// promotes within an already-strong pool.
const VARIANT_SIZE_MATCH_BOOST = 0.12;
const VARIANT_SIZE_MISMATCH_PENALTY = 0.25;
const VARIANT_SIZE_UNREQUESTED_PENALTY = 0.06;  // query has NO size but candidate does → mild "prefer base"
const VARIANT_COUNT_MATCH_BOOST = 0.15;
const VARIANT_COUNT_MISMATCH_PENALTY = 0.30;    // "10 piece" vs "6 piece" is a large nutrition delta
const VARIANT_QUALIFIER_PENALTY = 0.15;         // per un-requested qualifier
const VARIANT_QUALIFIER_CAP = 0.30;

interface BrandVariantBreakdown {
    adjustment: number;
    sizeMismatch: boolean;
    countMismatch: boolean;
    extraQualifiers: string[];
}

/**
 * Score adjustment that enforces same-brand variant precision. Only meaningful
 * under a branded context (caller gates on isBranded || targetBrand).
 *   - Honors an explicitly requested size/count from the raw line.
 *   - Penalizes candidates carrying an un-requested distinguishing qualifier.
 * Returns the delta plus a breakdown used to gate the confidence calibration.
 */
function computeBrandVariantAdjustment(
    rawText: string,
    candidate: RerankCandidate,
    targetBrand: string | undefined,
    cupWords = false,
): BrandVariantBreakdown {
    let adjustment = 0;
    let sizeMismatch = false;
    let countMismatch = false;

    // Cup words on the candidate are read only when the LINE named a size, so a sizeless
    // branded drink line (`starbucks matcha latte`) scores exactly as before.
    const qSize = resolveVariantSize(rawText, cupWords);
    const cSize = resolveVariantSize(candidate.name, cupWords && qSize != null);
    if (qSize) {
        if (cSize === qSize) adjustment += VARIANT_SIZE_MATCH_BOOST;
        else if (cSize && cSize !== qSize) { adjustment -= VARIANT_SIZE_MISMATCH_PENALTY; sizeMismatch = true; }
        // candidate with no size when a size was requested → neutral (acceptable base fallback)
    } else if (cSize) {
        adjustment -= VARIANT_SIZE_UNREQUESTED_PENALTY;
    }

    const qCount = resolveVariantCount(rawText);
    const cCount = resolveVariantCount(candidate.name);
    if (qCount != null && cCount != null) {
        if (cCount === qCount) adjustment += VARIANT_COUNT_MATCH_BOOST;
        else { adjustment -= VARIANT_COUNT_MISMATCH_PENALTY; countMismatch = true; }
    }

    // Un-requested distinguishing qualifiers.
    const exclude = brandExclusionTokens(targetBrand, candidate.brandName);
    const queryTokens = new Set(tokenize(rawText));
    const extraQualifiers: string[] = [];
    for (const t of tokenize(candidate.name)) {
        if (exclude.has(t) || VARIANT_STOPWORDS.has(t) || VARIANT_SIZE_ALL.has(t)) continue;
        if (!VARIANT_QUALIFIER_TOKENS.has(t)) continue;
        if (queryTokens.has(t) || [...queryTokens].some(qt => tokensMatch(qt, t))) continue;
        extraQualifiers.push(t);
    }
    if (extraQualifiers.length > 0) {
        adjustment -= Math.min(VARIANT_QUALIFIER_CAP, extraQualifiers.length * VARIANT_QUALIFIER_PENALTY);
    }

    return { adjustment, sizeMismatch, countMismatch, extraQualifiers };
}

/**
 * The size half alone, for an UNBRANDED prepared-drink line that names a cup (s459 LATTE-c):
 * a candidate whose name states a DIFFERENT size takes the mismatch penalty; nothing is boosted,
 * so a size-named chain record never climbs over a generic one, and the count / qualifier halves
 * stay branded-only. `a venti matcha latte`: the chain's smaller cup records drop, the large one keeps its
 * score (they tied within 0.001). The caller applies it only when a candidate of the asked size is in
 * the pool.
 */
function computeDrinkCupSizeAdjustment(qSize: string, candidate: RerankCandidate): BrandVariantBreakdown {
    const cSize = resolveVariantSize(candidate.name, true);
    const sizeMismatch = cSize != null && cSize !== qSize;
    return {
        adjustment: sizeMismatch ? -VARIANT_SIZE_MISMATCH_PENALTY : 0,
        sizeMismatch, countMismatch: false, extraQualifiers: [],
    };
}

/**
 * True when `winner` is a strong, tight, same-brand match for a branded query:
 * the brand matches AND every non-brand food token of the query is covered AND
 * the winner adds no identity descriptor beyond the query (its food tokens are a
 * subset of the query's) AND it isn't otherwise demoted. Used to calibrate
 * confidence UP for exact branded matches that the score-based formula
 * under-credits (api score saturates at 0.45, so a clean branded exact match
 * still tops out ~0.6 → conf ~0.73). Deliberately strict: it abstains whenever
 * the winner carries an extra descriptor (a place-named six-cheese pizza for
 * "cheese pizza"), so it never lifts an ambiguous or specialty variant.
 */
function isStrongBrandedExactMatch(
    winner: RerankCandidate,
    rawText: string,
    targetBrand: string | undefined,
): boolean {
    if (!targetBrand) return false;
    const brandTok = tokenize(targetBrand)[0];
    if (!brandTok) return false;
    const winnerBrandTokens = new Set([...tokenize(winner.name), ...tokenize(winner.brandName ?? '')]);
    if (!winnerBrandTokens.has(brandTok)) return false;

    const exclude = brandExclusionTokens(targetBrand, winner.brandName);
    const drop = (t: string) => exclude.has(t) || VARIANT_STOPWORDS.has(t)
        || VARIANT_SIZE_ALL.has(t) || /^\d+$/.test(t);
    const queryFood = tokenize(rawText).filter(t => !drop(t));
    const winnerFood = tokenize(winner.name).filter(t => !drop(t));
    if (queryFood.length === 0) return false;

    const queryFoodSet = new Set(queryFood);
    // Every query food token must be covered by the winner...
    const covered = queryFood.every(qt => winnerFood.some(wt => tokensMatch(qt, wt)));
    if (!covered) return false;
    // ...and the winner must add no identity descriptor beyond the query.
    const winnerAddsExtra = winnerFood.some(wt =>
        !queryFoodSet.has(wt) && ![...queryFoodSet].some(qt => tokensMatch(qt, wt)));
    return !winnerAddsExtra;
}

// ============================================================
// Main Rerank Function
// ============================================================

/**
 * Simple rerank: Pick the best candidate using token-based scoring.
 * No AI calls - fast and deterministic.
 * 
 * @param query - The normalized ingredient name
 * @param candidates - List of candidates from APIs
 * @param aiNutritionEstimate - Optional AI-estimated nutrition for scoring
 * @param rawLine - Optional raw ingredient line for modifier constraint extraction
 */
// ---- A7 / K4 (2026-08-24): a brand-gapped OFF twin ranks behind its carrier inside T2 ----
// OFF is a barcode corpus, so an OFF row with no brandName is not a generic food. When a
// brandless OFF row has a same-name sibling under the same GS1 company prefix that DOES
// carry the brand, the two are one listing with a data gap on one side — and the
// generic-preferred tie step below was reading the gapped row as the generic seat (25 of
// the 42 A4(ii) YES ties settled there; owner:
// sync-docs/reports/2026-08-24_a7-tie-arbitration-design.md, mobile repo).
//
// How the tie arises (measured on the YES pools, 2026-08-24): the brandless stub earns
// NO_BRAND (+0.05) and the carrier earns SERVING_LABEL_BOOST (+0.05) for the label serving
// the stub lacks, so the two land byte-equal on score and the pick falls to this step.
// Fires only inside a score tie, only OFF<->OFF, only within one 7-digit prefix, and only
// when both twins' per-100 g kcal agree within OFF_TWIN_KCAL_TOLERANCE — the graft that
// keeps `bubble tea` (same prefix, same name, 41% apart: a sibling SKU, not a twin) out.
// Roles are per-candidate integers computed ONCE over the whole scored set, so the
// comparator stays a transitive lexicographic key; a future subset sort must recompute
// them. Outside that intersection brandTieRank() reduces to the old `brandName ? 1 : 0`
// order (0 < 2), and the gapped twin's rank 1 keeps it AHEAD of every cross-lane branded
// row, so a lane can never be preferred by this (the serving-class-keys refutation).
const OFF_GS1_PREFIX_DIGITS = 7;
export const OFF_TWIN_KCAL_TOLERANCE = 0.10;

function offGs1Prefix(id: string): string | null {
    if (!id.startsWith('off_')) return null;
    const code = id.slice(4);
    return /^\d{8,}$/.test(code) ? code.slice(0, OFF_GS1_PREFIX_DIGITS) : null;
}

/**
 * Restates the non-exported hasRealBrand() in src/lib/search/dedupe-candidates.ts.
 * That directory is winner-gate RETRIEVAL_PATHS — an edit there voids the frozen-pool
 * gate — so the predicate is repeated here rather than exported; keep the two identical.
 * (normalizeNameKey IS exported there and is imported, one owner.)
 */
function hasRealBrandName(brandName: string | undefined): boolean {
    const b = (brandName ?? '').trim().toLowerCase();
    return b.length > 1 && b !== 'unknown' && b !== 'n/a' && b !== 'none';
}

/** Both rows carry a positive per-100 g kcal and agree within the tolerance. */
function twinKcalWithinTolerance(a: RerankCandidate, b: RerankCandidate): boolean {
    const ak = a.nutrition?.kcal;
    const bk = b.nutrition?.kcal;
    if (!(typeof ak === 'number' && ak > 0) || !(typeof bk === 'number' && bk > 0)) return false;
    if (a.nutrition?.per100g === false || b.nutrition?.per100g === false) return false;
    return Math.abs(ak - bk) / Math.max(ak, bk) <= OFF_TWIN_KCAL_TOLERANCE;
}

export type OffTwinRole = 'carrier' | 'gapped';

/**
 * Twin roles over the whole scored set: `carrier` = a brand-carrying OFF row that has a
 * brandless same-name, same-prefix, kcal-agreeing twin; `gapped` = that brandless twin.
 * A group with no carrier, no gapped row, or no kcal-agreeing pair assigns nothing.
 */
export function computeOffTwinRoles(cands: RerankCandidate[]): Map<string, OffTwinRole> {
    const groups = new Map<string, RerankCandidate[]>();
    for (const c of cands) {
        if (c.source !== 'openfoodfacts') continue;
        const prefix = offGs1Prefix(c.id);
        if (!prefix) continue;
        const key = `${prefix}|${normalizeNameKey(c.name)}`;
        const g = groups.get(key);
        if (g) g.push(c); else groups.set(key, [c]);
    }
    const roles = new Map<string, OffTwinRole>();
    for (const g of groups.values()) {
        const carriers = g.filter(c => hasRealBrandName(c.brandName));
        const gapped = g.filter(c => !hasRealBrandName(c.brandName));
        if (carriers.length === 0 || gapped.length === 0) continue;
        for (const s of gapped) {
            for (const c of carriers) {
                if (!twinKcalWithinTolerance(s, c)) continue;
                roles.set(s.id, 'gapped');
                roles.set(c.id, 'carrier');
            }
        }
    }
    return roles;
}

/**
 * Generic-preferred tie rank. 0 = brandless row (today's generic seat) OR the brand-carrying
 * twin of a brandless row; 1 = the brand-gapped OFF twin; 2 = every other branded row.
 */
export function brandTieRank(c: RerankCandidate, roles: Map<string, OffTwinRole>): number {
    const role = roles.get(c.id);
    if (role === 'carrier') return 0;
    if (role === 'gapped') return 1;
    return c.brandName ? 2 : 0;
}

/**
 * The outcome shape for the paths that short-circuit before any rerank score
 * exists. Every score field is null there BY CONSTRUCTION — the single-candidate
 * arms judge on the raw retrieval score — and `scoredCount: 0` is what says so.
 */
function shortCircuitOutcome(
    winner: string | null,
    confidence: number,
    reason: string,
    candidateCount: number
): RerankOutcome {
    return {
        winner,
        winnerId: null,
        winnerScore: null,
        winnerBaseScore: null,
        winnerNutritionScore: null,
        runnerUp: null,
        runnerUpScore: null,
        effectiveRunnerUp: null,
        effectiveRunnerUpScore: null,
        gap: null,
        confidence,
        reason,
        // Nothing was scored, so there is no pre-gate reason distinct from the
        // returned one.
        rerankReason: reason,
        candidateCount,
        scoredCount: 0,
    };
}

// Word-level query/name tokens for the brand macro-consensus pass. tokenize()
// stems, so wings/wing and cookies/cookie match.
function consensusQueryTokens(query: string, targetBrand: string): string[] {
    const brand = new Set(tokenize(targetBrand));
    return [...new Set(tokenize(query))]
        .filter(t => t.length > 2 && !brand.has(t) && !VARIANT_STOPWORDS.has(t));
}
function consensusNameTokens(name: string, targetBrand: string): Set<string> {
    const brand = new Set(tokenize(targetBrand));
    return new Set(tokenize(name).filter(t => t.length > 2 && !brand.has(t) && !VARIANT_STOPWORDS.has(t)));
}

export function simpleRerank(
    query: string,
    candidates: RerankCandidate[],
    aiNutritionEstimate?: AiNutritionEstimate,
    rawLine?: string,
    isBranded?: boolean,
    targetBrand?: string,
    preferCountLabeled?: boolean
): {
    winner: RerankCandidate | null;
    confidence: number;
    reason: string;
    sortedCandidates: RerankCandidate[];
    /** LOG-ONLY (2026-09-11). Nothing reads these to make a decision; they exist
     *  because the rerank scores were computed and dropped, which left every
     *  "why did this record win" question unanswerable from the corpus. */
    rerankOutcome: RerankOutcome;
    rerankPool: RerankScoredCandidate[];
} {
    if (candidates.length === 0) {
        return {
            winner: null,
            confidence: 0,
            reason: 'no_candidates',
            sortedCandidates: [],
            rerankOutcome: shortCircuitOutcome(null, 0, 'no_candidates', 0),
            rerankPool: [],
        };
    }

    if (candidates.length === 1) {
        const singleConfidence = Math.min(candidates[0].score, 0.95);

        // MINIMUM CONFIDENCE THRESHOLD (Jan 2026)
        // If the only candidate has low confidence, reject it to trigger fallback.
        // This prevents "burger relish" → "Black Bean Burger" at 0.68 confidence.
        // NOTE: Lowered from 0.80 to 0.75 to match main threshold
        const MIN_SINGLE_CANDIDATE_CONFIDENCE = 0.75;
        if (singleConfidence < MIN_SINGLE_CANDIDATE_CONFIDENCE) {
            logger.info('simple_rerank.single_candidate_rejected', {
                candidate: candidates[0].name,
                confidence: singleConfidence.toFixed(3),
                threshold: MIN_SINGLE_CANDIDATE_CONFIDENCE,
                reason: 'confidence_below_threshold'
            });
            return {
                winner: null,
                confidence: singleConfidence,
                reason: 'confidence_below_threshold',
                sortedCandidates: candidates,
                rerankOutcome: shortCircuitOutcome(null, singleConfidence, 'confidence_below_threshold', 1),
                rerankPool: [],
            };
        }

        return {
            winner: candidates[0],
            confidence: singleConfidence,
            reason: 'single_candidate',
            sortedCandidates: candidates,
            rerankOutcome: shortCircuitOutcome(candidates[0].id, singleConfidence, 'single_candidate', 1),
            rerankPool: [],
        };
    }

    // A brand the user spelled one or two letters off (`ryze` for Ryse,
    // `Drizzliscious` for Drizzilicious): retrieval found that brand's records,
    // and the scoring below credits a brand only by exact spelling. When exactly
    // one pool brand licenses it, score the line as if the user had spelled the
    // brand that way. Rules and measurements: brand-spelling-repair.ts.
    const brandSpelling = findBrandSpellingRepair(query, candidates);
    if (brandSpelling) {
        query = applyBrandSpellingRepair(query, brandSpelling);
        if (rawLine) rawLine = applyBrandSpellingRepair(rawLine, brandSpelling);
        if (!targetBrand?.trim() || targetBrand.trim().toLowerCase() === brandSpelling.from) {
            targetBrand = brandSpelling.to;
        }
        logger.info('simple_rerank.brand_spelling_repaired', { ...brandSpelling, query, targetBrand });
    }

    // Step 4: Extract modifier constraints from the raw line (or query)
    const constraints = extractModifierConstraints(rawLine || query);

    // Decisive brand gate (brand-hijack fix, Jul 2026): when the query names a
    // brand with two-word evidence, same-brand candidates that also cover a
    // non-brand query token get a boost big enough to overturn a cross-brand
    // competitor's flavor-token coverage lead (the n-seg-21 / n-brand-02 class).
    const decisiveBrandActive = !!targetBrand
        && hasDecisiveBrandContext(rawLine || query, targetBrand);
    const isDecisiveBrandCandidate = (c: RerankCandidate): boolean =>
        decisiveBrandActive
        && candidateMatchesTargetBrand(c.brandName, c.name, targetBrand!)
        && coversNonBrandQueryToken(c.name, query, targetBrand!);

    // Cooked-grain preference (cooked-vs-dry fix, Jul 2026): a volume-unit
    // grain line prefers cooked records. A candidate "looks cooked" by name
    // OR by nutrition — cooked grains sit at ~100-170 kcal/100g while dry ones
    // are ~330-380, a clean separation — because many cooked records are
    // neutrally named (a plain rice record inside the cooked band).
    // Variety guard: the normalizer strips variety adjectives from the query
    // ("white rice" → "rice"), so check the RAW line — "1 cup white rice" must
    // not partition up "cooked wild rice" over a cooked white-rice record.
    const grainSoftCooked = !!detectGrainCookingContext(rawLine || query, query).softCooked;
    // Explicit-cooked twin (C6970 s396, 2026-10-27): "1 cup cooked oats" gets the same
    // preference as "1 cup oats" — see isExplicitCookedGrainVolumeLine(). Parity inside
    // simpleRerank() only; the mapper's softCooked reads are unchanged.
    const grainCookedPreference = grainSoftCooked || isExplicitCookedGrainVolumeLine(rawLine || query, query);
    const GRAIN_VARIETY_TOKENS = ['white', 'brown', 'wild', 'jasmine', 'basmati', 'black', 'red', 'glutinous', 'sticky'];
    const rawLower = (rawLine || query).toLowerCase();
    const queryVarieties = grainCookedPreference
        ? GRAIN_VARIETY_TOKENS.filter(v => new RegExp(`\\b${v}\\b`).test(rawLower))
        : [];
    // Raw-line food tokens for the within-partition tiebreak ("white rice
    // cooked" covers 2 of {white, rice}; "cream of rice cooked" covers 1).
    const GRAIN_LINE_NOISE = new Set(['cup', 'cups', 'bowl', 'bowls', 'serving', 'servings', 'one', 'two', 'three', 'and', 'with', 'the']);
    const rawFoodTokens = grainCookedPreference
        ? rawLower.split(/[^a-z]+/).filter(t => t.length > 2 && !GRAIN_LINE_NOISE.has(t))
        : [];
    const isCookedGrainCandidate = (c: RerankCandidate): boolean => {
        if (!grainCookedPreference) return false;
        // Nutrition window: cooked grains run ~97-170 kcal with carbs >= ~20;
        // dry grains ~330-380. The carbs floor keeps low-kcal NON-grain rows
        // (rice milk at 47 kcal / 9g carbs) out of the partition.
        const looksCooked = /\b(cooked|boiled|steamed|prepared)\b/i.test(c.name)
            || (c.nutrition?.per100g === true
                && c.nutrition.kcal > 60 && c.nutrition.kcal <= 250
                && c.nutrition.carbs >= 12);
        if (!looksCooked) return false;
        // Dry-panel veto (C6970 s410): a record NAMED cooked whose per-100 g panel is dry is not a
        // cooked record. Mechanism: OFF off_20720155 "Basmati rice (cooked)" is labelled per 100 g RAW
        // (369 kcal) and won `a cup of cooked basmati rice` over cooked basmati records at 121-153 kcal.
        // Re-derive: cooked-name-dry-panel-veto.test.ts. A missing panel (or per100g false) is not dry.
        if (c.nutrition?.per100g === true && c.nutrition.kcal >= DRY_GRAIN_PANEL_MIN_KCAL_PER_100G) return false;
        if (queryVarieties.length > 0) {
            const nameLower = c.name.toLowerCase();
            const candVarieties = GRAIN_VARIETY_TOKENS.filter(v => new RegExp(`\\b${v}\\b`).test(nameLower));
            if (candVarieties.length > 0 && !candVarieties.some(v => queryVarieties.includes(v))) {
                return false;
            }
        }
        return true;
    };
    const grainRawCoverage = (c: RerankCandidate): number => {
        if (rawFoodTokens.length === 0) return 0;
        const nameLower = c.name.toLowerCase();
        return rawFoodTokens.filter(t => new RegExp(`\\b${t}\\b`).test(nameLower)).length;
    };

    // Plausibility partition (PR D pt3): a candidate whose per-100g macros trip
    // a deterministic floor for this query (sweetener kcal<250, produce kcal<12
    // or >150, legume kcal<50, lean-cut protein<18, zero-protein protein food)
    // — or whose OFF record is on the triage-confirmed corrupt denylist — must
    // never outrank a plausible candidate on raw score alone (the lemon-383
    // kJ-as-kcal class). Floor-hits are sorted BELOW, never dropped: an
    // all-floor pool is a comparative no-op, so corpus-gap queries can't
    // strand. The denylist check here is rerank-side demotion only — the
    // mapper-side hard drop lives with the filter stage.
    // Kill-switch: RANK_PLAUSIBILITY_PARTITION="0" restores today's ordering.
    const plausibilityPartitionActive = process.env.RANK_PLAUSIBILITY_PARTITION !== '0';
    const isPlausibilityFloorHit = (c: RerankCandidate): boolean => {
        if (!plausibilityPartitionActive) return false;
        if (isDenylistedOffRecord(c.id)) return true;
        // s459 AL-a: a non-alcoholic record for an alcoholic-drink query (name marker, or a panel with no alcohol share).
        if (nonAlcoholicDrinkReason(query, c.name, c.brandName, c.nutrition?.per100g ? c.nutrition : null, rawLine) != null) return true;
        // No per-100g nutrition → nothing to assess → not flagged.
        if (!c.nutrition?.per100g) return false;
        return assessRankTimePlausibility(query, c.name, c.nutrition, rawLine).floorHit;
    };
    // s481 UNSAID-DIET: a diet / light / sugar-free variant of a typed drink brand that the line did not ask for joins the floor
    // partition (unsaidDietDrinkReason() in macro-plausibility.ts), but ONLY when the pool also holds an unflagged, non-floor REGULAR
    // DRINK of a typed brand (isRegularDrinkRecord(): s481 GUARD-DRINK-SHAPE; a food or a dry mix of the brand no longer counts):
    // a diet-only brand (Zevia, Propel) is never sorted below another brand's regular drink.
    const unsaidDietFlagged = plausibilityPartitionActive
        ? candidates.filter(c => unsaidDietDrinkReason(query, c.name, c.brandName, c.nutrition?.per100g ? c.nutrition : null, rawLine) != null)
        : [];
    const unsaidDietDemoted = new Set<RerankCandidate>(unsaidDietFlagged.length > 0 && candidates.some(c => !unsaidDietFlagged.includes(c)
        && namesTypedDrinkBrand(c.brandName, query, rawLine) && isRegularDrinkRecord(c.name, c.brandName, c.nutrition?.per100g ? c.nutrition : null)
        && !isPlausibilityFloorHit(c)) ? unsaidDietFlagged : []);
    const isRankFloorHit = (c: RerankCandidate): boolean => isPlausibilityFloorHit(c) || unsaidDietDemoted.has(c);

    // Same-brand variant precision (restaurant/QSR fix, Jul 2026): honor the
    // raw line's explicit size/count and penalize un-requested distinguishing
    // qualifiers when the user named a brand. Reads the RAW line because the
    // normalized rerank query frequently drops the size/count ("arbys curly
    // fries medium" → "arbys curly fries"). Gated on a branded context so it
    // never touches generic-ingredient golden cases.
    // Kill-switch: RANK_BRAND_VARIANT="0" restores today's ordering.
    const brandVariantActive = (isBranded || !!targetBrand)
        && process.env.RANK_BRAND_VARIANT !== '0';
    const brandVariantRawText = rawLine || query;
    const emptyBrandVariant: BrandVariantBreakdown = {
        adjustment: 0, sizeMismatch: false, countMismatch: false, extraQualifiers: [],
    };
    // Cafe cup sizes (s459 LATTE-c): on a prepared-drink line the cup words count as sizes, on a
    // branded line inside the adjustment above, and on an UNBRANDED line as the size-mismatch
    // penalty alone (computeDrinkCupSizeAdjustment()), only when the line names a size.
    // Kill-switch: RANK_DRINK_CUP_SIZE="0" restores today's ordering.
    const drinkCupActive = process.env.RANK_DRINK_CUP_SIZE !== '0' && process.env.RANK_BRAND_VARIANT !== '0'
        && isPreparedDrinkLine(query, rawLine);
    // A RE-PICK, never a demotion into another food: the unbranded penalty applies only when a
    // candidate of the asked size is in this pool. `a large iced matcha latte` has two of the chain's
    // smaller cup records in the window and its large one outside it; demoting the two let a canned RTD win (replay r1).
    const lineCupSize = drinkCupActive && !brandVariantActive
        ? resolveVariantSize(brandVariantRawText, true) : null;
    const unbrandedCupSize = lineCupSize && candidates.some(c => resolveVariantSize(c.name, true) === lineCupSize)
        ? lineCupSize : null;
    const brandVariantOf = (c: RerankCandidate): BrandVariantBreakdown =>
        brandVariantActive ? computeBrandVariantAdjustment(brandVariantRawText, c, targetBrand, drinkCupActive)
            : unbrandedCupSize ? computeDrinkCupSizeAdjustment(unbrandedCupSize, c)
                : emptyBrandVariant;

    // Score all candidates (base score + nutrition score + modifier constraints)
    const scored = candidates
        .map(c => {
            // Apply modifier constraints (Step 4)
            const constraintResult = applyModifierConstraints(
                { name: c.name, brandName: c.brandName },
                constraints
            );

            // Skip rejected candidates entirely
            if (constraintResult.rejected) {
                return null;
            }

            const baseScore = computeSimpleScore(c, query, isBranded, targetBrand);
            const nutritionResult = computeNutritionScore(c, aiNutritionEstimate);

            // Apply constraint penalty
            const constraintPenalty = constraintResult.penalty * 0.5; // Scale penalty to reasonable range

            const countLabelBoost = (preferCountLabeled && c.countLabelMatch) ? WEIGHTS.COUNT_LABEL_BOOST : 0;
            const servingLabelBoost = c.servingLabelMatch ? WEIGHTS.SERVING_LABEL_BOOST : 0;
            const decisiveBrandBoost = isDecisiveBrandCandidate(c) ? WEIGHTS.DECISIVE_BRAND_BOOST : 0;
            const grainCookedBoost = isCookedGrainCandidate(c) ? WEIGHTS.GRAIN_COOKED_VOLUME_BOOST : 0;
            const brandVariant = brandVariantOf(c);

            return {
                candidate: c,
                score: baseScore + nutritionResult.score - constraintPenalty + countLabelBoost + servingLabelBoost + decisiveBrandBoost + grainCookedBoost + brandVariant.adjustment,
                baseScore,
                nutritionScore: nutritionResult.score,
                nutritionReason: nutritionResult.reason,
                constraintPenalty,
                constraintReason: constraintResult.reason,
                countLabelBoost,
                decisiveBrandBoost,
                grainCookedBoost,
                grainCookedCoverage: grainCookedBoost > 0 ? grainRawCoverage(c) : 0,
                plausibilityFloorHit: isRankFloorHit(c),
                consensusOutlierPenalty: 0,
                brandVariant,
            };
        })
        .filter((s): s is NonNullable<typeof s> => s !== null);

    // If all candidates were rejected by constraints, fall back to original scoring without constraints
    if (scored.length === 0) {
        logger.warn('simple_rerank.all_rejected', {
            query,
            rawLine,
            candidateCount: candidates.length,
            constraints: {
                requiredTokens: constraints.requiredTokens.slice(0, 3),
                bannedTokens: constraints.bannedTokens.slice(0, 3)
            }
        });
        // Re-score without constraint rejection (still apply penalties)
        const fallbackScored = candidates.map(c => {
            const baseScore = computeSimpleScore(c, query, isBranded, targetBrand);
            const nutritionResult = computeNutritionScore(c, aiNutritionEstimate);
            const countLabelBoost = (preferCountLabeled && c.countLabelMatch) ? WEIGHTS.COUNT_LABEL_BOOST : 0;
            const servingLabelBoost = c.servingLabelMatch ? WEIGHTS.SERVING_LABEL_BOOST : 0;
            const decisiveBrandBoost = isDecisiveBrandCandidate(c) ? WEIGHTS.DECISIVE_BRAND_BOOST : 0;
            const grainCookedBoost = isCookedGrainCandidate(c) ? WEIGHTS.GRAIN_COOKED_VOLUME_BOOST : 0;
            const brandVariant = brandVariantOf(c);
            return {
                candidate: c,
                score: baseScore + nutritionResult.score + countLabelBoost + servingLabelBoost + decisiveBrandBoost + grainCookedBoost + brandVariant.adjustment,
                baseScore,
                nutritionScore: nutritionResult.score,
                nutritionReason: nutritionResult.reason,
                constraintPenalty: 0,
                constraintReason: 'fallback_no_rejection',
                countLabelBoost,
                decisiveBrandBoost,
                grainCookedBoost,
                grainCookedCoverage: grainCookedBoost > 0 ? grainRawCoverage(c) : 0,
                plausibilityFloorHit: isRankFloorHit(c),
                consensusOutlierPenalty: 0,
                brandVariant,
            };
        });
        scored.push(...fallbackScored);
    }

    // Brand macro-consensus outlier demotion (fs displacement hardening,
    // Jul 2026): a branded query often surfaces the same SKU from several
    // sources — OFF near-dupes, fatsecret, FDC branded — and a record whose
    // label data is plausible-but-wrong (the protein-bar outlier class)
    // passes every absolute plausibility floor, so only sibling agreement can
    // catch it. When >=3 same-brand candidates that cover a non-brand query
    // token carry per-100g panels and a real majority agrees within
    // CONSENSUS_AGREE_TOLERANCE of the median, demote any sibling that
    // deviates beyond the outlier thresholds. Source-agnostic: a bad OFF row
    // is demoted exactly like a bad fatsecret row.
    // Gated on a detected target brand, NOT the stricter decisive two-word
    // adjacency: "1 quest chocolate chip protein bar" puts a flavor token
    // next to the brand word and fails the adjacency test, yet its sibling
    // pack is exactly where consensus matters. The sibling conditions below
    // (>=3 same-brand records covering a non-brand query token, majority
    // agreement) are the real safety rail against coincidental brand words.
    // Kill-switch: RANK_BRAND_CONSENSUS="0" disables the pass.
    if (targetBrand && process.env.RANK_BRAND_CONSENSUS !== '0') {
        const siblings = scored.filter(s =>
            candidateMatchesTargetBrand(s.candidate.brandName, s.candidate.name, targetBrand!)
            && coversNonBrandQueryToken(s.candidate.name, query, targetBrand!)
            && s.candidate.nutrition?.per100g === true
            && s.candidate.nutrition.kcal > 0);
        if (siblings.length >= 3) {
            const median = (vals: number[]): number => {
                const sorted = [...vals].sort((a, b) => a - b);
                const mid = Math.floor(sorted.length / 2);
                return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
            };
            const outliersOf = (
                values: number[],
                minMedian: number,
                outlierDev: number,
            ): Set<number> => {
                const med = median(values);
                if (med < minMedian) return new Set();
                const agreeing = values.filter(v => Math.abs(v - med) / med <= CONSENSUS_AGREE_TOLERANCE);
                // The median only means consensus when a real majority sits
                // near it (and never fewer than two agreeing records).
                if (agreeing.length < 2 || agreeing.length * 2 <= values.length) return new Set();
                const flagged = new Set<number>();
                values.forEach((v, i) => {
                    if (Math.abs(v - med) / med > outlierDev) flagged.add(i);
                });
                return flagged;
            };
            const proteinOutliers = outliersOf(
                siblings.map(s => s.candidate.nutrition!.protein ?? 0),
                CONSENSUS_MIN_PROTEIN_MEDIAN, CONSENSUS_PROTEIN_OUTLIER_DEV);
            const kcalOutliers = outliersOf(
                siblings.map(s => s.candidate.nutrition!.kcal),
                CONSENSUS_MIN_KCAL_MEDIAN, CONSENSUS_KCAL_OUTLIER_DEV);
            const proteinVals = siblings.map(s => s.candidate.nutrition!.protein ?? 0);
            const kcalVals = siblings.map(s => s.candidate.nutrition!.kcal);
            const agreeIdx = (values: number[]): number[] => {
                const med = median(values);
                if (med <= 0) return [];
                return values.map((v, i) => [v, i] as const)
                    .filter(([v]) => Math.abs(v - med) / med <= CONSENSUS_AGREE_TOLERANCE)
                    .map(([, i]) => i);
            };
            const qT = consensusQueryTokens(query, targetBrand!);
            const nameT = siblings.map(s => new Set(tokenize(s.candidate.name)));
            // Exempt a flagged outlier only when the agreeing majority is
            // demonstrably a DIFFERENT named variant: the outlier names a query
            // token no majority record names, AND every majority record names a
            // token that neither the query nor the outlier names.
            const qSet = new Set(tokenize(query));
            const exemptDifferentVariant = (flagged: Set<number>, values: number[]): void => {
                const ag = agreeIdx(values);
                if (ag.length === 0) return;
                for (const i of [...flagged]) {
                    const own = qT.filter(t => nameT[i].has(t));
                    const outlierNamesUnshared = own.some(t => ag.every(j => !nameT[j].has(t)));
                    const majorityIsOtherVariant = ag.every(j => [...consensusNameTokens(siblings[j].candidate.name, targetBrand!)]
                        .some(t => !qSet.has(t) && !nameT[i].has(t)));
                    if (outlierNamesUnshared && majorityIsOtherVariant) flagged.delete(i);
                }
            };
            exemptDifferentVariant(proteinOutliers, proteinVals);
            exemptDifferentVariant(kcalOutliers, kcalVals);
            siblings.forEach((s, i) => {
                if (proteinOutliers.has(i) || kcalOutliers.has(i)) {
                    s.score -= WEIGHTS.CONSENSUS_OUTLIER_PENALTY;
                    s.consensusOutlierPenalty = WEIGHTS.CONSENSUS_OUTLIER_PENALTY;
                    logger.info('simple_rerank.consensus_outlier_demoted', {
                        query,
                        candidate: s.candidate.name,
                        id: s.candidate.id,
                        source: s.candidate.source,
                        proteinOutlier: proteinOutliers.has(i),
                        kcalOutlier: kcalOutliers.has(i),
                        siblingCount: siblings.length,
                    });
                }
            });
        }
    }

    // Sort by score descending, with deterministic tiebreaker (ID) to ensure stable results
    // This prevents non-determinism when candidates have equal scores
    const offTwinRole = computeOffTwinRoles(scored.map(s => s.candidate));
    scored.sort((a, b) => {
        // Decisive brand partition: when the gate is active, gated same-brand
        // candidates always rank above cross-brand ones — a hijacker's exact
        // flavor-name coverage must not outscore the brand the user named.
        // Within the partition, normal score order still picks the best record.
        if (decisiveBrandActive) {
            const aDecisive = a.decisiveBrandBoost > 0 ? 1 : 0;
            const bDecisive = b.decisiveBrandBoost > 0 ? 1 : 0;
            if (aDecisive !== bDecisive) return bDecisive - aDecisive;
        }

        // Cooked-grain partition: same pattern — under softCooked context a
        // cooked record must beat a dry exact-match (a plain dry rice record @350 kcal)
        // whose name quality otherwise outscores any boost. Within the
        // partition, prefer candidates covering more raw-line food tokens
        // ("white rice cooked" over "cream of rice cooked" for "white rice"),
        // then fall through to score order.
        if (grainCookedPreference) {
            const aCooked = a.grainCookedBoost > 0 ? 1 : 0;
            const bCooked = b.grainCookedBoost > 0 ? 1 : 0;
            if (aCooked !== bCooked) return bCooked - aCooked;
            if (aCooked && bCooked && a.grainCookedCoverage !== b.grainCookedCoverage) {
                return b.grainCookedCoverage - a.grainCookedCoverage;
            }
        }

        // Plausibility partition (PR D pt3): strictly BELOW the decisive-brand
        // and cooked-grain partitions — those deliberate preferences may pick
        // a floor-hit record, but among ordinary candidates an implausible or
        // denylisted one only wins when nothing plausible exists (all-floor is
        // a no-op by construction). No-floor sorts first.
        if (plausibilityPartitionActive) {
            const aFloor = a.plausibilityFloorHit ? 1 : 0;
            const bFloor = b.plausibilityFloorHit ? 1 : 0;
            if (aFloor !== bFloor) return aFloor - bFloor;
        }

        const scoreDiff = b.score - a.score;
        if (Math.abs(scoreDiff) > 0.0001) return scoreDiff;

        // Tiebreaker 1: Prefer candidates with exact phrase matches from query
        // e.g., "fat free mayonnaise" → "Fat Free Mayonnaise" beats "Light Mayonnaise"
        const aPhraseBst = getExactPhraseBoost(query, a.candidate.name) > 0 ? 1 : 0;
        const bPhraseBst = getExactPhraseBoost(query, b.candidate.name) > 0 ? 1 : 0;
        if (bPhraseBst !== aPhraseBst) return bPhraseBst - aPhraseBst;

        // Tiebreaker 2: brand preference.
        // When the query names a brand, prefer the candidate whose brand matches
        // it (a brandless record is the wrong answer for "ghost ..."). Otherwise
        // fall back to the historical preference for generic/non-branded foods.
        const namedBrand = (targetBrand ?? '').toLowerCase().trim();
        if (isBranded || namedBrand) {
            const aMatchesBrand = a.candidate.brandName && namedBrand
                && a.candidate.brandName.toLowerCase().includes(namedBrand) ? 1 : 0;
            const bMatchesBrand = b.candidate.brandName && namedBrand
                && b.candidate.brandName.toLowerCase().includes(namedBrand) ? 1 : 0;
            if (aMatchesBrand !== bMatchesBrand) return bMatchesBrand - aMatchesBrand;
        } else {
            // A7 / K4: generic first; a brand-carrying OFF twin sits in its brandless
            // twin's seat, the gapped twin behind it, every other brand after (roles
            // computed once above, before the sort).
            const aRank = brandTieRank(a.candidate, offTwinRole);
            const bRank = brandTieRank(b.candidate, offTwinRole);
            if (aRank !== bRank) return aRank - bRank;
        }

        // Tiebreaker 3: nutrition closeness — prefer candidate whose per-100g
        // calories are closest to the AI estimate. This resolves cases like
        // rice vinegar where all branded entries score identically on name
        // matching, but seasoned (45 kcal/tbsp) vs plain (0 kcal/tbsp) differ hugely.
        if (aiNutritionEstimate &&
            aiNutritionEstimate.confidence >= NUTRITION_CONFIDENCE_GATE &&
            aiNutritionEstimate.caloriesPer100g > 0) {
            const aHasNutr = a.candidate.nutrition?.per100g && a.candidate.nutrition.kcal != null;
            const bHasNutr = b.candidate.nutrition?.per100g && b.candidate.nutrition.kcal != null;
            if (aHasNutr && bHasNutr) {
                const aDev = Math.abs(a.candidate.nutrition!.kcal - aiNutritionEstimate.caloriesPer100g);
                const bDev = Math.abs(b.candidate.nutrition!.kcal - aiNutritionEstimate.caloriesPer100g);
                if (Math.abs(aDev - bDev) > 0.5) {  // Only break tie if difference is meaningful
                    return aDev - bDev;  // Lower deviation wins (sorts first)
                }
            }
        }

        // Tiebreaker 4 (s458 TB): an exact tie that nothing above settled, on a
        // request in an explicit volume unit, goes to a record that OWNS a serving
        // in that unit; the other falls to the density rung (`volume_unit`, a
        // borrowed tier) - `1 tbsp creamer` billed 7.5 g that way against its tied
        // twin's own `1 Tbsp (15 ml)`. Volume units only: for counts and containers
        // serving-richness is a SOURCE property and the same key turns into a
        // FatSecret->OFF lane preference (serving-class-keys report, A7 K2).
        // The flag is undefined outside volume requests, so this is inert there.
        const aVol = a.candidate.volumeServingMatch ? 1 : 0;
        const bVol = b.candidate.volumeServingMatch ? 1 : 0;
        if (aVol !== bVol) return bVol - aVol;

        // Final tiebreaker: sort by ID for absolute determinism
        return a.candidate.id.localeCompare(b.candidate.id);
    });

    // Pool-consensus kcal band (s453-PB, Design B). A POST-SORT SWAP, not a sort
    // partition: only when scored[0] is an OFF record whose per-100g kcal is an
    // outlier against the median of the head-noun FatSecret/FDC records, the first
    // in-band head-noun record behind it (same plausibility-floor side) takes seat 0.
    // Every other entry keeps its order and no `score` changes. Skipped on branded /
    // brand-named / cooked-grain lines, and by two guards: G (the promoted record
    // must itself clear MIN_RERANK_CONFIDENCE) and D (never promote a dry-grain
    // panel over a sub-280 kcal one). Kill-switch: RANK_POOL_BAND="0".
    let poolBandDemotedId: string | null = null;
    if (process.env.RANK_POOL_BAND !== '0'
        && !(isBranded || targetBrand || decisiveBrandActive || grainCookedPreference || scored.length < 2)) {
        // s453-PB2: a joiner (with/and/plus/&/in/on, comma, w/, +) marks a multi-food line whose head-noun guess is
        // unreliable (`coffee with half and half`, `cream in coffee`); the band skips it.
        const joinerLine = /\s(?:with|and|plus|&|in|on)\s|,|\sw\/\s|\s\+\s/.test(query.toLowerCase());
        const headPart = query.toLowerCase().split(/\s(?:with|and|plus|&)\s|,|\sw\/\s/)[0];
        const headTokens = tokenize(headPart);
        const headTok = headTokens.length > 0 ? headTokens[headTokens.length - 1] : null;
        const topEntry = scored[0];
        const topKcal = topEntry.candidate.nutrition?.kcal;
        if (headTok
            && !joinerLine
            && topEntry.candidate.source === 'openfoodfacts'
            && topEntry.candidate.nutrition?.per100g === true
            && typeof topKcal === 'number' && Number.isFinite(topKcal)) {
            const refKcals = scored
                .filter(s => (s.candidate.source === 'fatsecret' || s.candidate.source === 'fdc')
                    && s.candidate.nutrition?.per100g === true
                    && typeof s.candidate.nutrition.kcal === 'number'
                    && s.candidate.nutrition.kcal > 0
                    && tokenize(s.candidate.name).includes(headTok))
                .map(s => s.candidate.nutrition!.kcal)
                .sort((x, y) => x - y);
            if (refKcals.length >= 2) {
                const mid = refKcals.length >> 1;
                const ref = refKcals.length % 2 === 1 ? refKcals[mid] : (refKcals[mid - 1] + refKcals[mid]) / 2;
                const outlier = (k: number): boolean =>
                    (k / ref > 2 || k / ref < 0.5) && Math.abs(k - ref) > 30;
                const inBand = (c: RerankCandidate): boolean =>
                    c.nutrition?.per100g === true && Number.isFinite(c.nutrition.kcal) && !outlier(c.nutrition.kcal);
                if (outlier(topKcal)) {
                    const pIdx = scored.findIndex((s, i) => i >= 1
                        && s.plausibilityFloorHit === topEntry.plausibilityFloorHit
                        && tokenize(s.candidate.name).includes(headTok)
                        && inBand(s.candidate));
                    if (pIdx >= 1) {
                        const P = scored[pIdx];
                        let pConf = Math.min(0.5 + P.score * 0.5, 0.95);
                        if (isExactMatch(query, P.candidate.name)) pConf = Math.min(pConf + 0.1, 0.98);
                        const pKcal = P.candidate.nutrition!.kcal;
                        const guardD = topKcal < DRY_GRAIN_PANEL_MIN_KCAL_PER_100G
                            && pKcal >= DRY_GRAIN_PANEL_MIN_KCAL_PER_100G;
                        if (pConf >= MIN_RERANK_CONFIDENCE && !guardD) {
                            scored.splice(pIdx, 1);
                            scored.unshift(P);
                            poolBandDemotedId = topEntry.candidate.id;
                            logger.info('simple_rerank.pool_band_promoted', {
                                query,
                                headTok,
                                ref,
                                nRefs: refKcals.length,
                                from: topEntry.candidate.id,
                                to: P.candidate.id,
                            });
                        }
                    }
                }
            }
        }
    }

    // Per-candidate score breakdown (Bug 3 fix, Feb 2026)
    // Shows ALL score components for top candidates to aid debugging.
    // Enable: set DEBUG_RERANK_SCORES=true or pass debug option.
    if (process.env.DEBUG_RERANK_SCORES === 'true') {
        console.log(`\n  ── Rerank Scores for "${query}" (${scored.length} candidates) ──`);
        scored.slice(0, 10).forEach((s, i) => {
            // Re-compute individual score components for the breakdown
            const scoringName = normalizeCandidateNameForScoring(s.candidate.name, query);
            const exact = isExactMatch(query, scoringName) ? WEIGHTS.EXACT_MATCH : 0;
            const overlap = computeTokenOverlap(query, scoringName) * WEIGHTS.TOKEN_OVERLAP;
            const catChange = getCategoryChangePenalty(query, s.candidate.name);
            const contradiction = getAttributeContradictionPenalty(query, s.candidate.name);
            const bloat = getTokenBloatPenalty(query, s.candidate.name, isBranded);
            const phrase = getExactPhraseBoost(query, s.candidate.name);
            const modifier = getModifierMatchBoost(query, s.candidate.name);
            const coverage = getWordCoverageBonus(query, s.candidate.name);
            const apiScore = Math.min(s.candidate.score, 1) * WEIGHTS.ORIGINAL_SCORE;
            const fdcBoost = (s.candidate.source === 'fdc' && isProduceOrMeat(query)) ? 0.03 : 0;
            const fsBoost = (s.candidate.source === 'fatsecret' && (isBranded || targetBrand)) ? 0.03 : 0;
            const brand = !s.candidate.brandName ? WEIGHTS.NO_BRAND : 0;
            const nutrDev = (aiNutritionEstimate && s.candidate.nutrition?.per100g && s.candidate.nutrition.kcal != null)
                ? Math.abs(s.candidate.nutrition.kcal - aiNutritionEstimate.caloriesPer100g).toFixed(0)
                : '—';

            console.log(
                `  ${String(i + 1).padStart(3)}. ${s.candidate.name.slice(0, 45).padEnd(45)} ` +
                `total=${s.score.toFixed(3)} base=${s.baseScore.toFixed(3)} ` +
                `[exact=${exact.toFixed(2)} overlap=${overlap.toFixed(2)} api=${apiScore.toFixed(2)} ` +
                `catΔ=-${catChange.toFixed(2)} contra=-${contradiction.toFixed(2)} bloat=-${bloat.toFixed(2)} ` +
                `phrase=${phrase.toFixed(2)} mod=${modifier.toFixed(2)} cover=${coverage.toFixed(2)} ` +
                `fdc=${fdcBoost.toFixed(2)} fs=${fsBoost.toFixed(2)} brand=${brand.toFixed(2)}] ` +
                `nutr=${s.nutritionScore.toFixed(3)} nutrDev=${nutrDev} constr=-${s.constraintPenalty.toFixed(3)} ` +
                `cnt=${((s as any).countLabelBoost ?? 0).toFixed(2)} dbrand=${((s as any).decisiveBrandBoost ?? 0).toFixed(2)} ` +
                `cons=-${((s as any).consensusOutlierPenalty ?? 0).toFixed(2)} ` +
                `bvar=${((s as any).brandVariant?.adjustment ?? 0).toFixed(2)} ` +
                `floor=${s.plausibilityFloorHit ? 1 : 0} src=${s.candidate.source}`
            );
        });
        console.log();
    }

    // Scoop re-pick (s459 SCOOP-PICK): on a scoop line, a ready-to-drink winner gives its seat to a
    // powder record of the same product scored below it — a re-pick inside one product, never a
    // demotion into another food. Pool, panel and confidence guards: scoop-powder-repick.ts.
    // Kill-switch: RANK_SCOOP_POWDER="0".
    const scoopRepickIndex = findScoopPowderRepick(scored, query, rawLine);
    const scoopRepickFrom = scoopRepickIndex > 0 ? scored[0].candidate.id : null;
    if (scoopRepickIndex > 0) {
        const [repicked] = scored.splice(scoopRepickIndex, 1);
        scored.unshift(repicked);
        logger.info('simple_rerank.scoop_powder_repick', { query, rawLine, from: scoopRepickFrom, to: repicked.candidate.id });
    }

    const top = scored[0];
    // Nullable ON PURPOSE. tsconfig has `strict` but NOT `noUncheckedIndexedAccess`,
    // so `scored[1]` types as non-optional and a future `second.foo` would compile
    // clean and re-introduce the 500 this guard exists to remove. Typing it `| null`
    // makes that class unrepresentable instead of merely guarded.
    const second = scored.length > 1 ? scored[1] : null;

    // Fix 50 (Feb 2026): Compute gap against the first DISTINCT runner-up.
    // Duplicate API entries (e.g., two same-named FatSecret records with different IDs)
    // create a near-zero gap that artificially suppresses confidence.
    // We normalize names (lowercase, strip brand) to find the real competitor.
    const topNameNorm = top.candidate.name.toLowerCase().replace(/\s*\(.*\)\s*$/, '').trim();
    let effectiveRunnerUp = second;
    for (let i = 1; i < scored.length; i++) {
        const candNameNorm = scored[i].candidate.name.toLowerCase().replace(/\s*\(.*\)\s*$/, '').trim();
        if (candNameNorm !== topNameNorm) {
            effectiveRunnerUp = scored[i];
            break;
        }
    }
    // SOLE-SURVIVOR GUARD (Sep 2026). `candidates.length >= 2` is guaranteed here
    // (0 and 1 both return above), but `applyModifierConstraints()` can reject every
    // candidate BUT ONE, leaving `scored.length === 1`. The all-rejected sibling
    // (`scored.length === 0`) has the `fallbackScored` recovery above; this one had
    // none, so `scored[1]` was `undefined` and the gap read threw a TypeError ->
    // HTTP 500. Never observed on master traffic (0 hits for "reading 'score'" in the
    // box's 611 MB next-start.log, measured 2026-09-04), but the adjacent
    // `simple_rerank.all_rejected` path has fired 391 times in the same log, and any
    // change that narrows the pool re-exposes it -- PR #413 did, on
    // `pure leaf unsweetened black tea`.
    //
    // gap := 0, NOT `top.score`. `top.score` is essentially always > 0.15 for a
    // surviving candidate, so that choice would hand the NARROWEST POSSIBLE POOL --
    // one survivor of a constraint massacre -- an unconditional +0.1 and
    // `clear_winner`. The gap measures separation from a rival THAT EXISTS; with no
    // rival there is no evidence of separation, so there is no bonus to award.
    //
    // NOT justified by the all-duplicates neighbour. An earlier revision of this
    // comment claimed that when every rival normalizes to the winner's own name the
    // gap is ~0 and no bonus is granted, so a sole survivor "gets the same
    // treatment". THAT IS FALSE and was refuted by measurement on this branch: the
    // Fix-50 loop leaves `effectiveRunnerUp = second`, and that duplicate's score can
    // differ freely -- a 0.5 spread in retrieval score is a 0.225 gap, over both the
    // 0.1 bonus threshold and the 0.15 `clear_winner` threshold, measured at
    // confidence 0.9063 / reason `clear_winner`. The neighbour has no single
    // behaviour. gap := 0 is therefore STRICTLY MORE CONSERVATIVE than that
    // neighbour, which is the direction we want, but it stands on the reasoning
    // above and not on an equivalence that does not hold.
    const soleSurvivor = effectiveRunnerUp === null;
    const gap = effectiveRunnerUp === null ? 0 : top.score - effectiveRunnerUp.score;

    // Determine confidence based on score and gap
    let confidence = Math.min(0.5 + top.score * 0.5, 0.95);
    if (gap > 0.1) {
        confidence = Math.min(confidence + 0.1, 0.95);
    }

    // Determine reason
    let reason = 'simple_rerank';
    if (isExactMatch(query, top.candidate.name)) {
        reason = 'exact_match';
        confidence = Math.min(confidence + 0.1, 0.98);
    } else if (gap > 0.15) {
        reason = 'clear_winner';
    } else if (gap < 0.05) {
        reason = 'close_match';
    }

    // A cooked-partition winner's low name-match score is EXPECTED (query
    // "rice" vs "white medium-grain cooked unenriched rice") — floor its
    // confidence so the deliberate cooked preference isn't discarded by the
    // minimum-confidence rejection below and re-replaced with the dry top1.
    // Since 2026-10-27 this also covers explicit-cooked grain volume lines
    // (grainCookedPreference): `1 cup cooked oats` with the dry 389 kcal estimate read
    // 0.596 and declined; it now reads 0.771 here. Re-derive:
    // src/lib/mapping/__tests__/explicit-cooked-grain-floor.test.ts.
    if (grainCookedPreference && top.grainCookedBoost > 0) {
        confidence = Math.max(confidence, 0.75);
        reason = 'cooked_grain_preference';
    }

    // Branded-match confidence calibration (restaurant/QSR fix, Jul 2026): a
    // clean same-brand exact match is systematically under-credited by the
    // score→confidence formula — the API retrieval score saturates at
    // min(score,1)*0.45, so even an exact branded record (retrieved at s≫1)
    // tops out ~0.6 → conf ~0.73 and never clears the 0.85 cache gate. When the
    // winner is a STRONG, tight, same-brand match (brand matches, full non-brand
    // token coverage, adds no extra descriptor, no size/count/qualifier mismatch,
    // not floor-hit or consensus-demoted), lift confidence over the gate. Strict
    // by construction so it never inflates an ambiguous or specialty pick.
    // Kill-switch: RANK_BRANDED_CALIBRATION="0".
    if (brandVariantActive
        && process.env.RANK_BRANDED_CALIBRATION !== '0'
        && !top.plausibilityFloorHit
        && top.consensusOutlierPenalty === 0
        && !top.brandVariant.sizeMismatch
        && !top.brandVariant.countMismatch
        && top.brandVariant.extraQualifiers.length === 0
        && isStrongBrandedExactMatch(top.candidate, brandVariantRawText, targetBrand)) {
        const lifted = Math.max(confidence, 0.88);
        if (lifted > confidence) {
            logger.info('simple_rerank.branded_match_calibrated', {
                query,
                rawLine,
                targetBrand,
                winner: top.candidate.name,
                winnerBrand: top.candidate.brandName,
                from: confidence.toFixed(3),
                to: lifted.toFixed(3),
            });
            confidence = lifted;
            if (reason === 'simple_rerank' || reason === 'close_match') reason = 'branded_exact_match';
        }
    }

    if (decisiveBrandActive && top.decisiveBrandBoost > 0) {
        logger.info('simple_rerank.decisive_brand_winner', {
            query,
            targetBrand,
            winner: top.candidate.name,
            winnerBrand: top.candidate.brandName,
        });
    }

    // Name the shape. Renames only the un-named defaults -- the same pattern the
    // branded calibration above uses -- so a stronger reason (`exact_match`,
    // `cooked_grain_preference`, `branded_exact_match`) and every confidence
    // adjustment survive untouched. The `simple_rerank` half is defensive: with
    // gap = 0 the chain always lands on `close_match` (gap < 0.05) unless a
    // stronger reason already fired.
    if (soleSurvivor && (reason === 'simple_rerank' || reason === 'close_match')) {
        reason = 'sole_survivor';
    }
    // A scoop re-pick ALWAYS carries its own reason (confidence untouched): finalizeAndSaveResult()
    // reads it to serve the powder without writing it under the unitless key.
    if (scoopRepickFrom) {
        reason = SCOOP_POWDER_REPICK;
    }

    logger.debug('simple_rerank.result', {
        query,
        winner: top.candidate.name,
        winnerScore: top.score.toFixed(3),
        winnerBaseScore: top.baseScore.toFixed(3),
        winnerNutritionScore: top.nutritionScore.toFixed(3),
        winnerNutritionReason: top.nutritionReason,
        runnerUp: second?.candidate.name ?? null,
        runnerUpScore: second?.score.toFixed(3) ?? null,
        effectiveRunnerUp: effectiveRunnerUp?.candidate.name ?? null,
        effectiveRunnerUpScore: effectiveRunnerUp?.score.toFixed(3) ?? null,
        gap: gap.toFixed(3),
        confidence: confidence.toFixed(2),
        reason,
        winnerPlausibilityFloorHit: top.plausibilityFloorHit,
    });

    // LOG-ONLY (2026-09-11): the scored pool, keyed by foodId. Built once here
    // and handed to both returns below, so the two arrays are identical on a
    // gate refusal and on a win — only `winner` and `reason` differ.
    // A non-finite score would serialize to `null`, which this log reserves for
    // "no score exists" — two different facts under one value. Coerce explicitly
    // so a NaN is visibly a NaN rather than silently a short-circuit.
    const fin = (n: number): number | null => (Number.isFinite(n) ? n : null);
    const rerankPool: RerankScoredCandidate[] = scored.map(sc => ({
        foodId: sc.candidate.id,
        score: fin(sc.score) as number,
        baseScore: fin(sc.baseScore) as number,
        nutritionScore: fin(sc.nutritionScore) as number,
        plausibilityFloorHit: sc.plausibilityFloorHit,
        ...(sc.candidate.id === poolBandDemotedId ? { poolBandDemoted: true as const } : {}),
    }));
    const buildOutcome = (returnedWinner: string | null, outcomeReason: string): RerankOutcome => ({
        winner: returnedWinner,
        winnerId: top.candidate.id,
        winnerScore: fin(top.score),
        winnerBaseScore: fin(top.baseScore),
        winnerNutritionScore: fin(top.nutritionScore),
        runnerUp: second?.candidate.id ?? null,
        runnerUpScore: second ? fin(second.score) : null,
        effectiveRunnerUp: effectiveRunnerUp?.candidate.id ?? null,
        effectiveRunnerUpScore: effectiveRunnerUp ? fin(effectiveRunnerUp.score) : null,
        gap: fin(gap),
        confidence,
        reason: outcomeReason,
        // `reason` is what the function returns; this is what the reranker
        // decided before the gate. They differ on exactly the refusal rows.
        rerankReason: reason,
        candidateCount: candidates.length,
        scoredCount: scored.length,
        brandSpelling,
    });

    // Emitted AFTER the gate is known, never before it. An earlier revision logged
    // this above the gate, so the line reported `reason: sole_survivor` on rows the
    // function then returned as `confidence_below_threshold` with a null winner --
    // it over-counted wins and hid the very safety property it was offered as
    // evidence for. `warn` is deliberate: the box runs LOG_LEVEL=warn, so
    // `logger.info` would be invisible there, and the adjacent
    // `simple_rerank.all_rejected` sets the precedent at the same level.
    if (soleSurvivor) {
        logger.warn('simple_rerank.sole_survivor', {
            query,
            rawLine,
            winner: top.candidate.name,
            candidateCount: candidates.length,
            confidence: confidence.toFixed(3),
            reason,
            rejectedByConfidenceGate: confidence < MIN_RERANK_CONFIDENCE,
        });
    }

    if (confidence < MIN_RERANK_CONFIDENCE) {
        logger.info('simple_rerank.winner_rejected', {
            winner: top.candidate.name,
            confidence: confidence.toFixed(3),
            threshold: MIN_RERANK_CONFIDENCE,
            reason: 'confidence_below_threshold'
        });
        return {
            winner: null,
            confidence,
            reason: 'confidence_below_threshold',
            sortedCandidates: scored.map(s => s.candidate),
            rerankOutcome: buildOutcome(null, 'confidence_below_threshold'),
            rerankPool,
        };
    }

    return {
        winner: top.candidate,
        confidence,
        reason,
        sortedCandidates: scored.map(s => s.candidate),
        rerankOutcome: buildOutcome(top.candidate.id, reason),
        rerankPool,
    };
}

/**
 * Convert UnifiedCandidate to RerankCandidate format.
 * Helper for integrating with existing pipeline.
 */
export function toRerankCandidate(candidate: {
    id: string;
    name: string;
    brandName?: string | null;
    foodType?: string | null;
    score: number;
    source: 'fatsecret' | 'fdc' | 'cache' | 'openfoodfacts' | 'ai_generated';
    nutrition?: {
        kcal: number;
        protein: number;
        carbs: number;
        fat: number;
        per100g: boolean;
    };
    countLabelMatch?: boolean;
    servingLabelMatch?: boolean;
    volumeServingMatch?: boolean;
}): RerankCandidate {
    // Some FDC entries have doubled descriptions (a known FDC data quality issue).
    // e.g. "peeled plum tomatoes peeled plum tomatoes" → "peeled plum tomatoes"
    // Deduplicating prevents the token bloat penalty from unfairly hurting these entries.
    let name = candidate.name;
    if (candidate.source === 'fdc') {
        const half = Math.floor(name.length / 2);
        const firstHalf = name.slice(0, half).trim();
        const secondHalf = name.slice(half).trim();
        if (firstHalf && firstHalf === secondHalf) {
            name = firstHalf;
        }
    }

    return {
        id: candidate.id,
        name,
        brandName: candidate.brandName || undefined,
        foodType: candidate.foodType || undefined,
        score: candidate.score,
        source: candidate.source,
        nutrition: candidate.nutrition,
        countLabelMatch: candidate.countLabelMatch,
        servingLabelMatch: candidate.servingLabelMatch,
        volumeServingMatch: candidate.volumeServingMatch,
    };
}
