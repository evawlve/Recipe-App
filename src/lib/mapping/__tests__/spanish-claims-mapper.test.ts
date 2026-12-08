/**
 * s483 ES-CLAIM: the mapper puts a dropped Spanish product claim back on the normalize model's answer
 * (restoreSpanishClaims() in spanish-claims.ts, called in mapIngredientWithFallback() after the whole-name
 * answer rewrite). Pinned: the last retrieval query, the rerank query and the saved canonicalBase read the
 * repaired answer; a drink you sweeten yourself and an answer that kept the claim are untouched.
 * Mock preamble copied from spanish-staple-answer.test.ts.
 */

const mockHydrate = jest.fn();
const mockSimplify = jest.fn();

// Generic prisma stub: every model answers "nothing found" for any verb.
// (House pattern from abstention-confidence.test.ts — enumerating models by
// hand has previously made a sibling file assert nothing.)
jest.mock('../../db', () => {
    const emptyFor = (verb: string) =>
        jest.fn().mockResolvedValue(verb.startsWith('findMany') ? [] : null);
    const model = new Proxy({}, { get: (_t, verb: string) => emptyFor(verb) });
    return { prisma: new Proxy({}, { get: () => model }) };
});

jest.mock('../ai-normalize');
jest.mock('../normalize-gate', () => {
    const actual = jest.requireActual('../normalize-gate');
    return { ...actual, shouldNormalizeLlm: jest.fn() };
});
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
jest.mock('../ai-backfill', () => ({
    insertAiServing: jest.fn(),
    backfillWeightServing: jest.fn().mockResolvedValue({ success: false, reason: 'skip' }),
}));
jest.mock('../gather-candidates', () => {
    const actual = jest.requireActual('../gather-candidates');
    return { ...actual, gatherCandidates: jest.fn() };
});
jest.mock('../simple-rerank', () => {
    const actual = jest.requireActual('../simple-rerank');
    return { ...actual, simpleRerank: jest.fn() };
});
// Stage-1a seam: ALL 10 mapper call sites route through this import.
jest.mock('../serving/hydration-lane', () => {
    const actual = jest.requireActual('../serving/hydration-lane');
    return { ...actual, hydrateAndSelectServing: (...a: unknown[]) => mockHydrate(...a) };
});
// TRAP (handoff §5): AI_NUTRITION_BACKFILL_ENABLED defaults TRUE — an unmocked
// backfill dials the jest LLM blackhole and fails as ECONNREFUSED.
jest.mock('../ai-nutrition-backfill', () => ({
    requestAiNutrition: jest.fn().mockResolvedValue({ status: 'error', reason: 'skip' }),
    extractBaseFoodContext: jest.fn().mockReturnValue(null),
    getAiServingGrams: jest.fn().mockResolvedValue(null),
    createAiNutritionBudget: (max: number) => ({ remaining: max, spent: 0 }),
}));
// Step 2b-ii seam: the mapper dynamic-imports './ai-simplify'; jest.mock still
// intercepts it (producer-simplify-exits.test.ts pattern).
jest.mock('../ai-simplify', () => {
    const actual = jest.requireActual('../ai-simplify');
    return { ...actual, aiSimplifyIngredient: (...a: unknown[]) => mockSimplify(...a) };
});
// The Mac .env sets ENABLE_MAPPING_ANALYSIS=true; unmocked, every run of this
// file wrote a real logs/mapping-analysis-*.json session file from inside jest
// (measured). Automock suffices — producer-cache-failure-research.test.ts
// proves it against the full mapper.
jest.mock('../mapping-logger');
// Unmocked, the first gather loads the real ONNX embedding model
// (embedding.model_loaded fired after every run of this file — measured).
jest.mock('../../search/query-embedding', () => ({
    SEMANTIC_SEARCH_ENABLED: false,
    CORPUS_POOLING: 'cls',
    warmupEmbedder: jest.fn(),
    embedQuery: jest.fn().mockResolvedValue(null),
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

import { mapIngredientWithFallback, type FatsecretMappedIngredient } from '../map-ingredient-with-fallback';
import { aiNormalizeIngredient } from '../ai-normalize';
import { shouldNormalizeLlm } from '../normalize-gate';
import {
    getValidatedMapping,
    getValidatedMappingByNormalizedName,
    saveValidatedMapping,
    getAiNormalizeCache,
} from '../validated-mapping-helpers';
import { findCanonicalName, getKnownSynonyms, saveSynonyms } from '../ai-synonym-generator';
import { getLearnedSynonyms, extractTermsFromIngredient } from '../learned-synonyms';
import { getCachedFoodWithRelations } from '../cache-search';
import { ensureFoodCached } from '../cache';
import { hydrateSingleCandidate } from '../hydrate-cache';
import { queueForDeferredHydration } from '../deferred-hydration';
import { backfillOnDemand } from '../serving-backfill';
import { insertAiServing } from '../ai-backfill';
import { gatherCandidates, type UnifiedCandidate } from '../gather-candidates';
import { simpleRerank } from '../simple-rerank';
import { restoreSpanishClaims } from '../spanish-claims';

const cand = (id: string, name: string, brandName: string | null, score: number): UnifiedCandidate => ({
    id,
    source: 'off',
    name,
    brandName,
    score,
    nutrition: { kcal: 30, protein: 2, carbs: 3, fat: 1, per100g: true },
    servings: [{ description: '1 cup (241 g)', grams: 241, isDefault: true }],
    rawData: { barcode: id.replace('off_', ''), name, brandName, nutrientsPer100g: { calories: 30, protein: 2, carbs: 3, fat: 1 }, servings: [] },
});

const hydratedResultFor = (winner: UnifiedCandidate, confidence: number, rawLine: string): FatsecretMappedIngredient => ({
    source: 'off',
    foodId: winner.id,
    foodName: winner.name,
    brandName: winner.brandName ?? null,
    servingId: null,
    servingDescription: '1 cup',
    grams: 241,
    kcal: 75,
    protein: 5,
    carbs: 7,
    fat: 2,
    confidence,
    quality: 'high',
    rawLine,
});

const modelAnswer = (name: string, base: string) => ({
    status: 'success',
    normalizedName: name,
    canonicalBase: base,
    isBranded: false,
    synonyms: [],
    prepPhrases: [],
    sizePhrases: [],
});

const gatherNames = () => (gatherCandidates as jest.Mock).mock.calls.map(c => c[2] as string);
const rerankQueries = () => (simpleRerank as jest.Mock).mock.calls.map(c => c[0] as string);
const savedBase = () => (saveValidatedMapping as jest.Mock).mock.calls.map(c => c[3].canonicalBase as string);
let currentLine = '';

beforeEach(() => {
    jest.clearAllMocks();
    (shouldNormalizeLlm as jest.Mock).mockReturnValue({ shouldCallLlm: true, reason: 'test_gate_call', confidence: 0.2 });
    (getValidatedMapping as jest.Mock).mockResolvedValue(null);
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
    (insertAiServing as jest.Mock).mockResolvedValue({ success: false, reason: 'skip' });
    mockSimplify.mockResolvedValue(null);
    mockHydrate.mockImplementation(async (winner: UnifiedCandidate, _p, confidence: number) =>
        hydratedResultFor(winner, confidence, currentLine));
});

/** A one-record pool named like the query the test expects to reach rerank (the token filter drops any other). */
function stubPool(name: string) {
    (gatherCandidates as jest.Mock).mockImplementation(async () => [cand('off_s1', name, null, 5)]);
    (simpleRerank as jest.Mock).mockReturnValue({ winner: { id: 'off_s1' }, confidence: 0.9, reason: 'exact_match', sortedCandidates: [] });
}

describe('the mapper reads the repaired answer', () => {
    it.each([
        // line, model answer (normalizedName = canonicalBase), the query retrieval and rerank read
        ['una coca cola sin azúcar', 'coca cola', 'coca cola zero sugar'],
        ['yogur sin azúcar', 'yogurt', 'sugar free yogurt'],
        ['una cerveza sin alcohol', 'beer', 'non alcoholic beer'],
        ['jugo de naranja sin azúcar', 'orange juice', 'orange juice no sugar added'],
    ])('%s -> model %s: retrieval and rerank read %s', async (line, answer, repaired) => {
        currentLine = line;
        stubPool(repaired);
        (aiNormalizeIngredient as jest.Mock).mockResolvedValue(modelAnswer(answer, answer));
        await mapIngredientWithFallback(line);
        const names = gatherNames();
        expect(names[names.length - 1]).toBe(repaired);
        expect(rerankQueries().length).toBeGreaterThan(0);
        expect(rerankQueries().every(q => q === repaired)).toBe(true);
        expect(savedBase()).toHaveLength(1);
        expect(savedBase()[0]).not.toBe(answer);
    });

    it.each([
        // a drink you sweeten yourself keeps the plain drink; an answer that kept the claim is byte-identical
        ['café sin azúcar', 'coffee'],
        ['un té de manzanilla sin azúcar', 'chamomile tea'],
        ['leche descremada', 'skim milk'],
        ['una coca cola de dieta', 'diet coca cola'],
        ['a sugar free coke', 'sugar free coke'],
    ])('control: %s -> model %s is untouched', async (line, answer) => {
        currentLine = line;
        stubPool(answer);
        (aiNormalizeIngredient as jest.Mock).mockResolvedValue(modelAnswer(answer, answer));
        await mapIngredientWithFallback(line);
        const names = gatherNames();
        expect(names[names.length - 1]).toBe(answer);
        expect(rerankQueries().every(q => q === answer)).toBe(true);
        expect(restoreSpanishClaims(line, answer).added).toEqual([]);
    });
});

/**
 * s483 ES-LIGHT: an English-detected `pepsi light` / `gelatina light` skips the normalize call, so there is no model base and
 * the rerank query fell back to the parser's name (seat-eslight replay: `gelatina light` declined every sugar-free gelatin).
 * The repaired name is the rerank query too; a gate-skipped line the repair does not touch keeps the parser's name.
 */
describe('a gate-skipped line reranks on the repaired name', () => {
    const skip = { shouldCallLlm: false, reason: 'test_gate_skip', confidence: 0.9 };
    it.each([
        ['pepsi light', 'diet pepsi'],
        ['gelatina light', 'sugar free gelatin snack'],
        ['coke light', 'diet coke'],
        ['una coca light', 'diet coke'],
    ])('%s: retrieval and rerank read %s', async (line, repaired) => {
        currentLine = line;
        stubPool(repaired);
        (shouldNormalizeLlm as jest.Mock).mockReturnValue(skip);
        await mapIngredientWithFallback(line);
        expect(aiNormalizeIngredient).not.toHaveBeenCalled();
        const names = gatherNames();
        expect(names[names.length - 1]).toBe(repaired);
        expect(rerankQueries().length).toBeGreaterThan(0);
        expect(rerankQueries().every(q => q === repaired)).toBe(true);
    });

    it.each([['bud light'], ['coca cola light'], ['yoplait light']])('control: %s keeps the parser name as the rerank query', async (line) => {
        currentLine = line;
        stubPool(line);
        (shouldNormalizeLlm as jest.Mock).mockReturnValue(skip);
        await mapIngredientWithFallback(line);
        expect(aiNormalizeIngredient).not.toHaveBeenCalled();
        expect(rerankQueries().length).toBeGreaterThan(0);
        expect(rerankQueries().every(q => q === line)).toBe(true);
    });
});
