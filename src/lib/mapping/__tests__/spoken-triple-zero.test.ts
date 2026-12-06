/**
 * Dictation writes "Oikos Triple Zero" as `oikos 000`, `Oko 000` or `Oko's 000` (Diego's phone, 2026-12-03). The line
 * is read as the product at the mapper's door, so every later stage sees what the spelled-out line already gives.
 * The rule and its census: respellSpokenTripleZero() in ../brand-detector.ts.
 */

const mockGatherCandidates = jest.fn();
const mockDbReads: string[] = [];

jest.mock('../../db', () => {
    const model = (table: string) => new Proxy({}, {
        get: (_t, verb: string) => (args: unknown) => {
            mockDbReads.push(`${table}.${verb} ${JSON.stringify(args)}`);
            return Promise.resolve(verb.startsWith('findMany') ? [] : null);
        },
    });
    return { prisma: new Proxy({}, { get: (_t, table: string) => model(table) }) };
});

jest.mock('../gather-candidates', () => {
    const actual = jest.requireActual('../gather-candidates');
    return { ...actual, gatherCandidates: (...a: unknown[]) => mockGatherCandidates(...a) };
});

jest.mock('../../search/query-embedding', () => ({
    SEMANTIC_SEARCH_ENABLED: false,
    CORPUS_POOLING: 'cls',
    warmupEmbedder: jest.fn(),
    embedQuery: jest.fn().mockResolvedValue(null),
}));

import { parseIngredientLine } from '../../parse/ingredient-line';
import { respellSpokenTripleZero } from '../brand-detector';
import { filterCandidatesByTokens } from '../filter-candidates';
import { mapIngredientWithFallback } from '../map-ingredient-with-fallback';

const read = (rawLine: string) => respellSpokenTripleZero({ rawLine }).rawLine;

const MOVES: Array<[string, string]> = [
    ['one oikos 000', 'one oikos triple zero'],
    ['One Oko 000', 'One oikos triple zero'],
    ["one Oko's 000", 'one oikos triple zero'],
    ['one Oko’s 000', 'one oikos triple zero'],
    ['one okos 000', 'one oikos triple zero'],
    ['one Oko triple 0', 'one oikos triple zero'],
    ['one oko triple zero', 'one oikos triple zero'],
    ['One Oko triple zero', 'One oikos triple zero'], // Diego's phone, 2026-12-05 (OTA 85), 2 of 3
    ['2 oikos 000 vanilla', '2 oikos triple zero vanilla'],
    ['one oikos 0 0 0 vanilla', 'one oikos triple zero vanilla'],
    ['one OIKOS 000.', 'one oikos triple zero.'],
    ['(oikos 000), 1', '(oikos triple zero), 1'],
    ['one oikos 000 200 g of mixed berries', 'one oikos triple zero 200 g of mixed berries'], // the next food's own amount
    ["One Oko 000 one Oko's 000 One oikos 000", 'One oikos triple zero one oikos triple zero One oikos triple zero'],
];

const STAYS = [
    // already right today
    'one oikos triple zero', 'one oikos triple 0', 'one oikos triple 0 yogurt', 'one oikos triple triple zero',
    // Oikos without the zeros, and the misspelling without them
    'one oikos', 'one oikos pro', 'one oko', "one oko's yogurt",
    // zeros away from the brand
    '000', '000 oikos', 'one oikos, 000', 'one oikos vanilla 000', 'harina 000', '1 taza de harina 000', 'two cups of 000 flour',
    // amounts
    '1000 calories', '2,000 calories', '100 00', '1 000 g flour', 'oikos 1 000 g', 'oikos 1000', 'oikos 0000', 'oikos 00',
    'oikos 0', 'oikos 000 g', 'oikos 000g', 'oikos 000 calories', 'oikos 000%', 'oikos 000.5', 'one oikos 0% fat', 'oikos 0.0',
    // other zero products
    'coke 000', 'heineken 000', 'coke zero', 'pepsi zero sugar', 'bodyarmor zero', 'heineken 0.0', 'triple zero yogurt',
    'zero sugar creamer', 'chobani zero sugar',
    // a word that only ends or starts like the brand
    'tokos 000', 'okonomiyaki 000', 'oikosx 000',
    // Spanish
    'un oikos triple cero', 'dos huevos y 100 g de harina 000', 'una coca cola zero', '',
];

describe('respellSpokenTripleZero()', () => {
    it.each(MOVES)('%s -> %s', (line, spelled) => {
        expect(read(line)).toBe(spelled);
        expect(read(spelled)).toBe(spelled);
    });

    it.each(STAYS)('leaves %j as typed', line => {
        expect(read(line)).toBe(line);
    });

    it('does not change the amount the route reads from the typed line', () => {
        for (const [line, spelled] of MOVES) {
            const [typed, moved] = [parseIngredientLine(line), parseIngredientLine(spelled)];
            expect([line, typed?.qty, typed?.unit]).toEqual([line, moved?.qty, moved?.unit]);
        }
    });

    it('the line decides: a line that stays keeps the segmenter\'s fields, whatever they hold', () => {
        const typed = { rawLine: 'one yogurt', normalizedForm: 'Oko 000', brand: 'Oko' };
        expect(respellSpokenTripleZero(typed)).toBe(typed);
    });

    it('a form that names another food stays (a merged split, s481)', () => {
        expect(respellSpokenTripleZero({ rawLine: 'one Oko 000 250 g of mixed berries', normalizedForm: 'mixed berries', brand: '' }))
            .toEqual({ rawLine: 'one oikos triple zero 250 g of mixed berries', normalizedForm: 'mixed berries', brand: '' });
    });

    it('another brand the segmenter named stays', () => {
        expect(respellSpokenTripleZero({ rawLine: 'dannon oikos 000', normalizedForm: 'oikos 000', brand: 'Dannon' }))
            .toEqual({ rawLine: 'dannon oikos triple zero', normalizedForm: 'oikos triple zero', brand: 'Dannon' });
    });
});

describe('admission: why the words matter', () => {
    const record = (id: string, name: string) => ({ id, name, brandName: 'Oikos', source: 'openfoodfacts', score: 1 });
    const pool = [record('off_1', 'Oikos Triple Zero'), record('off_2', 'Oikos Pro'), record('off_3', 'Oikos Greek Yogurt')];
    const admitted = (query: string) => filterCandidatesByTokens(pool as never, query).filtered.map(c => c.id);

    it('the spelled-out name admits the Triple Zero record alone, the digits do not', () => {
        expect(admitted('oikos triple zero')).toEqual(['off_1']);
        expect(admitted('oikos 000')).not.toEqual(['off_1']);
    });
});

describe('mapIngredientWithFallback() reads the spelled-out line', () => {
    /** Every database read (the cache keys) and every retrieval call the mapper makes for a line. */
    async function trace(line: string, options: Record<string, unknown> = {}) {
        mockDbReads.length = 0;
        mockGatherCandidates.mockReset();
        mockGatherCandidates.mockResolvedValue([]);
        await mapIngredientWithFallback(line, { skipSave: true, ...options } as never).catch(() => undefined);
        return { reads: [...mockDbReads], gathers: mockGatherCandidates.mock.calls.map(c => [String(c[0]), String(c[2] ?? '')]) };
    }

    it.each(['one oikos 000', 'one Oko 000', "one Oko's 000", 'one Oko triple 0'])('solo: %s', async line => {
        const spelled = await trace('one oikos triple zero');
        expect(spelled.reads.some(r => r.includes('"oiko triple zero"'))).toBe(true); // the cache row that exists today
        expect(spelled.gathers.length).toBeGreaterThan(0);
        expect(await trace(line)).toEqual(spelled);
    });

    it.each([
        ['one oikos 000', 'oikos 000', 'oikos'],
        ['one oikos 000', '000', 'Oikos'],
        ['one oikos 000', 'oikos', 'oikos'], // the splitter dropped the digits: the line still names the product
        ['one Oko 000', 'Oko 000', 'Oko'],
        ['one Oko 000', '000', 'Oko'],
        ["one Oko's 000", 'Oko', "Oko's"],
        ['one Oko 000', '000', ''],
    ])('composite: %s, form %j, brand %j', async (line, normalizedForm, brand) => {
        const spelled = await trace('one oikos triple zero', { normalizedForm: 'oikos triple zero', brand: brand && 'oikos' });
        expect(spelled.gathers.length).toBeGreaterThan(0);
        expect(await trace(line, { normalizedForm, brand })).toEqual(spelled);
    });

    it('merged: a splitter item holding the next food reads what its spelled-out twin reads (s481)', async () => {
        const options = { normalizedForm: 'mixed berries', brand: '' };
        const spelled = await trace('one oikos triple zero 250 g of mixed berries', options);
        expect(spelled.reads.some(r => r.includes('"berry mixed"'))).toBe(true);
        expect(await trace('one Oko 000 250 g of mixed berries', options)).toEqual(spelled);
    });
});
