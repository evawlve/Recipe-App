/**
 * resolveFoodDetails — the unmatched default comes from the record's own label
 * pointer, not from row order.
 *
 * The defect (Lane B S28 handoff, 2026-08-30): a barcode lookup passes no
 * `matchedServingDescription`, so `isDefault` fell to `servingOptions[0]` —
 * whatever row Prisma returned first. The powder Diego scanned led with its
 * `100 g` panel row while `FatSecretFood.defaultServingId` named its scoop row,
 * which never reached the response. The fixtures below are an INVENTED record
 * (fs_9000000801) in that shape: the 100 g row first, the scoop default second.
 *
 * The pointer is applied by label AND grams: the options list is deduped by
 * label alone, so a same-description sibling with different grams could
 * otherwise catch the default while claiming to be the package serving. When
 * no option agrees on both, the fallback stays options[0] — honest beats close.
 */

const mockFsFindUnique = jest.fn();
const mockOffFindUnique = jest.fn();
const mockAiFindUnique = jest.fn();

jest.mock('../../db', () => ({
    prisma: {
        fatSecretFood: {
            findUnique: (...args: unknown[]) => mockFsFindUnique(...args),
        },
        offFood: {
            findUnique: (...args: unknown[]) => mockOffFindUnique(...args),
        },
        aiGeneratedFood: {
            findUnique: (...args: unknown[]) => mockAiFindUnique(...args),
        },
    },
}));

import { resolveFoodDetails } from '../resolve-payload';

/** An INVENTED powder record (fs_9000000801): the 100 g panel row sorts FIRST,
 *  the declared default second. */
const POWDER = {
    fsId: '9000000801',
    name: 'Test Collagen Powder',
    brandName: 'Test Wellness',
    nutrientsPer100g: { calories: 389, protein: 61, carbs: 24, fat: 4.5 },
    defaultServingId: '9000000802',
    fetchedAt: new Date(),
    servings: [
        { servingId: '0', description: '100 g', measurementDescription: 'g', grams: 100, volumeMl: null, numberOfUnits: 100, nutrients: {} },
        { servingId: '9000000802', description: '1 scoop', measurementDescription: 'scoop', grams: 24, volumeMl: null, numberOfUnits: 1, nutrients: {} },
    ],
};

describe('resolveFoodDetails — unmatched default takes the FS defaultServingId row', () => {
    beforeEach(() => {
        mockFsFindUnique.mockReset();
        mockOffFindUnique.mockReset();
        mockAiFindUnique.mockReset();
    });

    it('the unmatched-barcode path: default is the label serving, not options[0]', async () => {
        mockFsFindUnique.mockResolvedValue(POWDER);

        // No matchedServingDescription — exactly the /api/foods/barcode call shape.
        const details = await resolveFoodDetails('fs_9000000801');

        const scoop = details.servingOptions.find(o => o.label === '1 scoop');
        const panel = details.servingOptions.find(o => o.label === '100 g');
        expect(scoop).toBeDefined();
        expect(scoop!.isDefault).toBe(true);
        expect(scoop!.grams).toBe(24);
        expect(panel!.isDefault).toBe(false);
        // Exactly one default, ever.
        expect(details.servingOptions.filter(o => o.isDefault)).toHaveLength(1);
    });

    it('a MATCHED description still outranks the label pointer', async () => {
        mockFsFindUnique.mockResolvedValue(POWDER);

        const details = await resolveFoodDetails('fs_9000000801', '100 g');

        expect(details.servingOptions.find(o => o.label === '100 g')!.isDefault).toBe(true);
        expect(details.servingOptions.find(o => o.label === '1 scoop')!.isDefault).toBe(false);
    });

    it('no defaultServingId: the options[0] fallback is unchanged', async () => {
        mockFsFindUnique.mockResolvedValue({ ...POWDER, defaultServingId: null });

        const details = await resolveFoodDetails('fs_9000000801');

        expect(details.servingOptions[0].isDefault).toBe(true);
    });

    it('a stale defaultServingId that names no row falls back to options[0]', async () => {
        mockFsFindUnique.mockResolvedValue({ ...POWDER, defaultServingId: 'gone-404' });

        const details = await resolveFoodDetails('fs_9000000801');

        expect(details.servingOptions[0].isDefault).toBe(true);
        expect(details.servingOptions.filter(o => o.isDefault)).toHaveLength(1);
    });

    it('a same-description sibling with different grams cannot catch the default', async () => {
        // The options list is deduped by label, keeping the FIRST '1 serving'
        // (50 g). The pointer names the 28 g one. A label-only match would mark
        // the 50 g option as "the package serving" — wrong grams under a right
        // label. The grams guard refuses it and the default falls to options[0].
        // Population this protects (measured 2026-08-30, box read-only): 10
        // FatSecretFood rows have such a collision.
        mockFsFindUnique.mockResolvedValue({
            ...POWDER,
            defaultServingId: 'c',
            servings: [
                { servingId: 'a', description: '1 cup', measurementDescription: null, grams: 120, volumeMl: null, numberOfUnits: 1, nutrients: {} },
                { servingId: 'b', description: '1 serving', measurementDescription: null, grams: 50, volumeMl: null, numberOfUnits: 1, nutrients: {} },
                { servingId: 'c', description: '1 serving', measurementDescription: null, grams: 28, volumeMl: null, numberOfUnits: 1, nutrients: {} },
            ],
        });

        const details = await resolveFoodDetails('fs_9000000801');

        expect(details.servingOptions[0].label).toBe('1 cup');
        expect(details.servingOptions[0].isDefault).toBe(true);
        expect(details.servingOptions.find(o => o.label === '1 serving')!.isDefault).toBe(false);
        expect(details.servingOptions.filter(o => o.isDefault)).toHaveLength(1);
    });

    it('a record with NO usable label serving still answers: the macro-only class keeps its fabricated default', async () => {
        // The macro-only restaurant shape (invented record fs_9000000101): empty
        // panel, one gram-less serving, and a defaultServingId pointing AT that
        // gram-less row. The grams filter refuses it, so the fabricated metric
        // set keeps options[0] = 100 g.
        mockFsFindUnique.mockResolvedValue({
            fsId: '9000000101',
            name: 'Test Stack Burger',
            brandName: 'Test Grill',
            nutrientsPer100g: {},
            defaultServingId: '9000000102',
            fetchedAt: new Date(),
            servings: [{
                servingId: '9000000102',
                description: '1 serving',
                measurementDescription: null,
                grams: null,
                volumeMl: null,
                numberOfUnits: 1,
                nutrients: { calories: 460, protein: 21, carbohydrate: 44, fat: 22 },
            }],
        });

        const details = await resolveFoodDetails('fs_9000000101');

        expect(details.servingOptions.length).toBeGreaterThan(0);
        expect(details.servingOptions[0].isDefault).toBe(true);
        expect(details.servingOptions[0].label).toBe('100 g');
        expect(details.servingOptions.filter(o => o.isDefault)).toHaveLength(1);
    });
});

describe('resolveFoodDetails — the OFF label pointer (servingGrams) marks the default', () => {
    beforeEach(() => {
        mockFsFindUnique.mockReset();
        mockOffFindUnique.mockReset();
        mockAiFindUnique.mockReset();
    });

    const OFF_BASE = {
        barcode: '0000000000017',
        name: 'Sea Salt Pretzel Thins',
        brandName: 'Snack Factory',
        nutrientsPer100g: { calories: 393, protein: 10.7, carbs: 82.1, fat: 3.6 },
        servingSize: '11 pretzels (28g)',
        servingGrams: 28,
        servings: [
            { description: '100 g', grams: 100 },
            { description: '11 pretzels (28g)', grams: 28 },
        ],
    };

    it('unmatched: the row agreeing with servingGrams is the default', async () => {
        mockOffFindUnique.mockResolvedValue(OFF_BASE);

        const details = await resolveFoodDetails('off_0000000000017');

        const label = details.servingOptions.find(o => o.label === '11 pretzels (28g)');
        expect(label!.isDefault).toBe(true);
        expect(details.servingOptions.find(o => o.label === '100 g')!.isDefault).toBe(false);
    });

    it('the agreement is an epsilon, not float equality', async () => {
        // OffServing.grams and OffFood.servingGrams are parsed independently and
        // can disagree in the last decimal. 28.005 must still read as "the
        // 28 g label serving" — an === here silently reverts the whole fix for
        // any row with float noise, and the appended row (exactly 28) would
        // catch the default instead.
        mockOffFindUnique.mockResolvedValue({
            ...OFF_BASE,
            servings: [{ description: '15 chips', grams: 28.005 }],
        });

        const details = await resolveFoodDetails('off_0000000000017');

        expect(details.servingOptions.find(o => o.label === '15 chips')!.isDefault).toBe(true);
        expect(details.servingOptions.filter(o => o.isDefault)).toHaveLength(1);
    });

    it('the appended servingSize row can be the default when no stored row matches', async () => {
        mockOffFindUnique.mockResolvedValue({
            ...OFF_BASE,
            servingSize: '1 portion (15ml)',
            servingGrams: 15,
            servings: [{ description: '1 pretzel', grams: 5 }],
        });

        const details = await resolveFoodDetails('off_0000000000017');

        // The appended unit is grams-identical to servingGrams by construction.
        expect(details.servingOptions.find(o => o.label === '1 portion (15ml)')!.isDefault).toBe(true);
    });

    it('servingGrams agreeing with NO unit keeps the options[0] fallback', async () => {
        // A row label containing 'serving' blocks the append, and no stored row
        // is within the epsilon — the pointer resolves nothing and today's
        // fallback answers.
        mockOffFindUnique.mockResolvedValue({
            ...OFF_BASE,
            servingSize: '1 serving (28g)',
            servingGrams: 28,
            servings: [{ description: '1 serving pack', grams: 50 }],
        });

        const details = await resolveFoodDetails('off_0000000000017');

        expect(details.servingOptions[0].label).toBe('1 serving pack');
        expect(details.servingOptions[0].isDefault).toBe(true);
        expect(details.servingOptions.filter(o => o.isDefault)).toHaveLength(1);
    });

    it('no servingGrams: the options[0] fallback is unchanged', async () => {
        mockOffFindUnique.mockResolvedValue({
            ...OFF_BASE,
            servingSize: null,
            servingGrams: null,
        });

        const details = await resolveFoodDetails('off_0000000000017');

        expect(details.servingOptions[0].isDefault).toBe(true);
        expect(details.servingOptions.filter(o => o.isDefault)).toHaveLength(1);
    });
});
