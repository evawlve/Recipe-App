/**
 * resolveFoodDetails — fs_ branch (fatsecret retrieval lane).
 *
 * Regression lock for the flag-on eval failure where fs_ ids fell into the
 * AiGeneratedFood else-branch and returned all-zero nutritionPer100g
 * (n-mq-08 protein100=0.0). Also pins the store's key convention:
 * 'sugars' (plural) and 'sodium' in grams per 100g.
 */

const mockFsFindUnique = jest.fn();
const mockAiFindUnique = jest.fn();

jest.mock('../../db', () => ({
    prisma: {
        fatSecretFood: {
            findUnique: (...args: unknown[]) => mockFsFindUnique(...args),
        },
        aiGeneratedFood: {
            findUnique: (...args: unknown[]) => mockAiFindUnique(...args),
        },
    },
}));

import { resolveFoodDetails } from '../resolve-payload';

describe('resolveFoodDetails fs_ branch', () => {
    beforeEach(() => {
        mockFsFindUnique.mockReset();
        mockAiFindUnique.mockReset();
    });

    it('hydrates per-100g nutrition + serving options from FatSecretFood', async () => {
        mockFsFindUnique.mockResolvedValue({
            fsId: '9000000301',
            name: 'Test Cocoa Crunch Bar',
            brandName: 'Test Bars Co',
            nutrientsPer100g: {
                calories: 381, protein: 30.6, carbs: 37.9, fat: 12.1,
                fiber: 6.4, sugars: 4.7, sodium: 0.415,
            },
            defaultServingId: 'sv-bar',
            fetchedAt: new Date(),
            servings: [
                { servingId: 'sv-bar', description: '1 bar', measurementDescription: 'bar', grams: 57, volumeMl: null, numberOfUnits: 1, nutrients: {} },
                { servingId: 'sv-100', description: '100 g', measurementDescription: 'g', grams: 100, volumeMl: null, numberOfUnits: 100, nutrients: {} },
                { servingId: 'sv-null', description: '1 serving', measurementDescription: null, grams: null, volumeMl: null, numberOfUnits: 1, nutrients: {} },
            ],
        });

        const details = await resolveFoodDetails('fs_9000000301', '1 bar');

        expect(mockFsFindUnique).toHaveBeenCalledWith(expect.objectContaining({
            where: { fsId: '9000000301' },
        }));
        expect(mockAiFindUnique).not.toHaveBeenCalled();
        expect(details.source).toBe('fatsecret');
        expect(details.name).toBe('Test Cocoa Crunch Bar');
        expect(details.nutritionPer100g.kcal100).toBe(381);
        expect(details.nutritionPer100g.protein100).toBeCloseTo(30.6);
        expect(details.nutritionPer100g.sugar100).toBeCloseTo(4.7); // 'sugars' key
        expect(details.nutritionPer100g.sodium100).toBeCloseTo(0.415); // grams, not mg
        const barOption = details.servingOptions.find(o => o.label === '1 bar');
        expect(barOption).toBeDefined();
        expect(barOption!.grams).toBe(57);
        expect(barOption!.isDefault).toBe(true); // matchedServingDescription honored
        // gram-less servings must not produce 0g options
        expect(details.servingOptions.every(o => o.grams > 0)).toBe(true);
    });

    it('returns zeros without touching AiGeneratedFood when the fs row is missing', async () => {
        mockFsFindUnique.mockResolvedValue(null);
        const details = await resolveFoodDetails('fs_999');
        expect(details.nutritionPer100g.kcal100).toBe(0);
        expect(mockAiFindUnique).not.toHaveBeenCalled();
    });
});

/**
 * The macro-only recovery — fiber/sugar/sodium on FatSecret's "1 serving"
 * restaurant records.
 *
 * The row below is an INVENTED record (fs_9000000101) in the stored shape of
 * that class: empty panel, one gram-less serving carrying the nutrition. The
 * expected numbers are derived by the shared rule both lanes run
 * (recoverMacroOnlyServing(): grams = kcal / 2.0, each field per 100 g of
 * that weight, sodium mg -> g), so a drift here means the shared derivation
 * moved — the defect #324 fixed was the two lanes disagreeing on it.
 */
const MACRO_ONLY = {
    fsId: '9000000101',
    name: 'Test Stack Burger',
    brandName: 'Test Grill',
    // Not a stand-in for "we didn't fill this in". 3,472 of 24,124 FatSecretFood
    // rows are exactly this shape (measured on the box 2026-08-15); re-derive:
    // SELECT count(*) FROM "FatSecretFood" WHERE "nutrientsPer100g"::text = '{}';
    nutrientsPer100g: {},
    defaultServingId: '9000000102',
    fetchedAt: new Date(),
    servings: [{
        servingId: '9000000102',
        description: '1 serving',
        measurementDescription: null,
        // NULL grams is the whole reason derivePer100gFromServings() refuses
        // this record and the panel was never computed.
        grams: null,
        volumeMl: null,
        numberOfUnits: 1,
        // DB spelling: `carbohydrate` not `carbs`, `sugar` not `sugars`, and
        // sodium in MILLIGRAMS.
        nutrients: {
            calories: 460, protein: 21, carbohydrate: 44, fat: 22,
            fiber: 3, sugar: 9, sodium: 713,
            transFat: 0, cholesterol: 45, saturatedFat: 7,
        },
    }],
};

describe('resolveFoodDetails fs_ macro-only serving recovery', () => {
    beforeEach(() => {
        mockFsFindUnique.mockReset();
        mockAiFindUnique.mockReset();
    });

    it('bills fiber/sugar/sodium off the serving when the per-100g panel is empty', async () => {
        mockFsFindUnique.mockResolvedValue(MACRO_ONLY);

        const details = await resolveFoodDetails('fs_9000000101');

        // THE DEFECT: all three of these were 0 before the fix, because the
        // panel is `{}` and nothing downstream could repair a micro.
        // 460 kcal -> 230 g estimated: 3 g, 9 g and 713 mg per 230 g.
        expect(details.nutritionPer100g.fiber100).toBeCloseTo(1.3, 5);
        expect(details.nutritionPer100g.sugar100).toBeCloseTo(3.91, 5);
        expect(details.nutritionPer100g.sodium100).toBeCloseTo(0.31, 5);
    });

    it('matches the search lane field-for-field on the same record', async () => {
        mockFsFindUnique.mockResolvedValue(MACRO_ONLY);

        const details = await resolveFoodDetails('fs_9000000101');

        // The shared rule's own figures for this serving (2 dp, sodium 3 dp). Any
        // drift here means the two lanes have forked again, which is the failure
        // this fix exists to prevent — not a stale fixture to re-baseline.
        expect(details.nutritionPer100g).toEqual({
            kcal100: 200,
            protein100: 9.13,
            carbs100: 19.13,
            fat100: 9.57,
            fiber100: 1.3,
            sugar100: 3.91,
            sodium100: 0.31,
        });
    });

    it('flags the recovered figures as portion-estimated', async () => {
        mockFsFindUnique.mockResolvedValue(MACRO_ONLY);
        const details = await resolveFoodDetails('fs_9000000101');
        // The pair rule from recoverMacroOnlyServing's header: these per-100g
        // figures are arithmetic against an invented weight, admissible only
        // alongside a flag that says so. /api/foods/barcode is the caller that
        // needs it — /api/nlp/parse derives the same flag from the serving tier.
        expect(details.portionEstimated).toBe(true);
    });

    it("sets portionProvenance: 'borrowed' on the same branch, from the recovery's own tier", async () => {
        mockFsFindUnique.mockResolvedValue(MACRO_ONLY);
        const details = await resolveFoodDetails('fs_9000000101');
        // The ONE branch of this resolver that knows a serving tier: the recovery
        // returns `fs_serving_macros_only_est`, a BORROWED_OR_DEFAULTED member,
        // and `portionProvenanceForTier()` is the shared derivation — so
        // /api/foods/barcode can pass it through without a private mapping.
        expect(details.portionProvenance).toBe('borrowed');
    });

    it('OMITS the flag rather than sending false when the panel is real', async () => {
        mockFsFindUnique.mockResolvedValue({
            fsId: '1', name: 'Honest Food', brandName: null, defaultServingId: null, fetchedAt: new Date(),
            nutrientsPer100g: { calories: 100, protein: 1, carbs: 2, fat: 3, sodium: 0.1 },
            servings: [{ servingId: 's', description: '1 oz', measurementDescription: null, grams: 28, volumeMl: null, numberOfUnits: 1, nutrients: {} }],
        });
        const details = await resolveFoodDetails('fs_1');
        // Omitted, not false — an existing caller's response stays byte-identical.
        expect('portionEstimated' in details).toBe(false);
        // Same rule for the provenance field: no tier known, no key.
        expect('portionProvenance' in details).toBe(false);
    });

    it('converts serving sodium from mg to g, like both search-lane derivations', async () => {
        mockFsFindUnique.mockResolvedValue(MACRO_ONLY);
        const details = await resolveFoodDetails('fs_9000000101');
        // 713 mg on a 230 g serving is 310 mg/100 g. The wire is grams.
        expect(details.nutritionPer100g.sodium100).toBeLessThan(1);
        expect(details.nutritionPer100g.sodium100 * 1000).toBeCloseTo(310, 5);
    });

    it('injects no serving option — the recovery touches nutrition only', async () => {
        mockFsFindUnique.mockResolvedValue(MACRO_ONLY);
        const details = await resolveFoodDetails('fs_9000000101');

        // Deliberate, and the difference from the search lane, which DOES replace
        // its fabricated `100 g` with the record's own serving. Here the mapper's
        // `grams` already carries the portion and every mobile call site re-injects
        // metric options unconditionally, so changing this list is a client-visible
        // portion change rather than part of this defect. The list stays exactly
        // what deriveServingOptions() builds from an empty unit set.
        expect(details.servingOptions.some(o => o.label === '1 serving')).toBe(false);
        expect(details.servingOptions.some(o => o.grams === 230)).toBe(false);
        expect(details.servingOptions[0]).toEqual({ label: '100 g', grams: 100, type: 'weight', isDefault: true });
    });

    it('does NOT fire when the record has a weighed serving', async () => {
        // 291 rows are all-macro-zero WITH a usable weight (bottled water, a
        // zero-calorie soda). 0/0/0/0 is a CORRECT panel for those and must survive
        // untouched — the refutation recorded in the search-lane report §3.
        mockFsFindUnique.mockResolvedValue({
            fsId: '9000000401',
            name: 'Test Zero Cola (Bottle)',
            brandName: 'Test Beverages',
            nutrientsPer100g: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugars: 0, sodium: 0.014 },
            defaultServingId: 'sv-bottle',
            fetchedAt: new Date(),
            servings: [{
                servingId: 'sv-bottle', description: '1 bottle', measurementDescription: 'bottle',
                grams: 500, volumeMl: 500, numberOfUnits: 1,
                nutrients: { calories: 0, protein: 0, carbohydrate: 0, fat: 0, sodium: 70 },
            }],
        });

        const details = await resolveFoodDetails('fs_9000000401');

        // The panel's own sodium survives; the serving's 70 mg does not overwrite it.
        expect(details.nutritionPer100g.sodium100).toBeCloseTo(0.014, 5);
        expect(details.nutritionPer100g.kcal100).toBe(0);
        // The weighed 500 g bottle survived; nothing was recovered over it.
        expect(details.servingOptions.some(o => o.label === '1 bottle' && o.grams === 500)).toBe(true);
    });

    it('does NOT fire when the panel is populated, even with a gram-less serving', async () => {
        mockFsFindUnique.mockResolvedValue({
            fsId: '9000000501',
            name: 'Test Dark Sauce',
            brandName: null,
            nutrientsPer100g: { calories: 61, protein: 5.1, carbs: 8.9, fat: 0.1, fiber: 0.6, sugars: 2.3, sodium: 4.913 },
            defaultServingId: 'sv-x',
            fetchedAt: new Date(),
            servings: [{
                servingId: 'sv-x', description: '1 serving', measurementDescription: null,
                grams: null, volumeMl: null, numberOfUnits: 1,
                nutrients: { calories: 9, protein: 0.8, carbohydrate: 1.3, fat: 0.02, sodium: 737 },
            }],
        });

        const details = await resolveFoodDetails('fs_9000000501');

        // The stored panel wins. Had the recovery fired, sodium100 would be the
        // serving's 737 mg re-scaled, and the density would be wrong.
        expect(details.nutritionPer100g.sodium100).toBeCloseTo(4.913, 5);
        expect(details.nutritionPer100g.kcal100).toBe(61);
    });

    it('prefers the record default serving when several carry macros', async () => {
        // Parity with build-fatsecret-result.ts's macro-only branch, which prefers
        // defaultServingId. Prisma returns rows in no guaranteed order, so without
        // the hoist this record would recover off "1 small" instead. Affects 8 of
        // the 3,472 empty-panel rows (measured 2026-08-15).
        mockFsFindUnique.mockResolvedValue({
            fsId: '9000000601',
            name: 'Two Size Bowl',
            brandName: 'Chain',
            nutrientsPer100g: {},
            defaultServingId: 'sv-large',
            fetchedAt: new Date(),
            servings: [
                {
                    servingId: 'sv-small', description: '1 small', measurementDescription: null,
                    grams: null, volumeMl: null, numberOfUnits: 1,
                    nutrients: { calories: 200, protein: 10, carbohydrate: 20, fat: 5, sodium: 100 },
                },
                {
                    servingId: 'sv-large', description: '1 large', measurementDescription: null,
                    grams: null, volumeMl: null, numberOfUnits: 1,
                    nutrients: { calories: 400, protein: 20, carbohydrate: 40, fat: 10, sodium: 800 },
                },
            ],
        });

        const details = await resolveFoodDetails('fs_9000000601');

        // large: 400 kcal -> 200 g estimated -> 800 mg / 2 = 400 mg/100g = 0.4 g.
        // small would have given 100 mg on 100 g = 0.1 g.
        expect(details.nutritionPer100g.sodium100).toBeCloseTo(0.4, 5);
    });

    it('is inert when no serving carries macros at all', async () => {
        mockFsFindUnique.mockResolvedValue({
            fsId: '9000000701',
            name: 'Empty Everything',
            brandName: null,
            nutrientsPer100g: {},
            defaultServingId: null,
            fetchedAt: new Date(),
            servings: [{
                servingId: 'sv', description: '1 serving', measurementDescription: null,
                grams: null, volumeMl: null, numberOfUnits: 1, nutrients: null,
            }],
        });

        const details = await resolveFoodDetails('fs_9000000701');

        expect(details.nutritionPer100g.kcal100).toBe(0);
        // NULL since #134, not 0: this row's panel is `{}` and its one serving
        // carries no nutrients, so nothing declares a sodium figure. The macros
        // keep their 0 because `isDegenerateNutrition()` reads them as this
        // module's spelling of "unknown" — see resolve-payload.ts.
        expect(details.nutritionPer100g.sodium100).toBeNull();
        expect(details.name).toBe('Empty Everything');
    });
});
