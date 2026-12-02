/**
 * A joined or hyphenated brand (`coffeemate`, `coffee-mate`) is respelled to its lexicon spelling at the
 * mapper's door, so every later stage reads the line the spaced spelling already gives (s479 W2).
 * The rule, its exclusions and the measurement: respellJoinedBrands() in ../brand-detector.ts.
 */

const mockGatherCandidates = jest.fn();

jest.mock('../../db', () => {
    const model = new Proxy({}, {
        get: (_t, verb: string) => jest.fn().mockResolvedValue(verb.startsWith('findMany') ? [] : null),
    });
    return { prisma: new Proxy({}, { get: () => model }) };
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

import { detectBrandInQuery, respellJoinedBrands } from '../brand-detector';
import { mapIngredientWithFallback } from '../map-ingredient-with-fallback';

describe('respellJoinedBrands()', () => {
    it.each([
        ['coffeemate zero sugar', 'coffee mate zero sugar', 'coffee mate'],
        ['coffee-mate zero sugar', 'coffee mate zero sugar', 'coffee mate'],
        ['2 tbsp GreatValue light mayo', '2 tbsp great value light mayo', 'great value'],
        ['great-value light mayo', 'great value light mayo', 'great value'],
        ['redbull sugar free', 'red bull sugar free', 'red bull'],
        ['taco (tacobell), 2', 'taco (taco bell), 2', 'taco bell'],
        ['chickfila sandwich', 'chick-fil-a sandwich', 'chick-fil-a'],
        ['half a bag of skinnypop', 'half a bag of skinny pop', 'skinny pop'],
    ])('%s -> %s', (line, respelled, brand) => {
        expect(detectBrandInQuery(line).matchedBrand).toBeNull();
        expect(respellJoinedBrands(line)).toBe(respelled);
        expect(detectBrandInQuery(respelled).matchedBrand).toBe(brand);
    });

    it('is idempotent', () => {
        const once = respellJoinedBrands('coffeemate and a chickfila sandwich');
        expect(respellJoinedBrands(once)).toBe(once);
    });

    it('targets a spelling the detector can find, and of two the spaced one', () => {
        expect(respellJoinedBrands('innout burger')).toBe('in-n-out burger'); // `in n out` is a lexicon entry the detector never reaches
        expect(respellJoinedBrands('landolakes butter')).toBe('landolakes butter'); // so is `land o lakes`, with no hyphen form to fall back to
        expect(respellJoinedBrands('poptarts')).toBe('pop tarts');
    });

    it.each([
        'coffee mate zero sugar', 'chick-fil-a sandwich', 'coca-cola', 'pop-tarts', 'yellowtail', 'fairlife chocolate milk', // already a lexicon spelling
        'coca cola', 'chick fil a sandwich', 'fair life chocolate milk', 'a homemade smash burger',                          // several words are never joined
        'sugar free jello', 'a hot dog at the cookout', 'clubhouse sandwich',                                    // ordinary words
        'ballpark nachos', 'starbucks sous-vide egg bites', 'hillshire black-forest ham', 'black-angus burger', 'store-brand milk', // ordinary phrases
        'no-name cola', 'over-the-top sundae', 'usda-choice ribeye', 'yum-yum sauce', 'zesty-italian dressing',
        'thinkthin bar', 'bulls-eye barbecue sauce',                                                                                        // the corpus writes them so
        '365everydayvalue peanut butter', 'rx bars',                                                                                          // digit-led; under 5 letters
        'supergreatvalue', 'greatvalues mayo', 'sugar-free pancake syrup', 'half-and-half', '', '2 eggs',                    // whole tokens only
    ])('leaves %j as typed', line => {
        expect(respellJoinedBrands(line)).toBe(line);
    });
});

describe('mapIngredientWithFallback() reads the respelled line', () => {
    async function gatherCallsFor(line: string, options: Record<string, unknown> = {}) {
        mockGatherCandidates.mockReset();
        mockGatherCandidates.mockResolvedValue([]);
        await mapIngredientWithFallback(line, { skipCache: true, skipSave: true, ...options } as never).catch(() => undefined);
        return mockGatherCandidates.mock.calls.map(c => [String(c[0]), String(c[2] ?? '')]);
    }

    it('solo: the joined line makes the same retrieval calls as the spaced one', async () => {
        const joined = await gatherCallsFor('coffeemate zero sugar');
        expect(joined.length).toBeGreaterThan(0);
        expect(joined).toEqual(await gatherCallsFor('coffee mate zero sugar'));
    });

    it('composite: the segmenter\'s normalizedForm and brand are respelled too', async () => {
        const joined = await gatherCallsFor('coffeemate zero sugar', { normalizedForm: 'coffeemate zero sugar', brand: 'coffeemate' });
        expect(joined.length).toBeGreaterThan(0);
        expect(joined).toEqual(await gatherCallsFor('coffee mate zero sugar', { normalizedForm: 'coffee mate zero sugar', brand: 'coffee mate' }));
        // the segmenter's two fields on their own: a line whose text is already spaced
        expect(await gatherCallsFor('coffee mate zero sugar', { normalizedForm: 'coffeemate zero sugar', brand: 'coffeemate' })).toEqual(joined);
    });
});
