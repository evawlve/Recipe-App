/**
 * s481 Q5: `a quest bar 21 g of protein` billed 21 g of "Protein". A nutrient claim written after a food describes that
 * food: it is read at the mapper's door, so no later stage (the parser, the AI-parse fallback, the cache key, retrieval)
 * can take it for the amount or the food. The rule and its census: nutrient-claim.ts.
 * Mock preamble copied from spoken-triple-zero.test.ts.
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

// The fallback's answer on the live line (MappingEventLog 2026-12-05: form `protein`, 21 g): what the model reads.
jest.mock('../ai-parse', () => ({ aiParseIngredient: (...a: unknown[]) => mockAiParse(...a) }));

jest.mock('../../search/query-embedding', () => ({
    SEMANTIC_SEARCH_ENABLED: false,
    CORPUS_POOLING: 'cls',
    warmupEmbedder: jest.fn(),
    embedQuery: jest.fn().mockResolvedValue(null),
}));

import { mapIngredientWithFallback } from '../map-ingredient-with-fallback';
import { readNutrientClaim, stripNutrientClaims } from '../nutrient-claim';

const MOVES: Array<[string, string]> = [
    // trailing: the claim goes
    ['quest bar 21 g of protein', 'quest bar'],
    ['a quest bar 21 g of protein', 'a quest bar'], // refute-split P3, the live line
    ['i had a quest bar 21 g of protein', 'i had a quest bar'],
    ['quest bar 21g protein', 'quest bar'],
    ['a quest bar with 21 g of protein', 'a quest bar'],
    ['fiber one bar 20 grams of fiber', 'fiber one bar'],
    ['oatmeal 10 g of fiber', 'oatmeal'],
    ['cereal 5 g fibre', 'cereal'],
    ['toast 10 grams of carbs', 'toast'],
    ['bread 2g fat', 'bread'],
    ['2 eggs 12 g protein', '2 eggs'],
    ['oikos triple zero 15 g protein', 'oikos triple zero'],
    ['chicken 30g protein.', 'chicken.'],
    // a run: sugar goes with another claim, and so does a per-unit tail
    ['premier protein shake 30g protein, 1g sugar', 'premier protein shake'],
    ['bar 20g protein 4g net carbs', 'bar'],
    ['core power 42 g of protein each', 'core power'],
    ['shake 30 g protein per serving', 'shake'],
    ['bar 21 g protein each, 2 g fat', 'bar'],
    ['quest bar 21g protein x2', 'quest bar x2'], // the count tag stays
    ['quest bar 21 g of protein per bar', 'quest bar'], // a `per <unit>` tail is not a food word after the claim
    ['bread 3 g fiber per slice', 'bread'],
    // an amount after the claim is not a food word either: the claim goes, the amount stays
    ['oats 5g fiber 1/2 cup', 'oats 1/2 cup'],
    ['chicken 40g protein 6 oz', 'chicken 6 oz'],
    // the punctuation around a claim goes with it
    ['quest bar (21 g of protein)', 'quest bar'],
    ['quest bar - 21 g of protein', 'quest bar'],
    ['quest bar: 21g protein', 'quest bar'],
    // mid-name without `of`: the number goes, the word names the product line
    ['a chobani 20 g protein mixed berry yogurt', 'a chobani protein mixed berry yogurt'],
    ['one chobani 20 g protein mixed berry yogurt', 'one chobani protein mixed berry yogurt'],
];

const STAYS = [
    // a leading measure is the amount
    '100g protein shake', 'a 20 g protein yogurt', 'about 30 g of protein', '30 g of protein', 'a 10g protein bar', '100 g of sugar',
    // sugar alone is a food people add
    'coffee 10 g of sugar', 'a coke 39 g of sugar', 'yogurt 0 g sugar vanilla',
    // a modifier of the next food
    '28g fat free cheddar', 'oatmeal 100g fat free milk', 'rice 100 g fat-free milk', 'yogurt 5 g sugar free syrup',
    // mid-name with `of` or `with`: it can measure a second food
    'chobani 20 g of protein yogurt', '1 cup oatmeal 30 g of protein powder', 'oatmeal with 30 g protein powder',
    // no claim
    'protein bar 20 g', 'quest protein bar', 'ham', 'two caramel rice cakes three chocolate rice cakes one oikos triple zero 250 g of mixed berries',
    'premier protein shake', '2 scoops of protein', 'chicken breast 8 oz', '',
    // not this row (queued): Spanish claims and the `gm` spelling are left to the AI-parse fallback as today
    'barra quest 21 g de proteína', 'quest bar 21 gm protein',
];

describe('stripNutrientClaims()', () => {
    it.each(MOVES)('%j reads %j', (line, described) => {
        expect(stripNutrientClaims(line)).toBe(described);
    });

    it.each(STAYS)('%j stays', line => {
        expect(stripNutrientClaims(line)).toBe(line);
    });
});

describe('readNutrientClaim()', () => {
    it('a line that does not move comes back as the same object', () => {
        const typed = { rawLine: 'quest protein bar', normalizedForm: 'protein', brand: 'quest' };
        expect(readNutrientClaim(typed)).toBe(typed);
    });

    it('a form of nutrient words only is dropped, so the mapper names the food from the line (the live segmenter form)', () => {
        expect(readNutrientClaim({ rawLine: 'a quest bar 21 g of protein', normalizedForm: 'protein', brand: '' }))
            .toEqual({ rawLine: 'a quest bar', normalizedForm: undefined, brand: '' });
        expect(readNutrientClaim({ rawLine: 'bar 20 g protein, 2 g fat', normalizedForm: 'protein, fat' }).normalizedForm).toBeUndefined();
    });

    it('a form holding the claim loses it the same way; any other form and the brand stay', () => {
        expect(readNutrientClaim({ rawLine: 'a quest bar 21 g of protein', normalizedForm: 'quest bar 21 g of protein', brand: 'Quest' }))
            .toEqual({ rawLine: 'a quest bar', normalizedForm: 'quest bar', brand: 'Quest' });
        expect(readNutrientClaim({ rawLine: 'a Chobani 20 g protein mixed berry yogurt', normalizedForm: 'yogurt', brand: 'Chobani' }))
            .toEqual({ rawLine: 'a Chobani protein mixed berry yogurt', normalizedForm: 'yogurt', brand: 'Chobani' });
    });
});

describe('mapIngredientWithFallback() reads the described line', () => {
    /** Every database read (the cache keys), every retrieval call and every AI-parse call the mapper makes for a line. */
    async function trace(line: string, options: Record<string, unknown> = {}) {
        mockDbReads.length = 0;
        mockGatherCandidates.mockReset();
        mockGatherCandidates.mockResolvedValue([]);
        mockAiParse.mockReset();
        mockAiParse.mockResolvedValue({ status: 'success', qty: 21, unit: 'g', name: 'protein', confidence: 0.9 });
        await mapIngredientWithFallback(line, { skipSave: true, ...options } as never).catch(() => undefined);
        return {
            reads: [...mockDbReads],
            gathers: mockGatherCandidates.mock.calls.map(c => [String(c[0]), String(c[2] ?? '')]),
            aiParse: mockAiParse.mock.calls.length,
        };
    }

    it('solo: the claim never reaches the AI-parse fallback, so the bar is what the mapper looks for', async () => {
        const bar = await trace('quest bar');
        expect(bar.gathers.length).toBeGreaterThan(0);
        expect(bar.aiParse).toBe(0);
        expect(await trace('quest bar 21 g of protein')).toEqual(bar);
    });

    it('composite: the segmenter form `protein` is dropped and the line names the bar', async () => {
        const bar = await trace('a quest bar');
        expect(await trace('a quest bar 21 g of protein', { normalizedForm: 'protein', brand: '' })).toEqual(bar);
    });

    it('composite, branded: a form `protein` with the brand Quest reads like the branded twin', async () => {
        const bar = await trace('a quest bar', { brand: 'Quest' });
        expect(bar.gathers.length).toBeGreaterThan(0);
        expect(await trace('a quest bar 21 g of protein', { normalizedForm: 'protein', brand: 'Quest' })).toEqual(bar);
    });

    it('composite, no brand to re-derive from: a form `fiber` is dropped and the line names the oatmeal', async () => {
        const oatmeal = await trace('oatmeal');
        expect(oatmeal.gathers.length).toBeGreaterThan(0);
        expect(await trace('oatmeal 10 g of fiber', { normalizedForm: 'fiber', brand: '' })).toEqual(oatmeal);
    });

    it('mid-name: the Chobani line keeps its words and loses only the number', async () => {
        const options = { normalizedForm: 'yogurt', brand: 'Chobani' };
        const named = await trace('a Chobani protein mixed berry yogurt', options);
        expect(named.aiParse).toBe(0);
        expect(await trace('a Chobani 20 g protein mixed berry yogurt', options)).toEqual(named);
    });

    it('a leading measure still reaches the parser as the amount (no AI parse, no move)', async () => {
        const measured = await trace('100g protein shake');
        expect(measured.aiParse).toBe(0);
        expect(measured.gathers.some(([q]) => /protein shake/.test(q))).toBe(true);
    });
});
