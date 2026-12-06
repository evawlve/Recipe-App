/**
 * s481 FS-LANE-FAILED-NOSAVE wiring: when the FatSecret lane FAILS OPEN on a request (timeout, rate
 * limit, auth), gather runs without it and the pool's FatSecret slots go to the other sources
 * (buildRerankPool()). Measured 2026-12-06 on deploy 75: bare `guinness` won an unbranded OFF
 * alcohol-free record (off_0794712956594) on exactly the draws whose pool held no FatSecret ids.
 * finalizeAndSaveResult() now SERVES such a pick and never writes it to FoodMapping (save_rejected,
 * dropReason `save_rejected:fatsecret_lane_failed_open`); a healthy-lane pick saves as before, and
 * the pick itself never changes. Mock preamble copied from scoop-powder-repick-wiring.test.ts.
 * OFF records only (ODbL); no FatSecret name or panel.
 */

const mockOffFindUnique = jest.fn();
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
import { getValidatedMappingByNormalizedName, saveValidatedMapping, getAiNormalizeCache } from '../validated-mapping-helpers';
import { aiNormalizeIngredient } from '../ai-normalize';
import { findCanonicalName, getKnownSynonyms, saveSynonyms } from '../ai-synonym-generator';
import { getLearnedSynonyms, extractTermsFromIngredient } from '../learned-synonyms';
import { getCachedFoodWithRelations } from '../cache-search';
import { ensureFoodCached } from '../cache';
import { hydrateSingleCandidate } from '../hydrate-cache';
import { queueForDeferredHydration } from '../deferred-hydration';
import { backfillOnDemand } from '../serving-backfill';
import { requestAiNutrition } from '../ai-nutrition-backfill';
import type { UnifiedCandidate, GatherOptions } from '../gather-candidates';
import { FATSECRET_LANE_FAILED_OPEN } from '../fatsecret-lane';

const NA_ID = 'off_0794712956594';
const STOUT_ID = 'off_0083820123609';
const candidate = (id: string, name: string, brandName: string | null, kcal: number): UnifiedCandidate => ({
    id,
    source: 'openfoodfacts',
    name,
    brandName,
    score: 1.4,
    foodType: 'Brand',
    nutrition: { kcal, protein: 0.3, carbs: 3.8, fat: 0, per100g: true },
    rawData: {},
} as unknown as UnifiedCandidate);

const billed = (cand: { id: string; name: string }, conf: number, raw: string) => ({
    source: 'openfoodfacts',
    foodId: cand.id,
    foodName: cand.name,
    brandName: null,
    servingId: null,
    servingDescription: '1 pint',
    grams: 473.2,
    kcal: 80.4,
    protein: 1.4,
    carbs: 18,
    fat: 0,
    confidence: conf,
    quality: 'high' as const,
    rawLine: raw,
});

const saveCalls = () => (saveValidatedMapping as jest.Mock).mock.calls;
const OUR_REASON = `save_rejected:${FATSECRET_LANE_FAILED_OPEN}`;

/** The gather stub marks the request's lane holder exactly as searchFatSecretLane()'s catch does. */
let laneFails = false;
const gatherHolders: Array<{ failedOpen: boolean } | undefined> = [];

beforeEach(() => {
    jest.clearAllMocks();
    laneFails = false;
    gatherHolders.length = 0;
    (aiNormalizeIngredient as jest.Mock).mockResolvedValue({ status: 'error', reason: 'skip' });
    (getValidatedMappingByNormalizedName as jest.Mock).mockReset();
    (getValidatedMappingByNormalizedName as jest.Mock).mockResolvedValue(null);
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
    mockGatherCandidates.mockImplementation(async (_raw: string, _p: unknown, _n: string, opts: GatherOptions = {}) => {
        gatherHolders.push(opts.fatsecretLane);
        if (laneFails && !opts.skipOff && opts.fatsecretLane) opts.fatsecretLane.failedOpen = true;
        return [
            candidate(NA_ID, 'Guinness', null, 17),
            candidate(STOUT_ID, 'Draught Stout', 'Guinness', 35),
        ];
    });
    mockSimpleRerank.mockReturnValue({
        winner: { id: NA_ID, name: 'Guinness' },
        confidence: 0.98,
        reason: 'exact_match',
        sortedCandidates: [],
    });
    mockHydrateAndSelectServing.mockImplementation(
        async (cand: { id: string; name: string }, _p: unknown, conf: number, raw: string) => billed(cand, conf, raw),
    );
});

describe('mapper: a pick made while the FatSecret lane failed open is served and not saved', () => {
    it('failed lane: serves the pick, marks save_rejected:fatsecret_lane_failed_open, writes no FoodMapping', async () => {
        laneFails = true;
        const telemetry: MappingTelemetry = {};

        const result = (await mapIngredientWithFallback('a pint of guinness', { telemetry })) as { foodId: string; kcal: number } | null;

        expect(mockSimpleRerank).toHaveBeenCalled();
        expect(result?.foodId).toBe(NA_ID);
        expect(result?.kcal).toBe(80.4);
        expect(telemetry.funnelStage).toBe('save_rejected');
        expect(telemetry.dropReason).toBe(OUR_REASON);
        expect(saveCalls()).toHaveLength(0);
    });

    it('healthy lane: the same pick is saved exactly as before', async () => {
        const telemetry: MappingTelemetry = {};

        const result = (await mapIngredientWithFallback('a pint of guinness', { telemetry })) as { foodId: string } | null;

        expect(result?.foodId).toBe(NA_ID);
        expect(telemetry.dropReason).not.toBe(OUR_REASON);
        expect(saveCalls()).toHaveLength(1);
    });

    it('the pick is byte-identical either way: a failed lane changes the save, never the result', async () => {
        laneFails = true;
        const failed = await mapIngredientWithFallback('a pint of guinness', { telemetry: {} });
        laneFails = false;
        const healthy = await mapIngredientWithFallback('a pint of guinness', { telemetry: {} });

        expect(failed).not.toBeNull();
        expect(JSON.stringify(failed)).toBe(JSON.stringify(healthy));
        expect(saveCalls()).toHaveLength(1);
    });

    it('the holder is per request: a failed request does not stop the next healthy one from saving', async () => {
        laneFails = true;
        await mapIngredientWithFallback('a pint of guinness', { telemetry: {} });
        expect(saveCalls()).toHaveLength(0);
        laneFails = false;
        await mapIngredientWithFallback('a pint of guinness', { telemetry: {} });
        expect(saveCalls()).toHaveLength(1);
    });

    it('the main gather (the one that runs the FatSecret lane) receives a fresh holder', async () => {
        await mapIngredientWithFallback('a pint of guinness', { telemetry: {} });
        const withHolder = gatherHolders.filter((h) => h !== undefined);
        expect(withHolder.length).toBeGreaterThanOrEqual(1);
        expect(withHolder.every((h) => h!.failedOpen === false)).toBe(true);
    });

    it('nosave (skipSave) + failed lane: still filed as the degraded draw, still no write', async () => {
        laneFails = true;
        const telemetry: MappingTelemetry = {};

        await mapIngredientWithFallback('a pint of guinness', { telemetry, skipSave: true });

        expect(telemetry.dropReason).toBe(OUR_REASON);
        expect(saveCalls()).toHaveLength(0);
    });

    it('nosave (skipSave) + healthy lane: no write and not filed as degraded', async () => {
        const telemetry: MappingTelemetry = {};

        await mapIngredientWithFallback('a pint of guinness', { telemetry, skipSave: true });

        expect(telemetry.dropReason).not.toBe(OUR_REASON);
        expect(saveCalls()).toHaveLength(0);
    });
});
