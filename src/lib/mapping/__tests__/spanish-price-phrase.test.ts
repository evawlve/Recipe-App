/**
 * s490 PRICE-STRIP-ES: `una coca de 20 pesos` billed 100 g (the floor) on the record `una coca` bills 355 g, and other sends
 * normalized the whole line to other keys (500 g, 355 g). A trailing price is what the user paid: it is read at the mapper's
 * door, so no later stage (the parser, the bare guard, the AI normalizer, the cache key, retrieval) sees its number.
 * The rule: price-phrase.ts. Mock preamble copied from nutrient-claim.test.ts.
 */

const mockGatherCandidates = jest.fn();
const mockAiParse = jest.fn();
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

jest.mock('../ai-parse', () => ({ aiParseIngredient: (...a: unknown[]) => mockAiParse(...a) }));

jest.mock('../../search/query-embedding', () => ({
    SEMANTIC_SEARCH_ENABLED: false,
    CORPUS_POOLING: 'cls',
    warmupEmbedder: jest.fn(),
    embedQuery: jest.fn().mockResolvedValue(null),
}));

import { mapIngredientWithFallback } from '../map-ingredient-with-fallback';
import { readPricePhrase, stripPricePhrase } from '../price-phrase';

// [line with a trailing price, the line without it]
const MOVES: Array<[string, string]> = [
    ['una coca de 20 pesos', 'una coca'],
    ['una coca de 20 Pesos', 'una coca'],
    ['una coca por 20 pesos', 'una coca'],
    ['una coca 20 pesos', 'una coca'],
    ['una coca de $20', 'una coca'],
    ['una coca por $20', 'una coca'],
    ['una coca de $20 pesos', 'una coca'],
    ['una coca de 20 mxn', 'una coca'],
    ['un pan de 1 peso', 'un pan'],
    ['tacos de a 10 pesos', 'tacos'],
    ['dos cocas de 20 pesos', 'dos cocas'],
    ['3 tacos de 15 pesos', '3 tacos'],
    ['medio kilo de tortillas de 20 pesos', 'medio kilo de tortillas'],
    ['una coca de 600 de 20 pesos', 'una coca de 600'],
    ['una coca de 2 litros de 35 pesos', 'una coca de 2 litros'],
    ['un elote de 25.50 pesos', 'un elote'],
    ['un elote de 25,50 pesos', 'un elote'],
    ['una coca de 20 pesos.', 'una coca'],
];

// a size, a count, an English `$`, a lone price (alone or behind function words), a mid-line price: unchanged
const STAYS = [
    'una coca de 20', 'una coca de 600', 'una coca de 2 litros', 'dos cocas de 600', 'una torta de 50', 'una coca de vidrio',
    'coffee $5', 'a coffee for $5', '5 dollar footlong', '20 pesos', '$20', 'una coca de 20 pesos y un pan', 'pesos',
    'de 20 pesos', 'por 20 pesos', 'una de 20 pesos', 'media de 20 pesos',
];

describe('stripPricePhrase()', () => {
    it.each(MOVES)('%s reads %s', (line, twin) => {
        expect(stripPricePhrase(line)).toBe(twin);
    });

    it.each(STAYS)('%s is unchanged', (line) => {
        expect(stripPricePhrase(line)).toBe(line);
    });

    it('the segmenter form follows the line; a line that does not move comes back as the same object', () => {
        expect(readPricePhrase({ rawLine: 'una coca de 20 pesos', normalizedForm: 'coca de 20 pesos', brand: '' }))
            .toEqual({ rawLine: 'una coca', normalizedForm: 'coca', brand: '' });
        const same = { rawLine: 'una coca de 600', normalizedForm: 'coca' };
        expect(readPricePhrase(same)).toBe(same);
    });
});

describe('mapIngredientWithFallback() reads the price-free line', () => {
    /** Every database read (the cache keys), every retrieval call and every AI-parse call the mapper makes for a line. */
    async function trace(line: string, options: Record<string, unknown> = {}) {
        mockDbReads.length = 0;
        mockGatherCandidates.mockReset();
        mockGatherCandidates.mockResolvedValue([]);
        mockAiParse.mockReset();
        mockAiParse.mockResolvedValue({ status: 'success', qty: 20, unit: 'g', name: 'coca', confidence: 0.9 });
        await mapIngredientWithFallback(line, { skipSave: true, ...options } as never).catch(() => undefined);
        return {
            reads: [...mockDbReads],
            gathers: mockGatherCandidates.mock.calls.map(c => [String(c[0]), String(c[2] ?? '')]),
            aiParse: mockAiParse.mock.calls.length,
        };
    }

    it('solo: `una coca de 20 pesos` makes exactly the reads and searches `una coca` makes', async () => {
        const coca = await trace('una coca');
        expect(coca.gathers.length).toBeGreaterThan(0);
        expect(await trace('una coca de 20 pesos')).toEqual(coca);
    });

    it('a size before the price is still the amount: the line reads as `una coca de 600`', async () => {
        const sized = await trace('una coca de 600');
        expect(await trace('una coca de 600 de 20 pesos')).toEqual(sized);
    });

    it('a count before the drink stays: `dos cocas de 20 pesos` reads as `dos cocas`', async () => {
        const two = await trace('dos cocas');
        expect(await trace('dos cocas de 20 pesos')).toEqual(two);
    });

    it('composite: the segmenter form loses the price with the line', async () => {
        const coca = await trace('una coca', { normalizedForm: 'coca', brand: '' });
        expect(await trace('una coca de 20 pesos', { normalizedForm: 'coca de 20 pesos', brand: '' })).toEqual(coca);
    });

    it('control: the price line differs from its twin without the door (the price reaches the mapper today)', async () => {
        const coca = await trace('una coca');
        expect(await trace('una coca de 20')).not.toEqual(coca);
    });
});
