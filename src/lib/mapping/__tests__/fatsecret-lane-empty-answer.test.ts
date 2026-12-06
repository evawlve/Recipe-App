/**
 * s481 FS-EMPTY-OBSERVE: an EMPTY FatSecret lane answer that did not throw is logged exactly
 * once (`fatsecret_lane.empty_answer`, warn, so the box's LOG_LEVEL warn keeps it), with the
 * query's LENGTH (never its text), elapsedMs, the lane timeout and the answer's shape as
 * searchFoodsV4() saw it. A throw, the flag off, a blank query and missing credentials add no
 * such line, and nothing the lane returns or marks changes. Invented records only: no real
 * FatSecret id, name or panel.
 */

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
        fatSecretFood: { upsert: jest.fn().mockResolvedValue({}) },
        fatSecretServing: { upsert: jest.fn().mockResolvedValue({}) },
    },
}));
jest.mock('../../logger', () => ({
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), audit: jest.fn() },
}));

import { logger } from '../../logger';
import {
    searchFatSecretLane,
    __setFatSecretLaneClientForTests,
    type FatSecretLaneStatus,
} from '../fatsecret-lane';
import { FatSecretClient, type FatSecretSearchAnswer } from '../client';

const EMPTY = 'fatsecret_lane.empty_answer';
const QUERY = 'sample stout';

function warnsNamed(msg: string): unknown[][] {
    return (logger.warn as jest.Mock).mock.calls.filter(c => c[0] === msg);
}

function abortError(): Error {
    const e = new Error('This operation was aborted');
    e.name = 'AbortError';
    return e;
}

/** A lane client whose searchFoodsV4 resolves `hits` and, when given, fills the answer like the real client. */
function laneClient(hits: unknown[] | Error, fill?: FatSecretSearchAnswer) {
    return {
        searchFoodsV4: jest.fn(async (_q: string, opts: { answer?: FatSecretSearchAnswer } = {}) => {
            if (hits instanceof Error) throw hits;
            if (fill && opts.answer) Object.assign(opts.answer, fill);
            return hits;
        }),
    } as any;
}

function res(status: number, body: unknown) {
    return {
        status,
        ok: status >= 200 && status < 300,
        json: body instanceof Error ? jest.fn().mockRejectedValue(body) : jest.fn().mockResolvedValue(body),
    };
}

/** A real FatSecretClient over a stub fetch: the token call, then one search answer. */
function realClient(status: number, body: unknown) {
    const fetchImpl = jest.fn()
        .mockResolvedValueOnce(res(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 }))
        .mockResolvedValueOnce(res(status, body));
    return new FatSecretClient({ clientId: 'test-id', clientSecret: 'test-secret', fetchImpl: fetchImpl as any });
}

const fresh = (): FatSecretLaneStatus => ({ failedOpen: false });

beforeEach(() => {
    jest.clearAllMocks();
    mockFlags.retrievalEnabled = true;
    __setFatSecretLaneClientForTests(undefined);
});

describe('searchFatSecretLane logs an empty answer that did not throw, exactly once', () => {
    it('an empty hit list: returns [], logs one empty_answer line with the length, the timing and the shape, and leaves the status clear', async () => {
        const status = fresh();
        await expect(searchFatSecretLane(QUERY, 8, laneClient([]), status)).resolves.toEqual([]);
        const lines = warnsNamed(EMPTY);
        expect(lines).toHaveLength(1);
        const ctx = lines[0][1] as Record<string, unknown>;
        expect(Object.keys(ctx).sort()).toEqual(['elapsedMs', 'queryLength', 'rawFoods', 'shape', 'timeoutMs', 'totalResults']);
        expect(ctx.queryLength).toBe(QUERY.length);
        expect(typeof ctx.elapsedMs).toBe('number');
        expect(ctx.elapsedMs as number).toBeGreaterThanOrEqual(0);
        expect(ctx.timeoutMs).toBe(800);
        expect(ctx).toMatchObject({ shape: 'unreported', totalResults: null, rawFoods: null });
        expect(status.failedOpen).toBe(false);
    });

    it('the line never carries the query text', async () => {
        await searchFatSecretLane(QUERY, 8, laneClient([]), fresh());
        const ctx = warnsNamed(EMPTY)[0][1];
        expect(JSON.stringify(ctx)).not.toContain('sample');
        expect(JSON.stringify(ctx)).not.toContain('stout');
    });

    it('carries the shape the client reported', async () => {
        await searchFatSecretLane(QUERY, 8, laneClient([], { shape: 'zero_results', totalResults: 0, rawFoods: 0 }), fresh());
        expect(warnsNamed(EMPTY)[0][1]).toMatchObject({ shape: 'zero_results', totalResults: 0, rawFoods: 0 });
    });

    it('a real client end to end: a zero-result 2xx answer reaches the line as zero_results', async () => {
        const body = { foods_search: { max_results: '8', total_results: '0', page_number: '0' } };
        await expect(searchFatSecretLane(QUERY, 8, realClient(200, body), fresh())).resolves.toEqual([]);
        expect(warnsNamed(EMPTY)).toHaveLength(1);
        expect(warnsNamed(EMPTY)[0][1]).toMatchObject({ shape: 'zero_results', totalResults: 0, rawFoods: 0 });
    });
});

describe('every other path adds no empty_answer line', () => {
    it('a throw (AbortError): the existing failed_open warn only, and the status marked as before', async () => {
        const status = fresh();
        await expect(searchFatSecretLane(QUERY, 8, laneClient(abortError()), status)).resolves.toEqual([]);
        expect(warnsNamed(EMPTY)).toHaveLength(0);
        expect(warnsNamed('fatsecret_lane.search_failed_open')).toHaveLength(1);
        expect(status.failedOpen).toBe(true);
    });

    it('a non-JSON 2xx body throws in the client: failed_open, no empty_answer', async () => {
        await expect(searchFatSecretLane(QUERY, 8, realClient(200, new SyntaxError('Unexpected token')), fresh())).resolves.toEqual([]);
        expect(warnsNamed(EMPTY)).toHaveLength(0);
        expect(warnsNamed('fatsecret_lane.search_failed_open')).toHaveLength(1);
    });

    it('the flag off: no warn of any kind', async () => {
        mockFlags.retrievalEnabled = false;
        const c = laneClient([]);
        await expect(searchFatSecretLane(QUERY, 8, c, fresh())).resolves.toEqual([]);
        expect(c.searchFoodsV4).not.toHaveBeenCalled();
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('a blank query: no warn of any kind', async () => {
        const c = laneClient([]);
        await expect(searchFatSecretLane('   ', 8, c, fresh())).resolves.toEqual([]);
        expect(c.searchFoodsV4).not.toHaveBeenCalled();
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('missing credentials: no warn of any kind', async () => {
        __setFatSecretLaneClientForTests(null);
        await expect(searchFatSecretLane(QUERY, 8, undefined, fresh())).resolves.toEqual([]);
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('a hit list: no empty_answer line, the hits are returned', async () => {
        const hit = { id: 'sample1', name: 'Invented Test Item', brandName: null, servings: [] };
        const out = await searchFatSecretLane(QUERY, 8, laneClient([hit]), fresh());
        expect(out).toHaveLength(1);
        expect(out[0].id).toBe('fs_sample1');
        expect(warnsNamed(EMPTY)).toHaveLength(0);
    });
});

describe('searchFoodsV4 describes a 2xx answer in FatSecretSearchOptions.answer', () => {
    async function describe2xx(body: unknown) {
        const answer: FatSecretSearchAnswer = {};
        const foods = await realClient(200, body).searchFoodsV4(QUERY, { maxResults: 8, answer });
        return { foods, answer };
    }

    it('zero_results: a container saying total_results 0', async () => {
        const { foods, answer } = await describe2xx({ foods_search: { max_results: '8', total_results: '0', page_number: '0' } });
        expect(foods).toEqual([]);
        expect(answer).toEqual({ shape: 'zero_results', totalResults: 0, rawFoods: 0 });
    });

    it('no_container: neither foods_search nor foods', async () => {
        const { foods, answer } = await describe2xx({});
        expect(foods).toEqual([]);
        expect(answer).toEqual({ shape: 'no_container', totalResults: null, rawFoods: 0 });
    });

    it('container_without_foods: a container with results but no food node', async () => {
        const { answer } = await describe2xx({ foods_search: { total_results: '12', results: {} } });
        expect(answer).toEqual({ shape: 'container_without_foods', totalResults: 12, rawFoods: 0 });
    });

    it('foods_all_invalid: a food node whose every entry lacks an id', async () => {
        const { foods, answer } = await describe2xx({ foods_search: { total_results: '1', results: { food: [{ food_name: 'Invented Test Item' }] } } });
        expect(foods).toEqual([]);
        expect(answer).toEqual({ shape: 'foods_all_invalid', totalResults: 1, rawFoods: 1 });
    });

    it('foods: at least one usable entry (a single object node counts as one)', async () => {
        const { foods, answer } = await describe2xx({ foods_search: { total_results: '1', results: { food: { food_id: 'sample1', food_name: 'Invented Test Item' } } } });
        expect(foods).toHaveLength(1);
        expect(answer).toEqual({ shape: 'foods', totalResults: 1, rawFoods: 1 });
    });

    it('a non-2xx status throws and leaves the answer untouched', async () => {
        const answer: FatSecretSearchAnswer = {};
        await expect(realClient(500, { error: { message: 'x' } }).searchFoodsV4(QUERY, { answer })).rejects.toThrow('FatSecret request failed (500)');
        expect(answer).toEqual({});
    });

    it('no answer passed: the same foods as before', async () => {
        const foods = await realClient(200, { foods_search: { total_results: '0' } }).searchFoodsV4(QUERY, { maxResults: 8 });
        expect(foods).toEqual([]);
    });
});
