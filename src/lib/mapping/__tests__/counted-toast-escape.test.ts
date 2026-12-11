/**
 * Counted-toast escape (s490 TOAST-KEY) — pins for counted-toast-escape.ts and its three
 * wirings in map-ingredient-with-fallback.ts:
 *   - a counted `pan tostado` line escapes the shared row at BOTH cache layers, whatever the
 *     row's lane, and is served the cold pick;
 *   - it is never written back, with or without a row at the key: funnel
 *     `save_rejected:counted_toast`, saveValidatedMapping never called;
 *   - the bare line keeps its cache hit and its save, and a human-triage row does not exempt
 *     the counted line.
 * The FatSecret-shaped row uses an INVENTED id and name (FATSECRET CONTENT GUARD).
 * Mock preamble copied from scoop-liquid-escape.test.ts.
 */

const mockOffFindUnique = jest.fn();
const mockFsFindUnique = jest.fn();
const mockGatherCandidates = jest.fn();
const mockSimpleRerank = jest.fn();
const mockHydrateAndSelectServing = jest.fn();

// Generic prisma stub: every model answers "nothing found" for any verb, with
// offFood.findUnique controllable per test (it is what the escape-evaluation
// chains read to decide corrupt_record / nutrition_invalid). The Proxy shape
// exists because enumerating models by hand has previously made a sibling file
// die deep in the cascade on an unmocked serving-store model
// (map-ingredient-with-fallback.test.ts's own header warns about this).
jest.mock('../../db', () => {
    const emptyFor = (verb: string) =>
        jest.fn().mockResolvedValue(verb.startsWith('findMany') ? [] : null);
    const genericModel = new Proxy({}, { get: (_t, verb) => emptyFor(String(verb)) });
    return {
        prisma: new Proxy({}, {
            get: (_t, prop) => {
                const name = String(prop);
                if (name === 'offFood') {
                    return {
                        findUnique: (...a: unknown[]) => mockOffFindUnique(...a),
                        findMany: jest.fn().mockResolvedValue([]),
                    };
                }
                if (name === 'fatSecretFood') {
                    return {
                        findUnique: (...a: unknown[]) => mockFsFindUnique(...a),
                        findMany: jest.fn().mockResolvedValue([]),
                    };
                }
                if (name.startsWith('$')) return jest.fn().mockResolvedValue([]);
                return genericModel;
            },
        }),
    };
});

jest.mock('../ai-normalize');
jest.mock('../ai-parse');
jest.mock('../ai-simplify');
// Keep the classifiers REAL: the escape chain calls isTrustedHumanRow /
// isHumanTrustSkippableEscape / targetKeyOfFoodId, and the assertions below
// keep the real trust classifier, which this suite pins for scoop_liquid.
jest.mock('../validated-mapping-helpers', () => {
    const actual = jest.requireActual('../validated-mapping-helpers');
    return {
        ...actual,
        getValidatedMapping: jest.fn(),
        getValidatedMappingByNormalizedName: jest.fn(),
        saveValidatedMapping: jest.fn(),
        getAiNormalizeCache: jest.fn(),
        saveAiNormalizeCache: jest.fn(),
        trackValidationFailure: jest.fn(),
    };
});
jest.mock('../ai-synonym-generator');
jest.mock('../learned-synonyms');
jest.mock('../cache-search', () => {
    const actual = jest.requireActual('../cache-search');
    return { ...actual, getCachedFoodWithRelations: jest.fn() };
});
jest.mock('../cache');
jest.mock('../hydrate-cache');
jest.mock('../deferred-hydration');
jest.mock('../serving-backfill');
jest.mock('../mapping-logger'); // ENABLE_MAPPING_ANALYSIS=true in the dev .env — keep runs file-free
jest.mock('../ai-backfill', () => ({
    insertAiServing: jest.fn().mockResolvedValue({ success: false, reason: 'skip' }),
    backfillWeightServing: jest.fn().mockResolvedValue({ success: false, reason: 'skip' }),
}));
jest.mock('../gather-candidates', () => {
    const actual = jest.requireActual('../gather-candidates');
    return { ...actual, gatherCandidates: (...a: unknown[]) => mockGatherCandidates(...a) };
});
jest.mock('../simple-rerank', () => {
    const actual = jest.requireActual('../simple-rerank');
    return { ...actual, simpleRerank: (...a: unknown[]) => mockSimpleRerank(...a) };
});
// Stage-1a seam: ALL mapper hydration call sites go through this import.
jest.mock('../serving/hydration-lane', () => {
    const actual = jest.requireActual('../serving/hydration-lane');
    return { ...actual, hydrateAndSelectServing: (...a: unknown[]) => mockHydrateAndSelectServing(...a) };
});
// TRAP (handoff §5): AI_NUTRITION_BACKFILL_ENABLED defaults TRUE — an unmocked
// backfill dials the jest LLM blackhole and fails as confusing ECONNREFUSED.
jest.mock('../ai-nutrition-backfill', () => ({
    requestAiNutrition: jest.fn().mockResolvedValue({ status: 'error', reason: 'skip' }),
    extractBaseFoodContext: jest.fn().mockReturnValue(null),
    getAiServingGrams: jest.fn().mockResolvedValue(null),
    createAiNutritionBudget: (max: number) => ({ remaining: max, spent: 0 }),
}));
jest.mock('../../ai/structured-client', () => {
    const actual = jest.requireActual('../../ai/structured-client');
    return {
        ...actual,
        callStructuredLlm: jest.fn().mockResolvedValue({
            status: 'error',
            error: 'llm disabled in unit tests',
            provider: 'openrouter',
            model: 'none',
            durationMs: 0,
        }),
    };
});
jest.mock('../../search/query-embedding', () => ({
    SEMANTIC_SEARCH_ENABLED: false,
    CORPUS_POOLING: 'cls',
    warmupEmbedder: jest.fn(),
    embedQuery: jest.fn().mockResolvedValue(null),
}));

import { mapIngredientWithFallback, type MappingTelemetry } from '../map-ingredient-with-fallback';
import {
    getValidatedMappingByNormalizedName,
    saveValidatedMapping,
    getAiNormalizeCache,
    isHumanTrustSkippableEscape,
} from '../validated-mapping-helpers';
import { aiNormalizeIngredient } from '../ai-normalize';
import { findCanonicalName, getKnownSynonyms, saveSynonyms } from '../ai-synonym-generator';
import { getLearnedSynonyms, extractTermsFromIngredient } from '../learned-synonyms';
import { getCachedFoodWithRelations } from '../cache-search';
import { ensureFoodCached } from '../cache';
import { hydrateSingleCandidate } from '../hydrate-cache';
import { queueForDeferredHydration } from '../deferred-hydration';
import { backfillOnDemand } from '../serving-backfill';
import { requestAiNutrition } from '../ai-nutrition-backfill';
import type { UnifiedCandidate } from '../gather-candidates';

import { isCountedToastLine, COUNTED_TOAST_ESCAPE, wantsSpanishToastNormalize } from '../counted-toast-escape';

// ── Pure predicate ──────────────────────────────────────────────────────────

describe('isCountedToastLine — the counted half of the toast line', () => {
    it.each([
        'un pan tostado', 'Un pan tostado', 'uno pan tostado', '1 pan tostado', '  un   pan tostado ',
        'dos panes tostados', 'unos panes tostados', 'tres panes tostados', 'cuatro panes tostados', '2 panes tostados', '4 panes tostados',
        // s490 TOAST-DIGIT: a count of two to four may name either number
        'dos pan tostado', '3 pan tostado', '2 pan tostado', 'tres pan tostado', 'cuatro pan tostados', 'dos panes tostado',
    ])('fires on %j', (line) => {
        expect(isCountedToastLine(line)).toBe(true);
    });

    it.each([
        'pan tostado', 'panes tostados', 'una tostada', 'dos tostadas', 'pan tostado con mantequilla', 'un pan tostado con mantequilla',
        '2 rebanadas de pan tostado', 'cinco panes tostados', '5 panes tostados', '5 pan tostado', 'un panes tostados', '1 panes tostados',
        'un pan', 'un pan de caja', 'toast', '1 toast', 'two pieces of toast', '', null, undefined,
    ])('stays out on %j', (line) => {
        expect(isCountedToastLine(line as string)).toBe(false);
    });

    it('labels its escape and its suppressed save counted_toast, and is not human-trust-skippable', () => {
        expect(COUNTED_TOAST_ESCAPE).toBe('counted_toast');
        expect(isHumanTrustSkippableEscape(COUNTED_TOAST_ESCAPE)).toBe(false);
    });
});

describe('wantsSpanishToastNormalize — a counted line naming singular pan tostado (s490 TOAST-DIGIT)', () => {
    it.each([
        '1 pan tostado', '3 pan tostado', '2 pan tostado', '4 pan tostado', 'un pan tostado', 'uno pan tostado', 'dos pan tostado', ' 1  Pan Tostado ',
    ])('fires on %j', (line) => {
        expect(wantsSpanishToastNormalize(line)).toBe(true);
    });

    it.each([
        '2 panes tostados', 'dos panes tostados', '4 panes tostados', 'dos pan tostados', 'pan tostado', 'panes tostados', '5 pan tostado',
        '1 pan tostado con mantequilla', '1 pan', '1 toast', '', null, undefined,
    ])('stays out on %j', (line) => {
        expect(wantsSpanishToastNormalize(line as string)).toBe(false);
    });
});

// ── Mapper wiring ───────────────────────────────────────────────────────────

const OFF_TOAST_ID = 'off_0000000000024';
const OFF_ROW_ID = 'off_0000000000017';

const fsRow = (validatedBy = 'ai') => ({
    source: 'fatsecret',
    foodId: 'fs_1000000001',
    foodName: 'Example Toast Bread',
    brandName: null,
    servingId: null,
    servingDescription: '1 serving',
    grams: 18,
    kcal: 70,
    protein: 2,
    carbs: 13,
    fat: 1,
    confidence: 0.98,
    quality: 'high' as const,
    rawLine: 'pan tostado',
    validatedBy,
});
const offRow = (validatedBy = 'ai') => ({ ...fsRow(validatedBy), source: 'openfoodfacts', foodId: OFF_ROW_ID, foodName: 'Pan tostado' });
const offRecord = () => ({
    nutrientsPer100g: { calories: 400, protein: 11, carbohydrate: 75, fat: 6 },
    servingSize: null,
    servingGrams: null,
    corruptReason: null,
});

const toastCandidate = (): UnifiedCandidate => ({
    id: OFF_TOAST_ID,
    source: 'openfoodfacts',
    name: 'Pan tostado',
    brandName: null,
    score: 0.95,
    foodType: 'generic',
    nutrition: { kcal: 400, protein: 11, carbs: 75, fat: 6, per100g: true },
    rawData: { barcode: '0000000000024', name: 'Pan tostado', nutrientsPer100g: { calories: 400 }, servings: [] },
} as unknown as UnifiedCandidate);

const billed = (cand: { id: string; name: string }, conf: number, raw: string, grams: number) => ({
    source: cand.id.startsWith('off_') ? 'openfoodfacts' : 'fatsecret',
    foodId: cand.id,
    foodName: cand.name,
    brandName: null,
    servingId: null,
    servingDescription: '1 piece',
    grams,
    kcal: 36,
    protein: 1,
    carbs: 1,
    fat: 1,
    confidence: conf,
    quality: 'high' as const,
    rawLine: raw,
});

const saveCalls = () => (saveValidatedMapping as jest.Mock).mock.calls;
const lookupMock = getValidatedMappingByNormalizedName as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
    (aiNormalizeIngredient as jest.Mock).mockResolvedValue({ status: 'error', reason: 'skip' });
    lookupMock.mockReset();
    lookupMock.mockResolvedValue(null);
    (getAiNormalizeCache as jest.Mock).mockResolvedValue(null);
    (saveValidatedMapping as jest.Mock).mockResolvedValue(undefined);
    (findCanonicalName as jest.Mock).mockResolvedValue(null);
    (getKnownSynonyms as jest.Mock).mockReturnValue([]);
    (saveSynonyms as jest.Mock).mockResolvedValue(undefined);
    (getLearnedSynonyms as jest.Mock).mockResolvedValue([]);
    (extractTermsFromIngredient as jest.Mock).mockReturnValue([]);
    (getCachedFoodWithRelations as jest.Mock).mockResolvedValue(null);
    (ensureFoodCached as jest.Mock).mockResolvedValue(null);
    (hydrateSingleCandidate as jest.Mock).mockResolvedValue(true);
    (queueForDeferredHydration as jest.Mock).mockImplementation(() => undefined);
    (backfillOnDemand as jest.Mock).mockResolvedValue({ success: false, reason: 'skip' });
    (requestAiNutrition as jest.Mock).mockResolvedValue({ status: 'error', reason: 'skip' });
    mockOffFindUnique.mockResolvedValue(null);
    // The FatSecret-shaped row's record carries an invented, valid panel, so no other escape fires first.
    mockFsFindUnique.mockResolvedValue({ nutrientsPer100g: { calories: 390, protein: 11, carbohydrate: 72, fat: 6 }, servings: [] });
    mockGatherCandidates.mockResolvedValue([toastCandidate()]);
    mockSimpleRerank.mockReturnValue({
        winner: { id: OFF_TOAST_ID, name: 'Pan tostado' },
        confidence: 0.95,
        reason: 'single_candidate',
        sortedCandidates: [],
    });
    // The cold pick bills one 9 g piece; a cached row would bill its own 18 g serving.
    mockHydrateAndSelectServing.mockImplementation(
        async (cand: { id: string; name: string }, _p: unknown, conf: number, raw: string) =>
            billed(cand, conf, raw, cand.id === OFF_TOAST_ID ? 9 : 18),
    );
});

describe('mapper: a counted toast line on the row the bare line saved', () => {
    it('escapes a FatSecret-lane row at BOTH cache layers, serves the cold pick, and writes nothing back', async () => {
        lookupMock.mockResolvedValue(fsRow());
        const telemetry: MappingTelemetry = {};

        const result = (await mapIngredientWithFallback('un pan tostado', { telemetry })) as { foodId: string; grams: number } | null;

        expect(result?.foodId).toBe(OFF_TOAST_ID);
        expect(result?.grams).toBe(9);
        expect(telemetry.cacheEscape).toBe('normalized:counted_toast');
        expect(telemetry.cacheHit).toBeUndefined();
        expect(telemetry.funnelStage).toBe('save_rejected');
        expect(telemetry.dropReason).toBe('save_rejected:counted_toast');
        expect(saveCalls()).toHaveLength(0);
    });

    it('escapes an OFF row too (the lane is not the test), for the plural counted line', async () => {
        lookupMock.mockResolvedValue(offRow());
        mockOffFindUnique.mockResolvedValue(offRecord());
        const telemetry: MappingTelemetry = {};

        const result = (await mapIngredientWithFallback('dos panes tostados', { telemetry })) as { foodId: string } | null;

        expect(result?.foodId).toBe(OFF_TOAST_ID);
        expect(telemetry.cacheEscape).toBe('normalized:counted_toast');
        expect(telemetry.dropReason).toBe('save_rejected:counted_toast');
        expect(saveCalls()).toHaveLength(0);
    });

    it('a HUMAN-TRIAGE row does not exempt the counted line', async () => {
        lookupMock.mockResolvedValue(fsRow('human-triage'));
        const telemetry: MappingTelemetry = {};

        const result = (await mapIngredientWithFallback('1 pan tostado', { telemetry })) as { foodId: string } | null;

        expect(result?.foodId).toBe(OFF_TOAST_ID);
        expect(telemetry.cacheEscape).toBe('normalized:counted_toast');
        expect(saveCalls()).toHaveLength(0);
    });

    it('with NO row at the key, the counted line is served and still never written (it cannot decide the bare line)', async () => {
        const telemetry: MappingTelemetry = {};

        const result = (await mapIngredientWithFallback('un pan tostado', { telemetry })) as { foodId: string } | null;

        expect(result?.foodId).toBe(OFF_TOAST_ID);
        expect(telemetry.cacheEscape).toBeUndefined();
        expect(telemetry.dropReason).toBe('save_rejected:counted_toast');
        expect(saveCalls()).toHaveLength(0);
    });
});

describe('mapper: the bare toast line is untouched', () => {
    it('reads the shared row as a plain cache hit', async () => {
        lookupMock.mockResolvedValue(offRow());
        mockOffFindUnique.mockResolvedValue(offRecord());
        const telemetry: MappingTelemetry = {};

        const result = (await mapIngredientWithFallback('pan tostado', { telemetry })) as { foodId: string } | null;

        expect(result?.foodId).toBe(OFF_ROW_ID);
        expect(telemetry.cacheHit).toBe('early');
        expect(telemetry.cacheEscape).toBeUndefined();
    });

    it('with no row at the key, it saves (the suppression is the counted line\'s only)', async () => {
        const telemetry: MappingTelemetry = {};

        await mapIngredientWithFallback('pan tostado', { telemetry });

        expect(telemetry.dropReason).not.toBe('save_rejected:counted_toast');
        expect(saveCalls()).toHaveLength(1);
    });
});

describe('mapper: a digit-counted singular toast line takes the Spanish normalize (s490 TOAST-DIGIT)', () => {
    const spanishCalls = () => (aiNormalizeIngredient as jest.Mock).mock.calls.filter((c) => c[2]?.spanish === true);

    it.each(['1 pan tostado', '3 pan tostado'])('%j asks the normalize in Spanish, on the name pan tostado', async (line) => {
        await mapIngredientWithFallback(line, { telemetry: {} });

        expect(spanishCalls()).toHaveLength(1);
        expect(spanishCalls()[0][0]).toBe('pan tostado');
    });

    it('"3 pan tostado" (a count naming the singular) escapes the bare line\'s row and writes nothing back', async () => {
        lookupMock.mockResolvedValue(fsRow());
        const telemetry: MappingTelemetry = {};

        const result = (await mapIngredientWithFallback('3 pan tostado', { telemetry })) as { foodId: string } | null;

        expect(result?.foodId).toBe(OFF_TOAST_ID);
        expect(telemetry.cacheEscape).toBe('normalized:counted_toast');
        expect(telemetry.dropReason).toBe('save_rejected:counted_toast');
        expect(saveCalls()).toHaveLength(0);
    });

    it.each(['pan tostado', '2 panes tostados', '5 pan tostado'])('%j keeps its own normalize path (never the Spanish one)', async (line) => {
        await mapIngredientWithFallback(line, { telemetry: {} });

        expect(spanishCalls()).toHaveLength(0);
    });
});
