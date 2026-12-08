/**
 * s456 CXL-1 — label_piece_estimate: a counted line (qty >= 2) on an OFF record whose
 * label serving holds >= 3 estimated 'piece' units bills qty x label / n instead of
 * qty x the whole serving. n = round(label / P), P < 200, lower-only.
 */

import { buildOffResult } from '../map-ingredient-with-fallback';
import { hydrateOffCandidate } from '../../openfoodfacts/hydrate';
import { getOrCreateAmbiguousServing } from '../ambiguous-unit-backfill';
import { parseOffServingSize } from '../../openfoodfacts/serving-resolver';
import { parseIngredientLine } from '../../parse/ingredient-line';

jest.mock('../../db', () => ({
    prisma: {
        $queryRaw: jest.fn().mockResolvedValue([]),
        fdcFood: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
        offFood: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
        aiGeneratedFood: {
            findMany: jest.fn().mockResolvedValue([]),
            findFirst: jest.fn().mockResolvedValue(null),
            findUnique: jest.fn().mockResolvedValue(null),
        },
        foodMapping: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    },
}));

jest.mock('../../openfoodfacts/hydrate', () => ({
    hydrateOffCandidate: jest.fn(),
}));

jest.mock('../ambiguous-unit-backfill', () => {
    const actual = jest.requireActual('../ambiguous-unit-backfill');
    return {
        ...actual,
        getOrCreateAmbiguousServing: jest.fn(),
    };
});

function makeCandidate(id: string, name: string) {
    return {
        id,
        source: 'openfoodfacts' as const,
        name,
        score: 1,
        foodType: 'generic',
        rawData: {},
    } as any;
}

function makeHydrated(id: string, foodName: string, servingSize: string, servingGrams: number) {
    const label = parseOffServingSize(servingSize, servingGrams);
    return {
        foodId: id,
        foodName,
        brandName: null,
        nutrientsPer100g: { calories: 400, protein: 10, carbs: 50, fat: 15 },
        servingGrams: label.grams,
        servingDescription: label.description,
        servingUnitCount: label.unitCount,
        packageQuantity: null,
        packageQuantityUnit: null,
    };
}

async function run(rawLine: string, foodName: string, servingSize: string, servingGrams: number, id = 'off_0038000438615') {
    (hydrateOffCandidate as jest.Mock).mockResolvedValue(makeHydrated(id, foodName, servingSize, servingGrams));
    const parsed = parseIngredientLine(rawLine);
    return buildOffResult(makeCandidate(id, foodName), parsed, 0.9, rawLine);
}


const PID = 'off_9300682065191';
type Row = [string, string, string, number, number];

async function runP(line: string, name: string, size: string, grams: number, p: number | { status: string }) {
    (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue(
        typeof p === 'number' ? { status: 'success', grams: p } : p,
    );
    return run(line, name, size, grams, PID);
}

beforeEach(() => {
    jest.clearAllMocks();
    (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue({ status: 'success', grams: 50 });
});

describe('label_piece_estimate — FIRES', () => {
    it('20 skittles on "1 portion (30 g)", P 2 -> 40 g', async () => {
        const r = await runP('20 skittles', 'skittles', '1 portion (30 g)', 30, 2);
        expect(r?.servingTier).toBe('label_piece_estimate');
        expect(r?.grams).toBeCloseTo(40, 1);
        expect(getOrCreateAmbiguousServing).toHaveBeenCalledWith(PID, 'skittles', 'piece', expect.anything());
    });
    const fires: Array<[string, string, string, number, number, number]> = [
        ['5 tic tacs', 'TIC TAC', '98.0g', 98, 1.5, 7.54],
        ['4 triscuits', 'Triscuit', '28.0g', 28, 4.67, 18.67],
        ['2 widgets', 'Widgets', '26 g', 26, 10, 17.33],
        ['2.5 widgets', 'Widgets', '30 g', 30, 5, 12.5],
    ];
    it.each(fires)('%s on "%s" %s', async (line, name, size, g, p, want) => {
        const r = await runP(line, name, size, g, p);
        expect(r?.servingTier).toBe('label_piece_estimate');
        expect(r?.grams).toBeCloseTo(want, 1);
    });
});

describe('label_piece_estimate — HOLDS (label_serving_default)', () => {
    const holds: Array<[string, string, string, number, number, number]> = [
        ['2 widgets', 'Widgets', '24 g', 24, 10, 48],
        ['2 widgets', 'Widgets', '32 g', 32, 20, 64],
        ['3 trader joes joe joes', "Joe-joe's", '25 g', 25, 12.5, 75],
        ['2 ball park franks', 'Franks', '53 g', 53, 45, 106],
        ['2 rxbar chocolate sea salt', 'Chocolate Sea Salt RXBAR', '52g', 52, 60, 104],
        ['2 turkey burgers no bun', 'Turkey Burgers', '151 g', 151, 75, 302],
        ['3 tamales', 'Tamales', '1 TAMAL, ABOUT (113 g)', 113, 113, 339],
    ];
    it.each(holds)('%s on "%s" %s, P %s', async (line, name, size, g, p, want) => {
        const r = await runP(line, name, size, g, p);
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(want, 0);
    });
    it('2 celsius on "1 can (355 ml)", P 200 -> not lpe (P < 200 guard)', async () => {
        const r = await runP('2 celsius', 'Celsius', '1 can (355 ml)', 355, 200);
        expect(r?.servingTier).not.toBe('label_piece_estimate');
    });
    it('2 monster energy on "24 fl oz (710 ml)", P 200 -> not lpe', async () => {
        const r = await runP('2 monster energy', 'Monster Energy', '24 fl oz (710 ml)', 710, 200);
        expect(r?.servingTier).not.toBe('label_piece_estimate');
    });
    it('estimator error -> 600 g label_serving_default', async () => {
        const r = await runP('20 skittles', 'skittles', '1 portion (30 g)', 30, { status: 'error' });
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(600, 0);
    });
});

describe('label_piece_estimate — CONTROLS (estimator not called)', () => {
    it('12 buffalo wings on "3 ONZ (84 g)" -> 408 seed_count_default', async () => {
        const r = await runP('12 buffalo wings', 'Buffalo wings', '3 ONZ (84 g)', 84, 20);
        expect(r?.servingTier).toBe('seed_count_default');
        expect(r?.grams).toBeCloseTo(408, 0);
        expect(getOrCreateAmbiguousServing).not.toHaveBeenCalled();
    });
    it('bare "skittles" -> not lpe', async () => {
        const r = await runP('skittles', 'skittles', '1 portion (30 g)', 30, 2);
        expect(r?.servingTier).not.toBe('label_piece_estimate');
    });
    it('"1 tic tac" -> not lpe', async () => {
        const r = await runP('1 tic tac', 'TIC TAC', '98.0g', 98, 1.5);
        expect(r?.servingTier).not.toBe('label_piece_estimate');
    });
});

describe('label_piece_estimate — a label that states ONE whole unit is never split (s457 CB)', () => {
    const blocked: Array<[string, string, string, number, number, number]> = [
        ['2 snickers', 'SNICKERS', '1 bar (44 g)', 44, 8.8, 88],
        ['2 butterfingers', 'Butterfinger', '1 bar (53.8 g)', 53.8, 10, 107.6],
        ['2 uncrustables', 'Uncrustables', '1 sandwich (58 g)', 58, 15, 116],
        ['2 red bulls', 'Red bull', '1 small can (250 ml)', 250, 50, 500],
        ['3 tamales', 'Tamales', '1 TAMAL, ABOUT (113 g)', 113, 20, 339],
    ];
    it.each(blocked)('%s on "%s" %s -> label_serving_default, estimator not called', async (line, name, size, g, p, want) => {
        const r = await runP(line, name, size, g, p);
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(want, 0);
        expect(getOrCreateAmbiguousServing).not.toHaveBeenCalled();
    });
    const stillFires: Array<[string, string, string, number, number, number]> = [
        ['10 cheez its', 'Cheez Its', '27 crackers (30 g)', 30, 1.15, 11.54],
        ['3 widgets', 'Widgets', '1 z (60 g)', 60, 20, 60],
        ['6 widgets', 'Widgets', '1 ONZ (28 g)', 28, 4, 24],
        ['8 widgets', 'Widgets', '1 serving (100 g)', 100, 12.5, 100],
        // CONTAINER words still split (rf-cb): a pack / can holds pieces.
        ['10 doritos', 'Doritos', '1 pack (30 g)', 30, 1.875, 18.75],
        ['12 pringles', 'pringles', '1 can (40 g)', 40, 1.8, 21.82],
        // KNOWN RESIDUAL: a Kit Kat "package" is one bar; the 'pieces' sibling borrow is the cause (design row).
        ['2 kit kats', 'Kit Kat', '1 package (42 g)', 42, 8.4, 16.8],
    ];
    it.each(stillFires)('%s on "%s" %s -> label_piece_estimate', async (line, name, size, g, p, want) => {
        const r = await runP(line, name, size, g, p);
        expect(r?.servingTier).toBe('label_piece_estimate');
        expect(r?.grams).toBeCloseTo(want, 1);
    });
});

describe('label_piece_estimate — every measure and container word still splits (rf-cb set pins)', () => {
    const words = ['serving', 'serve', 'portion', 'gram', 'onz', 'ounce', 'cup', 'tbsp', 'tsp', 'tablespoon', 'teaspoon',
        'scoop', 'tasse', 'mesure', 'package', 'pack', 'pkg', 'packet', 'pouch', 'bag', 'box', 'can', 'container',
        'carton', 'sachet', 'tube', 'roll', 'sleeve', 'tray', 'tub', 'bottle', 'jar', 'pot'];
    it.each(words)('"1 %s (60 g)" -> label_piece_estimate', async (w) => {
        const r = await runP('6 widgets', 'Widgets', `1 ${w} (60 g)`, 60, 10);
        expect(r?.servingTier).toBe('label_piece_estimate');
        expect(r?.grams).toBeCloseTo(60, 1);
    });
});

// s483 ES14 — package_label_whole_item: a count on a real-GTIN mass label of 1,000 g or more bills qty x a SEEDED
// whole item when the record's whole name is a seed and the label holds at least 5 of it (serving/package-one-item.ts).
// Measured: OFF 9120018531462 (`4009.0g`, FoodMapping key `hamburger`) billed 4,009 g for `una hamburguesa`.
// The model is never asked: every case below mocks a model answer of 120 g that must NOT be billed.
const asked = () => (getOrCreateAmbiguousServing as jest.Mock).mock.calls.length;

describe('package_label_whole_item — FIRES (qty x the seeded whole item, no model)', () => {
    const fires: Array<[string, string, string, number, number]> = [
        ['una hamburguesa', 'Hamburger', '4009.0g', 4009, 113],
        ['un hamburguesa', 'Hamburger', '4009.0g', 4009, 113],
        ['1 hamburguesa', 'Hamburger', '4009.0g', 4009, 113],
        ['hamburguesa', 'Hamburger', '4009.0g', 4009, 113],
        ['a hamburger', 'Hamburger', '4009.0g', 4009, 113],
        ['1 hamburger', 'Hamburger', '4009.0g', 4009, 113],
        ['hamburger', 'Hamburger', '4009.0g', 4009, 113],
        ['1.5 hamburgers', 'Hamburger', '4009.0g', 4009, 169.5],
        ['2 hamburgers', 'Hamburger', '4009.0g', 4009, 226],
        ['dos hamburguesas', 'Hamburger', '4009.0g', 4009, 226],
        ['una hamburguesa', 'Hamburguesa', '1 portion (1000 g)', 1000, 113],
        ['un durazno', 'Peach', '1000.0g', 1000, 150],
        ['tres duraznos', 'Peach', '1000.0g', 1000, 450],
        ['un mango ataulfo', 'Mango', '1680.0g', 1680, 336],
    ];
    it.each(fires)('%s on "%s" %s', async (line, name, size, g, want) => {
        const r = await runP(line, name, size, g, 120);
        expect(r?.servingTier).toBe('package_label_whole_item');
        expect(r?.grams).toBeCloseTo(want, 1);
        expect(asked()).toBe(0);
    });
});

describe('package_label_whole_item — HOLDS (no seed for the whole name: the label stays, no model)', () => {
    const holds: Array<[string, string, string, number]> = [
        ['una sandia', 'Watermelon', '4500.0g', 4500],
        ['1 cake', 'Cake', '1 serving (3770 g)', 3770],
        ['un widget', 'Widgets', '3000.0g', 3000],
        ['1 helado', 'Sweet Action, Ice Cream, Vegan Colorado Peach', '2091 g (4 OUNCES)', 2091],
        ['un pavo', 'Turkey', '5000.0g', 5000],
        ['una lechuga', 'Lettuce', '1000.0g', 1000],
        ['un mango ataulfo', 'Mango', '1679.0g', 1679],
        ['una lechuga', 'Lettuce Head', '2000.0g', 2000],
        ['1 cheeseburger', 'Cheeseburger', '2000.0g', 2000],
    ];
    it.each(holds)('%s on "%s" %s', async (line, name, size, g) => {
        const r = await runP(line, name, size, g, 120);
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(g, 0);
        expect(asked()).toBe(0);
    });
});

describe('package_label_whole_item — CONTROLS (the rule never fires)', () => {
    const controls: Array<[string, string, string, number, string]> = [
        ['un durazno', 'Peach', '999.0g', 999, 'a label under 1,000 g'],
        ['a powerade', 'Powerade', '1182.94mL', 1182.94, 'a volume label'],
        ['a powerade', 'Powerade', '1 serving (1000 ml)', 1000, 'a volume label'],
        ['a cheeseburger', 'Hamburger', '1 burger (2271 g)', 2271, 'a label that states one burger'],
        ['peaches', 'Peach', '1000.0g', 1000, 'a bare plural'],
        ['1 package hamburger', 'Hamburger', '4009.0g', 4009, 'a unit line'],
        ['un pollo', 'Chicken Breast', '1 portion (3175.144 g)', 3175.144, 'a part the line does not name'],
        ['una pechuga de pavo', 'Turkey Breast', '1500.0g', 1500, 'a part the line does not name in English'],
        ['half a peach', 'Peach', '1000.0g', 1000, 'a fraction (fraction-whole-item.ts owns it)'],
    ];
    it.each(controls)('%s on "%s" %s: %s', async (line, name, size, g) => {
        const r = await runP(line, name, size, g, 150);
        expect(r?.servingTier).not.toBe('package_label_whole_item');
    });
    it('a synthetic-barcode chain record keeps its label', async () => {
        (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue({ status: 'success', grams: 120 });
        const r = await run('una hamburguesa', 'Hamburger', '4009.0g', 4009, 'off_12345678901234567890');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(4009, 0);
    });
    it('2 widgets on a seedless package keeps rung (E): the piece estimate', async () => {
        const r = await runP('2 widgets', 'Widgets', '3000.0g', 3000, 100);
        expect(r?.servingTier).toBe('label_piece_estimate');
        expect(r?.grams).toBeCloseTo(200, 0);
    });
});
