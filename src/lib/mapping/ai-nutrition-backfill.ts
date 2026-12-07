/**
 * AI Nutrition Backfill
 * 
 * Last-resort module: when the mapping pipeline exhausts all search + fallback
 * strategies and cannot find a suitable match, this generates nutritional data
 * from a capable LLM.
 * 
 * Features:
 * - Atwater equation validation (protein*4 + carbs*4 + fat*9 ≈ reported calories)
 * - Sanity bounds on all macro values
 * - Caching via AiGeneratedFood table (case-folded ingredient name as key)
 * - Serving estimation for common units (cup, tbsp, packet, etc.)
 * - Base food context passing from failed candidates
 * 
 * @module ai-nutrition-backfill
 */

import { prisma } from '../db';
import { logger } from '../logger';
import { callStructuredLlm } from '../ai/structured-client';
import { AI_NUTRITION_BACKFILL_ENABLED } from './config';
import type { UnifiedCandidate } from './gather-candidates';
import { extractModifierConstraints } from './modifier-constraints';
import { FS_IDS_ONLY_TEXT, isFatSecretId } from './fatsecret-log-redaction';

// ============================================================
// Types
// ============================================================

export interface AiNutritionResult {
    status: 'success';
    foodId: string;
    displayName: string;
    caloriesPer100g: number;
    proteinPer100g: number;
    carbsPer100g: number;
    fatPer100g: number;
    fiberPer100g: number;
    sugarPer100g: number;
    sodiumMgPer100g: number;
    saturatedFatPer100g: number;
    cholesterolMgPer100g: number;
    confidence: number;
    notes: string;
    model: string;
    cached: boolean;
}

export interface AiNutritionError {
    status: 'error';
    reason: string;
}

export type AiNutritionOutcome = AiNutritionResult | AiNutritionError;

export interface BaseFoodContext {
    /** The reference candidate's prefixed id (`fs_…`, `off_…`, `fdc_…`), when known. */
    id?: string;
    name: string;
    source: 'fatsecret' | 'fdc' | 'cache' | 'openfoodfacts' | 'ai_generated';
    kcalPer100g?: number;
    proteinPer100g?: number;
    carbsPer100g?: number;
    fatPer100g?: number;
}

export interface AiNutritionOptions {
    rawLine?: string;
    baseFoodContext?: BaseFoodContext;
    /**
     * REQUIRED. The caller's LLM allowance for this unit of work. Required on
     * purpose: it is the migration guard. `npx tsc --noEmit` fails on any call
     * site that has not made an explicit decision about who owns the spend,
     * which is what a silently-defaulted flag could never give us.
     */
    budget: AiNutritionBudget;
}

// ============================================================
// Spend budget (replaces the old module-scope batchCallCount)
// ============================================================

/**
 * A caller-owned allowance of real LLM nutrition calls.
 *
 * This deliberately has NO module-scope backing. The previous design was a
 * `let batchCallCount = 0` at module scope with no reachable reset: in a
 * long-lived Next.js server it latched for the life of the process, so once a
 * warm run had spent the allowance the live API refused nutrition backfill
 * forever — including free exact-match cache hits (see `requestAiNutrition`,
 * which now checks the cache BEFORE the budget). Do not reintroduce a
 * process-level ceiling "as a backstop": that is the incident.
 *
 * Lifetime is whatever the caller gives it — one HTTP request, one batch run.
 * The object identity is the contract: passing the SAME object to every query
 * in a run is what bounds that run.
 *
 * TWO POOLS, not one. Callers construct two of these and must not cross them:
 *   - LAST RESORT (`MapIngredientOptions.aiNutritionBudget`) — spent when
 *     nothing matched. Exhaustion degrades a line that had no answer.
 *   - HYDRATION (`MapIngredientOptions.aiHydrationBudget`) — spent by
 *     `buildOffResult()` on a candidate that already won retrieval. Exhaustion
 *     DELETES that candidate, so the pipeline caches a different record; on a
 *     shared pool that made cache identity a function of concurrent traffic.
 * The type is shared because the SPEND mechanism is identical; the separation
 * is in who owns which object, which is why this stays a plain caller-owned
 * struct with no module-scope backing.
 */
export interface AiNutritionBudget {
    /** Calls still available. Decremented immediately before each LLM call. */
    remaining: number;
    /** Calls consumed, for reporting. */
    spent: number;
}

/**
 * Fails CLOSED on a non-finite input. Both live producers of `max` are
 * `Number.parseInt(...)` on operator-supplied text — `AI_NUTRITION_MAX_PER_REQUEST`
 * / `AI_NUTRITION_MAX_PER_BATCH` in ./config and `--nutrition-budget` in
 * scripts/warm-names.ts — and `parseInt` yields NaN for '' or 'unlimited'.
 * `Math.max(0, NaN)` is NaN and `NaN <= 0` is false, so an unsanitised NaN would
 * make the exhaustion guard in `requestAiNutrition()` unreachable and turn a
 * typo'd env var into an UNBOUNDED LLM allowance — the opposite of the
 * documented "set to 0 to fail the live path closed". Floor to an integer too,
 * so a fractional budget cannot decrement past the guard.
 */
export function createAiNutritionBudget(max: number): AiNutritionBudget {
    const remaining = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 0;
    if (!Number.isFinite(max)) {
        logger.warn('ai_nutrition.budget_non_finite', { max: String(max), appliedRemaining: 0 });
    }
    return { remaining, spent: 0 };
}

// ============================================================
// JSON Schema for LLM response
// ============================================================

export const NUTRITION_RESPONSE_SCHEMA = {
    name: 'ai_nutrition_estimate',
    strict: true,
    schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
            displayName: {
                type: 'string',
                description: 'Human-readable food name (e.g., "Gluten-Free Salad Seasoning")',
            },
            caloriesPer100g: { type: 'number', description: 'Calories (kcal) per 100g' },
            proteinPer100g: { type: 'number', description: 'Protein (g) per 100g' },
            carbsPer100g: { type: 'number', description: 'Total carbohydrates (g) per 100g' },
            fatPer100g: { type: 'number', description: 'Total fat (g) per 100g' },
            fiberPer100g: { type: 'number', description: 'Dietary fiber (g) per 100g' },
            sugarPer100g: { type: 'number', description: 'Total sugars (g) per 100g' },
            sodiumMgPer100g: { type: 'number', description: 'Sodium (mg) per 100g' },
            saturatedFatPer100g: { type: 'number', description: 'Saturated fat (g) per 100g' },
            cholesterolMgPer100g: { type: 'number', description: 'Cholesterol (mg) per 100g' },
            confidence: {
                type: 'number',
                description: 'Your confidence in this data (0-1). Use 0.9+ only for well-known foods.',
            },
            notes: {
                type: 'string',
                description: 'Any caveats about the data (e.g., "varies by brand", "estimated from similar products")',
            },
            gramsPerCup: {
                type: ['number', 'null'],
                description: 'Estimated grams per 1 cup (240ml) for this food, or null if not applicable',
            },
            gramsPerTbsp: {
                type: ['number', 'null'],
                description: 'Estimated grams per 1 tablespoon (15ml), or null if not applicable',
            },
            gramsPerTsp: {
                type: ['number', 'null'],
                description: 'Estimated grams per 1 teaspoon (5ml), or null if not applicable',
            },
            gramsPerPiece: {
                type: ['number', 'null'],
                description: 'Estimated grams per typical piece/unit/packet, or null if not applicable',
            },
        },
        required: [
            'displayName', 'caloriesPer100g', 'proteinPer100g', 'carbsPer100g',
            'fatPer100g', 'fiberPer100g', 'sugarPer100g', 'sodiumMgPer100g',
            'saturatedFatPer100g', 'cholesterolMgPer100g', 'confidence', 'notes',
            'gramsPerCup', 'gramsPerTbsp', 'gramsPerTsp', 'gramsPerPiece',
        ],
    },
};

// ============================================================
// System Prompt
// ============================================================

const SYSTEM_PROMPT = [
    'You are a certified nutritionist with expertise in food composition databases.',
    'You have extensive knowledge of USDA FoodData Central, nutrition labels, and food science.',
    'Your goal is to provide accurate nutritional data per 100g for food items.',
    '',
    'Rules:',
    '- All values must be per 100g of the RAW/UNCOOKED form unless the food is always consumed cooked (e.g., bread, pasta).',
    '- Use realistic values based on known foods. Do NOT make up unrealistic numbers.',
    '- Calories should approximately follow the Atwater equation: calories ≈ protein*4 + carbs*4 + fat*9.',
    '- If the food is a dietary variant (fat-free, low-fat, reduced-fat, skim, light, lite, sugar-free), you MUST dramatically adjust macros accordingly from the base food. Example: For low-fat/fat-free, fatPer100g MUST be strictly reduced.',
    '- For serving size estimates, use standard US measuring cups (240ml) and tablespoons (15ml).',
    '- If the food is a commonly counted discrete item (e.g., pepper, cracker, slice, clove, berry), you MUST provide a realistic gramsPerPiece estimate.',
    '- Confidence should be 0.9+ for well-known generic foods, 0.6-0.8 for variants/brands, <0.6 for obscure items.',
].join('\n');

// ============================================================
// Prompt Builder
// ============================================================

function buildUserPrompt(ingredientName: string, baseFoodContext?: BaseFoodContext): string {
    const lines: string[] = [
        `Generate nutritional data per 100g for: "${ingredientName}"`,
    ];

    if (baseFoodContext && baseFoodContext.kcalPer100g != null) {
        lines.push('');
        lines.push(`Reference food (closest API match): "${baseFoodContext.name}" [source: ${baseFoodContext.source}]`);
        lines.push(`  - Calories: ${baseFoodContext.kcalPer100g.toFixed(0)} kcal/100g`);
        if (baseFoodContext.proteinPer100g != null) lines.push(`  - Protein: ${baseFoodContext.proteinPer100g.toFixed(1)}g/100g`);
        if (baseFoodContext.carbsPer100g != null) lines.push(`  - Carbs: ${baseFoodContext.carbsPer100g.toFixed(1)}g/100g`);
        if (baseFoodContext.fatPer100g != null) lines.push(`  - Fat: ${baseFoodContext.fatPer100g.toFixed(1)}g/100g`);
        lines.push('Use this as a starting point and adjust for the actual ingredient.');
    }

    const constraints = extractModifierConstraints(ingredientName);
    
    // Identify if the user strictly demanded something that contradicts a standard base food
    let modifierAlert = '';
    const isFatFree = constraints.requiredTokens.some(t => ['fat free', 'nonfat', 'skim', 'zero fat', '0%'].includes(t));
    const isLowFat = constraints.requiredTokens.some(t => ['reduced fat', 'low fat', 'lowfat', 'light', 'lite', '2%', '1%'].includes(t));
    const isSugarFree = constraints.requiredTokens.some(t => ['unsweetened', 'no sugar', 'sugar free', 'zero sugar'].includes(t));
    const isLean = constraints.requiredTokens.some(t => ['lean', 'extra lean', '9', '8'].some(l => t.includes(l)));

    if (isFatFree) {
        modifierAlert = 'FAT FREE or NONFAT. You MUST aggressively lower the fat to ~0g and scale down calories from the reference food.';
    } else if (isLowFat) {
        modifierAlert = 'LOW FAT or LIGHT. You MUST significantly lower the fat and calories from the reference food.';
    } else if (isSugarFree) {
        modifierAlert = 'SUGAR FREE or UNSWEETENED. You MUST drop the sugar to ~0g and lower carbs/calories accordingly compared to the reference.';
    } else if (isLean) {
        modifierAlert = 'LEAN. Reduce fat and calories appropriately compared to the generic reference food.';
    }

    if (modifierAlert) {
        lines.push('');
        lines.push(`CRITICAL CONSTRAINT: The target food is ${modifierAlert}`);
        lines.push(`Do NOT blindly copy the reference food's macros. Adjust them strictly to honor this constraint.`);
    }

    lines.push('');
    lines.push('Also estimate serving weights (grams per cup, tbsp, tsp, piece) if applicable.');

    return lines.join('\n');
}

// ============================================================
// Validation
// ============================================================

interface ValidationResult {
    valid: boolean;
    reason?: string;
}

/**
 * Validate AI nutrition response with Atwater equation check and sanity bounds.
 */
function validateNutrition(data: Record<string, unknown>): ValidationResult {
    const cal = data.caloriesPer100g as number;
    const protein = data.proteinPer100g as number;
    const carbs = data.carbsPer100g as number;
    const fat = data.fatPer100g as number;

    // Sanity bounds
    if (cal < 0 || cal > 900) return { valid: false, reason: `calories out of range: ${cal}` };
    if (protein < 0 || protein > 100) return { valid: false, reason: `protein out of range: ${protein}` };
    if (carbs < 0 || carbs > 100) return { valid: false, reason: `carbs out of range: ${carbs}` };
    if (fat < 0 || fat > 100) return { valid: false, reason: `fat out of range: ${fat}` };

    // Atwater equation: calories ≈ protein*4 + carbs*4 + fat*9
    // Allow 25% tolerance
    const atwaterCalories = protein * 4 + carbs * 4 + fat * 9;
    if (cal > 0 && atwaterCalories > 0) {
        const ratio = cal / atwaterCalories;
        if (ratio < 0.75 || ratio > 1.25) {
            return {
                valid: false,
                reason: `Atwater mismatch: reported ${cal.toFixed(0)} kcal vs computed ${atwaterCalories.toFixed(0)} kcal (ratio: ${ratio.toFixed(2)})`,
            };
        }
    }

    // Confidence check
    const confidence = data.confidence as number;
    if (confidence < 0 || confidence > 1) return { valid: false, reason: `confidence out of range: ${confidence}` };

    // Macros shouldn't exceed 100g total per 100g food
    const totalMacros = protein + carbs + fat;
    if (totalMacros > 105) {
        return { valid: false, reason: `total macros exceed 100g: P${protein} + C${carbs} + F${fat} = ${totalMacros.toFixed(1)}g` };
    }

    return { valid: true };
}

// ============================================================
// Cache Operations
// ============================================================

type AiFoodRow = NonNullable<Awaited<ReturnType<typeof prisma.aiGeneratedFood.findUnique>>>;

/**
 * The cache key for an AI-nutrition row: trimmed, lower-cased, whitespace
 * collapsed. `AiGeneratedFood.ingredientName` is @unique and case-sensitive, so
 * the same food reached the cache under two casings (mapper `normalizedName`
 * vs the record's display case) and produced case-only duplicate rows.
 */
export function aiNutritionKey(name: string): string {
    return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Find the reusable AI row for a folded key. Raw tagged-template SQL (values are
 * parameterised) rather than Prisma `mode: 'insensitive'`, which may compile to
 * an unescaped ILIKE where `2% milk` would be a wildcard.
 *
 * ATTRIBUTION BOUNDARY: import rows (`fatsecret-live-import`) and `fs_`-id seed
 * shells are NOT AI estimates and must never be returned as one. Both measured
 * 0 rows on the box 2026-10-16, so these exclusions are guards, inert today.
 */
async function findReusableRow(key: string): Promise<AiFoodRow | null> {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "AiGeneratedFood"
        WHERE lower("ingredientName") = ${key}
          AND "aiModel" <> 'fatsecret-live-import'
          AND id NOT LIKE 'fs\\_%'
        ORDER BY "useCount" DESC, "createdAt" ASC
        LIMIT 1`;
    return rows[0] ? prisma.aiGeneratedFood.findUnique({ where: { id: rows[0].id } }) : null;
}

function rowToCachedResult(row: AiFoodRow): AiNutritionResult {
    return {
        status: 'success',
        foodId: row.id,
        displayName: row.displayName,
        caloriesPer100g: row.caloriesPer100g,
        proteinPer100g: row.proteinPer100g,
        carbsPer100g: row.carbsPer100g,
        fatPer100g: row.fatPer100g,
        fiberPer100g: row.fiberPer100g ?? 0,
        sugarPer100g: row.sugarPer100g ?? 0,
        sodiumMgPer100g: row.sodiumMgPer100g ?? 0,
        saturatedFatPer100g: row.saturatedFatPer100g ?? 0,
        cholesterolMgPer100g: row.cholesterolMgPer100g ?? 0,
        confidence: row.aiConfidence,
        notes: row.aiNotes ?? '',
        model: row.aiModel,
        cached: true,
    };
}

/**
 * Check if we have cached AI nutrition data for this ingredient (case-folded).
 */
export async function getCachedAiNutrition(normalizedName: string): Promise<AiNutritionResult | null> {
    try {
        const cached = await findReusableRow(aiNutritionKey(normalizedName));

        if (!cached) return null;

        // Increment use count (fire-and-forget)
        prisma.aiGeneratedFood.update({
            where: { id: cached.id },
            data: { useCount: { increment: 1 } },
        }).catch(() => { /* ignore */ });

        return rowToCachedResult(cached);
    } catch (err) {
        logger.warn('ai_nutrition.cache_lookup_failed', { normalizedName, error: (err as Error).message });
        return null;
    }
}

/**
 * Save AI nutrition result to the database.
 */
async function saveAiNutrition(
    normalizedName: string,
    rawLine: string | undefined,
    data: Record<string, unknown>,
    model: string,
    baseFoodContext?: BaseFoodContext,
): Promise<{ foodId: string; reused?: AiFoodRow }> {
    const key = aiNutritionKey(normalizedName);
    const fsBase = baseFoodContext?.source === 'fatsecret' || isFatSecretId(baseFoodContext?.id);
    // CREATE only, never upsert: an upsert UPDATE branch overwrote nutrition AND
    // aiModel of whatever row held the key (including an attributed one).
    let record: { id: string };
    try {
        record = await prisma.aiGeneratedFood.create({
        data: {
            ingredientName: key,
            rawLine: rawLine ?? null,
            displayName: data.displayName as string,
            caloriesPer100g: data.caloriesPer100g as number,
            proteinPer100g: data.proteinPer100g as number,
            carbsPer100g: data.carbsPer100g as number,
            fatPer100g: data.fatPer100g as number,
            fiberPer100g: data.fiberPer100g as number,
            sugarPer100g: data.sugarPer100g as number,
            sodiumMgPer100g: data.sodiumMgPer100g as number,
            saturatedFatPer100g: data.saturatedFatPer100g as number,
            cholesterolMgPer100g: data.cholesterolMgPer100g as number,
            aiConfidence: data.confidence as number,
            aiModel: model,
            // FatSecret is ids only (s481 B1a-VERDICTS): a FatSecret reference food is
            // stored as its id, and the model's notes (which can quote its name) as
            // FS_IDS_ONLY_TEXT. The prompt and the estimate are unchanged; nothing reads
            // either column to decide anything.
            aiNotes: fsBase ? FS_IDS_ONLY_TEXT : (data.notes as string) || null,
            baseFoodName: fsBase
                ? (isFatSecretId(baseFoodContext?.id) ? baseFoodContext.id : null)
                : baseFoodContext?.name ?? null,
            baseFoodSource: baseFoodContext?.source ?? null,
        },
        });
    } catch (err) {
        if ((err as { code?: string }).code !== 'P2002') throw err;
        // Lost a race (or a differently-cased row holds the key): reuse THAT row's
        // numbers and write no servings for it.
        const existing = await findReusableRow(key);
        if (existing) return { foodId: existing.id, reused: existing };
        throw new Error('ai_nutrition_key_held_by_attributed_row');
    }

    // Save serving estimates if provided
    const servingEntries: Array<{ label: string; grams: number; volumeMl: number | null }> = [];

    if (typeof data.gramsPerCup === 'number' && data.gramsPerCup > 0) {
        servingEntries.push({ label: 'cup', grams: data.gramsPerCup, volumeMl: 240 });
    }
    if (typeof data.gramsPerTbsp === 'number' && data.gramsPerTbsp > 0) {
        servingEntries.push({ label: 'tbsp', grams: data.gramsPerTbsp, volumeMl: 15 });
    }
    if (typeof data.gramsPerTsp === 'number' && data.gramsPerTsp > 0) {
        servingEntries.push({ label: 'tsp', grams: data.gramsPerTsp, volumeMl: 5 });
    }
    if (typeof data.gramsPerPiece === 'number' && data.gramsPerPiece > 0) {
        servingEntries.push({ label: 'piece', grams: data.gramsPerPiece, volumeMl: null });
    }

    // Also add a 100g reference serving
    servingEntries.push({ label: 'g', grams: 100, volumeMl: null });

    for (const entry of servingEntries) {
        await prisma.aiGeneratedServing.upsert({
            where: {
                foodId_label: { foodId: record.id, label: entry.label },
            },
            create: {
                foodId: record.id,
                label: entry.label,
                grams: entry.grams,
                volumeMl: entry.volumeMl,
                aiConfidence: data.confidence as number,
                aiNotes: null,
            },
            update: {
                grams: entry.grams,
                volumeMl: entry.volumeMl,
                aiConfidence: data.confidence as number,
            },
        });
    }

    return { foodId: record.id };
}

// ============================================================
// Base Food Context Builder
// ============================================================

/**
 * Extract base food context from failed pipeline candidates.
 * Uses the top candidate (pre-filter) as reference for the AI.
 */
export function extractBaseFoodContext(
    allCandidates: UnifiedCandidate[],
): BaseFoodContext | undefined {
    if (allCandidates.length === 0) return undefined;

    // Take the top candidate by score
    const top = allCandidates.reduce((best, c) => c.score > best.score ? c : best, allCandidates[0]);

    if (!top.nutrition) return undefined;

    return {
        id: top.id,
        name: top.name,
        source: top.source,
        kcalPer100g: top.nutrition.kcal,
        proteinPer100g: top.nutrition.protein,
        carbsPer100g: top.nutrition.carbs,
        fatPer100g: top.nutrition.fat,
    };
}

// ============================================================
// Main Entry Point
// ============================================================

/**
 * Generate AI nutrition data for an ingredient that couldn't be found via API.
 * 
 * Checks cache first, then calls the LLM. Validates results with Atwater equation
 * and sanity bounds. Saves to AiGeneratedFood + AiGeneratedServing tables.
 * 
 * @param normalizedName - The normalized ingredient name (used as cache key)
 * @param options - Additional context (raw line, base food) plus the REQUIRED spend budget
 * @returns Nutrition result or error
 */
export async function requestAiNutrition(
    normalizedName: string,
    options: AiNutritionOptions,
): Promise<AiNutritionOutcome> {
    // Check feature flag
    if (!AI_NUTRITION_BACKFILL_ENABLED) {
        return { status: 'error', reason: 'ai_nutrition_backfill_disabled' };
    }

    // Cache FIRST, budget second. A case-folded hit costs one raw lower() scan
    // (251 rows, 2026-10-16) and no LLM call, so refusing it can only destroy nutrition for
    // free: that ordering is what slid golden case n-cook-06 ("1 cup cooked
    // oats") from kcal100=361 to 0 after a warm run had exhausted the old
    // process-lifetime cap. A budget bounds SPEND; it must never bound reads.
    const cached = await getCachedAiNutrition(normalizedName);
    if (cached) {
        logger.info('ai_nutrition.cache_hit', { normalizedName, foodId: cached.foodId });
        return cached;
    }

    // Budget check — an ordinary AiNutritionError, not a throw: every caller
    // already handles `status === 'error'` by degrading the line.
    // Written as `!(remaining > 0)`, NOT `remaining <= 0`: the two differ on NaN,
    // where `<=` is false and would wave the call through unbounded. Budgets are
    // sanitised in createAiNutritionBudget(), but a budget object is a plain
    // caller-owned struct — this is the fail-closed form at the point of spend.
    if (!(options.budget.remaining > 0)) {
        logger.audit('ai_nutrition.budget_exhausted', {
            normalizedName,
            spent: options.budget.spent,
        });
        return { status: 'error', reason: 'nutrition_budget_exhausted' };
    }

    // Call LLM
    logger.info('ai_nutrition.calling_llm', { normalizedName, hasBaseFoodContext: !!options.baseFoodContext });

    const userPrompt = buildUserPrompt(normalizedName, options.baseFoodContext);

    // Decrement BEFORE the call, never after. `callStructuredLlm` retries
    // internally and can throw; charging only successful returns would let a
    // provider outage become an unbounded retry storm the budget cannot see.
    options.budget.remaining--;
    options.budget.spent++;

    const result = await callStructuredLlm({
        schema: NUTRITION_RESPONSE_SCHEMA,
        systemPrompt: SYSTEM_PROMPT,
        userPrompt,
        purpose: 'nutrition',
    });

    if (result.status === 'error') {
        logger.warn('ai_nutrition.llm_failed', { normalizedName, error: result.error });
        return { status: 'error', reason: result.error ?? 'llm_call_failed' };
    }

    const data = result.content;
    if (!data) {
        return { status: 'error', reason: 'empty_llm_response' };
    }

    // Validate the response
    const validation = validateNutrition(data);
    if (!validation.valid) {
        logger.warn('ai_nutrition.validation_failed', {
            normalizedName,
            reason: validation.reason,
            data,
        });
        return { status: 'error', reason: `validation_failed: ${validation.reason}` };
    }

    // Save to database
    try {
        const saved = await saveAiNutrition(
            normalizedName,
            options.rawLine,
            data,
            result.model,
            options.baseFoodContext,
        );
        if (saved.reused) {
            logger.info('ai_nutrition.save_reused_existing_row', { normalizedName, foodId: saved.foodId });
            return rowToCachedResult(saved.reused);
        }
        const foodId = saved.foodId;

        logger.info('ai_nutrition.success', {
            normalizedName,
            foodId,
            calories: data.caloriesPer100g,
            confidence: data.confidence,
            model: result.model,
        });

        return {
            status: 'success',
            foodId,
            displayName: data.displayName as string,
            caloriesPer100g: data.caloriesPer100g as number,
            proteinPer100g: data.proteinPer100g as number,
            carbsPer100g: data.carbsPer100g as number,
            fatPer100g: data.fatPer100g as number,
            fiberPer100g: (data.fiberPer100g as number) ?? 0,
            sugarPer100g: (data.sugarPer100g as number) ?? 0,
            sodiumMgPer100g: (data.sodiumMgPer100g as number) ?? 0,
            saturatedFatPer100g: (data.saturatedFatPer100g as number) ?? 0,
            cholesterolMgPer100g: (data.cholesterolMgPer100g as number) ?? 0,
            confidence: data.confidence as number,
            notes: (data.notes as string) ?? '',
            model: result.model,
            cached: false,
        };
    } catch (err) {
        logger.error('ai_nutrition.save_failed', { normalizedName, error: (err as Error).message });
        return { status: 'error', reason: `save_failed: ${(err as Error).message}` };
    }
}

// ============================================================
// Serving Lookup
// ============================================================

/** Standard volume units → ml mapping */
const UNIT_TO_ML: Record<string, number> = {
    cup: 240, cups: 240,
    tbsp: 15, tablespoon: 15, tablespoons: 15,
    tsp: 5, teaspoon: 5, teaspoons: 5,
    ml: 1, milliliter: 1, milliliters: 1,
    'fl oz': 30, floz: 30,
    l: 1000, liter: 1000, liters: 1000,
};
Object.setPrototypeOf(UNIT_TO_ML, null); // s483 PROTO-KEY: a user word never reads an inherited key

/** Count-based unit aliases → canonical label */
const COUNT_ALIASES: Record<string, string> = {
    piece: 'piece', pieces: 'piece', pc: 'piece', pcs: 'piece',
    packet: 'piece', packets: 'piece', sachet: 'piece',
    slice: 'piece', slices: 'piece',
    item: 'piece', items: 'piece',
    each: 'piece', ea: 'piece',
    serving: 'piece', servings: 'piece',
};
Object.setPrototypeOf(COUNT_ALIASES, null); // s483 PROTO-KEY: a user word never reads an inherited key

/**
 * Look up the grams for a serving unit from AiGeneratedServing.
 * Falls back to density estimation for volume units without explicit serving data.
 */
export async function getAiServingGrams(
    foodId: string,
    unit: string,
    qty: number,
): Promise<{ grams: number; servingLabel: string } | null> {
    const unitLower = unit.toLowerCase().trim();

    // Check for weight units first
    if (unitLower === 'g' || unitLower === 'gram' || unitLower === 'grams') {
        return { grams: qty, servingLabel: `${qty} g` };
    }
    if (unitLower === 'oz' || unitLower === 'ounce' || unitLower === 'ounces') {
        return { grams: qty * 28.3495, servingLabel: `${qty} oz` };
    }
    if (unitLower === 'lb' || unitLower === 'lbs' || unitLower === 'pound' || unitLower === 'pounds') {
        return { grams: qty * 453.592, servingLabel: `${qty} lb` };
    }
    if (unitLower === 'kg' || unitLower === 'kilogram' || unitLower === 'kilograms') {
        return { grams: qty * 1000, servingLabel: `${qty} kg` };
    }

    // Try direct DB lookup for volume/count labels
    const canonicalLabel = COUNT_ALIASES[unitLower] || unitLower;

    // Try exact match first, then canonical alias
    const labelsToTry = [unitLower, canonicalLabel];
    if (unitLower.endsWith('s') && unitLower.length > 2) {
        labelsToTry.push(unitLower.slice(0, -1)); // singular form
    }

    for (const label of [...new Set(labelsToTry)]) {
        const serving = await prisma.aiGeneratedServing.findUnique({
            where: { foodId_label: { foodId, label } },
        });
        if (serving) {
            return {
                grams: serving.grams * qty,
                servingLabel: `${qty} ${unit}`,
            };
        }
    }

    // Fallback: if this is a known volume unit, estimate from cup serving
    const volumeMl = UNIT_TO_ML[unitLower];
    if (volumeMl) {
        const cupServing = await prisma.aiGeneratedServing.findUnique({
            where: { foodId_label: { foodId, label: 'cup' } },
        });
        if (cupServing && cupServing.grams > 0) {
            // Derive from cup density:  grams = (volumeMl / 240) * gramsPerCup * qty
            const gramsPerMl = cupServing.grams / 240;
            return {
                grams: gramsPerMl * volumeMl * qty,
                servingLabel: `${qty} ${unit}`,
            };
        }
    }

    // Last fallback: 100g reference
    const gramServing = await prisma.aiGeneratedServing.findUnique({
        where: { foodId_label: { foodId, label: 'g' } },
    });
    if (gramServing) {
        // Use 100g as fallback (qty 1 = 100g)
        return { grams: 100 * qty, servingLabel: `${qty} × 100g` };
    }

    return null;
}
