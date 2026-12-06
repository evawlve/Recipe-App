/**
 * s481 FS-LANE-FAILED-NOSAVE, the lane half: searchFatSecretLane() marks the request's
 * FatSecretLaneStatus ONLY when it fails open (timeout / rate limit / any client error), and
 * gatherCandidates() hands its GatherOptions.fatsecretLane holder to that one call. An empty hit
 * list, the flag off and a blank query are answers and leave the holder clear. What the lane
 * returns is unchanged in every case. Synthetic records only; no FatSecret name or panel.
 */

import type { FatSecretFoodSummary } from '../client';

const mockFlags = { retrievalEnabled: true };

jest.mock('../config', () => {
    const actual = jest.requireActual('../config');
    return {
        ...actual,
        get FATSECRET_RETRIEVAL_ENABLED() {
            return mockFlags.retrievalEnabled;
        },
        FATSECRET_LANE_TIMEOUT_MS: 800,
        FATSECRET_LANE_MAX_RESULTS: 8,
        FATSECRET_PERSIST_RUNNERS_UP: 0,
        FATSECRET_CLIENT_ID: '',
        FATSECRET_CLIENT_SECRET: '',
    };
});
jest.mock('../../db', () => ({
    prisma: {
        fdcFood: { findMany: jest.fn().mockResolvedValue([]) },
        fatSecretFood: { upsert: jest.fn().mockResolvedValue({}) },
        fatSecretServing: { upsert: jest.fn().mockResolvedValue({}) },
    },
}));
jest.mock('../../logger', () => ({
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), audit: jest.fn() },
}));
jest.mock('../../openfoodfacts/search', () => ({
    searchOffSimple: jest.fn(),
    searchOffSemantic: jest.fn().mockResolvedValue([]),
}));
jest.mock('../../search/query-embedding', () => ({
    SEMANTIC_SEARCH_ENABLED: false,
    CORPUS_POOLING: 'cls',
    warmupEmbedder: jest.fn(),
    embedQuery: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../search/typesense-client', () => ({
    searchTypesense: jest.fn().mockResolvedValue([]),
}));

import {
    searchFatSecretLane,
    __setFatSecretLaneClientForTests,
    FATSECRET_LANE_FAILED_OPEN,
    type FatSecretLaneStatus,
} from '../fatsecret-lane';
import { gatherCandidates } from '../gather-candidates';
import { FatSecretRateLimitError } from '../client';
import { searchOffSimple } from '../../openfoodfacts/search';

function hit(id: string): FatSecretFoodSummary {
    return {
        id,
        name: 'Sample Stout',
        brandName: null,
        foodType: 'Generic',
        description: null,
        country: null,
        servings: [{
            id: 's1', description: '100 g', metricServingAmount: 100, metricServingUnit: 'g', numberOfUnits: 1,
            measurementDescription: 'g', servingWeightGrams: 100, calories: 40, carbohydrate: 3, protein: 0.4, fat: 0,
            saturatedFat: null, polyunsaturatedFat: null, monounsaturatedFat: null, transFat: null, cholesterol: null,
            sodium: null, potassium: null, fiber: null, sugar: null,
        }],
    } as FatSecretFoodSummary;
}

function client(result: FatSecretFoodSummary[] | Error) {
    return {
        searchFoodsV4: result instanceof Error ? jest.fn().mockRejectedValue(result) : jest.fn().mockResolvedValue(result),
    } as any;
}

function abortError(): Error {
    const e = new Error('This operation was aborted');
    e.name = 'AbortError';
    return e;
}

const fresh = (): FatSecretLaneStatus => ({ failedOpen: false });

beforeEach(() => {
    jest.clearAllMocks();
    mockFlags.retrievalEnabled = true;
    __setFatSecretLaneClientForTests(undefined);
    (searchOffSimple as jest.Mock).mockResolvedValue([
        { id: 'off_0083820123609', source: 'openfoodfacts', name: 'Draught Stout', brandName: 'Guinness', score: 1, foodType: 'Brand', nutrition: { kcal: 35, protein: 0.25, carbs: 8.75, fat: 0, per100g: true } },
    ]);
});

describe('searchFatSecretLane marks the status only when it fails open', () => {
    it('the class name is the MEL dropReason suffix', () => {
        expect(FATSECRET_LANE_FAILED_OPEN).toBe('fatsecret_lane_failed_open');
    });

    it('a timeout (AbortError): returns [] and marks failedOpen', async () => {
        const status = fresh();
        await expect(searchFatSecretLane('guinness', 8, client(abortError()), status)).resolves.toEqual([]);
        expect(status.failedOpen).toBe(true);
    });

    it('a 429 (FatSecretRateLimitError): returns [] and marks failedOpen', async () => {
        const status = fresh();
        await expect(searchFatSecretLane('guinness', 8, client(new FatSecretRateLimitError('rate limit exceeded', 429)), status)).resolves.toEqual([]);
        expect(status.failedOpen).toBe(true);
    });

    it('an empty hit list is an answer: returns [] and leaves the status clear', async () => {
        const status = fresh();
        await expect(searchFatSecretLane('guinness', 8, client([]), status)).resolves.toEqual([]);
        expect(status.failedOpen).toBe(false);
    });

    it('hits: returned as before, status clear', async () => {
        const status = fresh();
        const out = await searchFatSecretLane('guinness', 8, client([hit('sample1')]), status);
        expect(out.map((c) => c.id)).toEqual(['fs_sample1']);
        expect(status.failedOpen).toBe(false);
    });

    it('the flag off and a blank query never call the client and leave the status clear', async () => {
        const status = fresh();
        mockFlags.retrievalEnabled = false;
        await expect(searchFatSecretLane('guinness', 8, client(abortError()), status)).resolves.toEqual([]);
        mockFlags.retrievalEnabled = true;
        await expect(searchFatSecretLane('   ', 8, client(abortError()), status)).resolves.toEqual([]);
        expect(status.failedOpen).toBe(false);
    });

    it('without a status the failure is still fail-open (callers that pass none are unchanged)', async () => {
        await expect(searchFatSecretLane('guinness', 8, client(abortError()))).resolves.toEqual([]);
    });
});

describe('gatherCandidates hands GatherOptions.fatsecretLane to the lane', () => {
    it('a failing lane marks the holder; the other sources still answer', async () => {
        __setFatSecretLaneClientForTests(client(abortError()));
        const status = fresh();
        const out = await gatherCandidates('a pint of guinness', null, 'guinness', { isBrandedQuery: true, skipFdc: true, fatsecretLane: status });
        expect(status.failedOpen).toBe(true);
        expect(out.map((c) => c.id)).toEqual(['off_0083820123609']);
    });

    it('a healthy lane leaves the holder clear and its hits join the pool', async () => {
        __setFatSecretLaneClientForTests(client([hit('sample1')]));
        const status = fresh();
        const out = await gatherCandidates('a pint of guinness', null, 'guinness', { isBrandedQuery: true, skipFdc: true, fatsecretLane: status });
        expect(status.failedOpen).toBe(false);
        expect(out.map((c) => c.id).sort()).toEqual(['fs_sample1', 'off_0083820123609']);
    });

    it('skipOff (the quick gate gather) never runs the lane, so the holder stays clear', async () => {
        const c = client(abortError());
        __setFatSecretLaneClientForTests(c);
        const status = fresh();
        await gatherCandidates('a pint of guinness', null, 'guinness', { skipOff: true, skipFdc: true, fatsecretLane: status });
        expect(c.searchFoodsV4).not.toHaveBeenCalled();
        expect(status.failedOpen).toBe(false);
    });
});
