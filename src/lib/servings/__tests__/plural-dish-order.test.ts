/**
 * pluralDishOrderGrams() (s487 PLURAL-3): a plural Spanish dish line with no number that buildOffResult() billed under
 * an order of three bills three pieces. Record names and serving labels below are the OFF records the measured lines
 * ride live (deploy 83, warm nosave, 2026-12-10) or invented OFF-shaped rows. Grams only.
 */

import { pluralDishOrderGrams, pluralDishRowForLine, PLURAL_DISH_ORDERS, PLURAL_DISH_COUNT } from '../plural-dish-order';
import { isBareUnitlessQty1 } from '../bare-query-guard';
import { parseIngredientLine } from '../../parse/ingredient-line';
import { extractLabelServingUnit } from '../../mapping/count-label';
import { isBorrowedOrDefaultedTier, isFloorTier, portionProvenanceForTier } from '../../mapping/serving-ai-tiers';
import { buildOffResult } from '../../mapping/map-ingredient-with-fallback';
import { hydrateOffCandidate } from '../../openfoodfacts/hydrate';
import { getOrCreateAmbiguousServing } from '../../mapping/ambiguous-unit-backfill';

jest.mock('../../db', () => ({
    prisma: {
        $queryRaw: jest.fn().mockResolvedValue([]),
        fdcFood: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
        offFood: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
        aiGeneratedFood: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(null) },
        foodMapping: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    },
}));
jest.mock('../../openfoodfacts/hydrate', () => ({ hydrateOffCandidate: jest.fn() }));
jest.mock('../../mapping/ambiguous-unit-backfill', () => {
    const actual = jest.requireActual('../../mapping/ambiguous-unit-backfill');
    return { ...actual, getOrCreateAmbiguousServing: jest.fn() };
});

/** label: an OFF serving description `N <word> (G g)`; the per-piece grams are G / N, as buildOffResult() reads them. */
function run(line: string, foodName: string, grams: number, label: [number, string, number] | null = null) {
    const parsed = parseIngredientLine(line);
    const labelUnitWord = label ? extractLabelServingUnit(`${label[0]} ${label[1]} (${label[2]} g)`) : null;
    const perLabelUnitGrams = label ? label[2] / label[0] : null;
    return pluralDishOrderGrams({ grams, bareRequest: isBareUnitlessQty1(parsed, line), rawLine: line, foodName, labelUnitWord, perLabelUnitGrams });
}

describe('pluralDishOrderGrams', () => {
    // [line, record, billed grams, label, expected grams, key, source]
    const FIRES: Array<[string, string, number, [number, string, number] | null, number, string, string]> = [
        ['taquitos', 'Taquitos', 96, [2, 'TAQUITOS', 96], 144, 'taquito', 'label'],
        ['unos taquitos', 'Taquitos', 96, [2, 'TAQUITOS', 96], 144, 'taquito', 'label'],
        ['taquitos dorados', 'Taquitos dorados', 15, [1, 'Pieces', 15], 84.9, 'taquito', 'seed'],
        ['taquitos de papa', 'Taquitos de papa', 47, null, 84.9, 'taquito', 'seed'],
        ['tacos', 'Tacos', 128, [2, 'TACOS', 128], 192, 'taco', 'label'],
        ['unos tacos', 'Tacos', 128, [2, 'TACOS', 128], 192, 'taco', 'label'],
        ['tacos sin cebolla', 'Tacos', 128, [2, 'TACOS', 128], 192, 'taco', 'label'],
        ['tacos de pollo', 'Pollo Adobo Tacos', 183, [6.5, 'ONZ', 183], 192, 'taco', 'seed'],
        ['flautas', 'Flautas', 100, [1, 'FLAUTA', 100], 300, 'flauta', 'label'],
        ['flautas de pollo', 'Flautas de pollo', 100, null, 234, 'flauta', 'seed'],
        ['enchiladas', 'Enchiladas', 133, [2, 'ENCHILADAS', 133], 199.5, 'enchilada', 'label'],
        ['enchiladas de pollo', 'Chicken Enchiladas', 80, null, 405, 'enchilada', 'seed'],
        ['enchiladas suizas', 'Enchiladas suizas', 100, null, 405, 'enchilada', 'seed'],
        ['empanadas', 'Empanadas', 112, [4, 'ONZ', 112], 213, 'empanada', 'seed'],
        ['quesadillas', 'Quesadilla', 113, [1, 'QUESADILLA', 113], 339, 'quesadilla', 'label'],
        ['tamales', 'Tamale', 113.4, null, 210, 'tamal', 'seed'],
        ['tamales de puerco', 'Tamales De Puerco Picante', 114, [2, 'tamales', 114], 171, 'tamal', 'label'],
        ['unos tamales', 'Tamales', 113, [1, 'TAMAL', 113], 210, 'tamal', 'seed'],
        ['tamales rojos', 'Tamale', 113.4, null, 210, 'tamal', 'seed'],
    ];
    it.each(FIRES)('bills `%s` on %s (%d g) an order of three', (line, food, grams, label, want, key, source) => {
        const r = run(line, food, grams, label);
        expect(r).not.toBeNull();
        expect(r!.grams).toBeCloseTo(want, 1);
        expect(r!.key).toBe(key);
        expect(r!.source).toBe(source);
    });

    // Counts, units, the article-plus-unit order, English word orders and English tails, singulars, BARE-DISH's rows and brands keep their bill.
    const KEEPS: Array<[string, string]> = [
        ['3 tacos', 'Tacos'], ['taquitos 4', 'Taquitos'], ['dos tamales', 'Tamale'], ['tres taquitos', 'Taquitos'], ['2 enchiladas', 'Enchiladas'], ['dos tamales de pollo', 'Tamale'],
        ['una orden de taquitos', 'Taquitos'], ['orden de taquitos', 'Taquitos'], ['media orden de taquitos', 'Taquitos'], ['un plato de enchiladas', 'Enchiladas'],
        ['chicken enchiladas', 'Chicken Enchiladas'], ['beef tacos', 'Tacos'], ['tacos no onions', 'Tacos'], ['tacos with cheese', 'Tacos'], ['street tacos', 'Tacos'],
        ['taco', 'Tacos'], ['un taco', 'Tacos'], ['una enchilada', 'Enchiladas'], ['un tamal', 'Tamale'], ['taquito', 'Taquitos'],
        ['ceviche', 'Ceviche'], ['arroz con pollo', 'Arroz con pollo'], ['sopes', 'Sopes'], ['tostadas', 'Tostadas'], ['molletes', 'Molletes'],
        ['empanadas dulces', 'Empanadas De Cajeta'], ['taco bell tacos', 'Tacos'], ['chilaquiles', 'Chilaquiles'],
    ];
    it.each(KEEPS)('keeps `%s` on %s', (line, food) => {
        expect(run(line, food, 50)).toBeNull();
    });

    it('keeps the bill when the record is not the dish', () => {
        expect(run('tacos de papa', 'Pan de papa', 100)).toBeNull();
        expect(run('tacos de oreja', 'Taco Shells', 30)).toBeNull();
        expect(run('tacos de guisado', 'Taco Filling', 100)).toBeNull();
        expect(run('tacos', 'Taco seasoning mix', 28)).toBeNull();
        expect(run('enchiladas verdes', 'Chilaquiles Verdes', 100)).toBeNull();
        expect(run('enchiladas', 'Enchilada sauce', 60)).toBeNull();
        expect(run('enchiladas de pollo', 'Consome de Pollo', 100)).toBeNull();
        expect(run('enchiladas potosinas', 'Tortilla', 47)).toBeNull();
        expect(run('tamales', 'Hot tamales', 40)).toBeNull();
        expect(run('tacos', 'Fancy shredded taco blend cheese', 28)).toBeNull();
        expect(run('tacos de carne', 'Beef taco meat', 56)).toBeNull();
        expect(run('tacos', 'Beef taco pizza', 100)).toBeNull();
        expect(run('enchiladas', 'Chicken enchilada burrito', 100)).toBeNull();
        expect(run('tacos', 'Taco sauces', 15)).toBeNull();
        expect(run('tamales', 'Tamal masa harina', 30)).toBeNull();
        expect(run('quesadillas', 'Queso quesadilla', 28)).toBeNull();
        expect(run('taquitos', 'Mini taquitos', 85)).toBeNull();
        expect(run('flautas', 'Salsa para flautas', 30)).toBeNull();
        expect(run('empanadas', 'Discos para empanadas', 50)).toBeNull();
    });

    it('reads the record label only when it counts the dish, or generic pieces inside the band', () => {
        // A generic piece under the row's p10 is a mini: the seed answers.
        expect(run('taquitos', 'Taquitos', 15, [1, 'Pieces', 15])!.source).toBe('seed');
        expect(run('taquitos', 'Taquitos', 15, [3, 'pieces', 90])!).toMatchObject({ grams: 90, source: 'label' });
        // A tamal label outside the owner band [45.5, 94.5] g: the seed (70 g) answers.
        expect(run('tamales', 'Tamales', 100, [1, 'tamal', 140])!).toMatchObject({ grams: 210, source: 'seed' });
        expect(run('tamales', 'Tamales', 100, [2, 'tamales', 180])!).toMatchObject({ grams: 270, source: 'label' });
    });

    it('only ever raises', () => {
        expect(run('tacos', 'Tacos', 192, [2, 'TACOS', 128])).toBeNull();
        expect(run('tacos de asada', 'Carne asada tacos', 554, [0.5, 'CONTAINER', 554])).toBeNull();
        expect(run('tamales', 'Tamale', 209.9)).toMatchObject({ grams: 210 });
    });

    it('reads a line by its first word', () => {
        expect(pluralDishRowForLine('Taquitos Dorados')?.key).toBe('taquito');
        expect(pluralDishRowForLine('unas enchiladas de pollo')?.key).toBe('enchilada');
        expect(pluralDishRowForLine('chicken enchiladas')).toBeNull();
    });

    it('holds exactly the measured rows', () => {
        expect(PLURAL_DISH_COUNT).toBe(3);
        expect(PLURAL_DISH_ORDERS.map((r) => [r.key, r.lo, r.hi, r.seed])).toEqual([
            ['taquito', 28.0, null, 28.3], ['taco', 20.0, null, 64.0], ['flauta', 71.0, null, 78.0], ['enchilada', 73.9, null, 135.0],
            ['empanada', 22.9, null, 71.0], ['quesadilla', 63.0, null, 113.0], ['tamal', 45.5, 94.5, 70],
        ]);
    });

    it('is off under the bare-guard kill switch', () => {
        const prev = process.env.OFF_BARE_SERVING_GUARD;
        process.env.OFF_BARE_SERVING_GUARD = '0';
        try {
            expect(run('taquitos', 'Taquitos', 96, [2, 'TAQUITOS', 96])).toBeNull();
        } finally {
            if (prev === undefined) delete process.env.OFF_BARE_SERVING_GUARD; else process.env.OFF_BARE_SERVING_GUARD = prev;
        }
    });

    it('is a defaulted tier on the wire, not a floor', () => {
        expect(isBorrowedOrDefaultedTier('plural_dish_order')).toBe(true);
        expect(isFloorTier('plural_dish_order')).toBe(false);
        expect(portionProvenanceForTier('plural_dish_order')).toBe('borrowed');
    });
});

describe('buildOffResult on the records the plural dish lines ride', () => {
    beforeEach(() => {
        (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue({ status: 'error', error: 'declined' });
    });
    async function bill(line: string, id: string, name: string, servingGrams: number | null, servingDescription: string | null, servingUnitCount = 1) {
        (hydrateOffCandidate as jest.Mock).mockResolvedValue({
            foodId: id, foodName: name, brandName: null,
            nutrientsPer100g: { calories: 9 * 4 + 22 * 4 + 9 * 9, protein: 9, carbs: 22, fat: 9 },
            servingGrams, servingDescription, servingUnitCount,
            packageQuantity: null, packageQuantityUnit: null,
        });
        const parsed = parseIngredientLine(line);
        const cand = { id, source: 'openfoodfacts', name, score: 1, foodType: 'generic', rawData: {} } as any;
        return buildOffResult(cand, parsed, 0.9, line);
    }
    it('bills `taquitos` three of its two-taquito label', async () => {
        const r = await bill('taquitos', 'off_1000000000079', 'Taquitos', 96, '2 TAQUITOS (96 g)', 2);
        expect(r?.servingTier).toBe('plural_dish_order');
        expect(r?.grams).toBe(144);
    });
    it('bills `taquitos dorados` three seed taquitos over its one 15 g piece', async () => {
        const r = await bill('taquitos dorados', 'off_1000000000086', 'Taquitos dorados', 15, '1 Pieces (15 g)', 1);
        expect(r?.servingTier).toBe('plural_dish_order');
        expect(r?.grams).toBeCloseTo(84.9, 1);
    });
    it('bills `flautas` three of its one-flauta label', async () => {
        const r = await bill('flautas', 'off_1000000000093', 'Flautas', 100, '1 FLAUTA (100 g)', 1);
        expect(r?.servingTier).toBe('plural_dish_order');
        expect(r?.grams).toBe(300);
    });
    it('keeps a counted line on its own rungs (`3 tacos`)', async () => {
        const r = await bill('3 tacos', 'off_1000000000109', 'Tacos', 128, '2 TACOS (128 g)', 2);
        expect(r?.servingTier).not.toBe('plural_dish_order');
    });
    it('keeps an English word order (`chicken enchiladas`)', async () => {
        const r = await bill('chicken enchiladas', 'off_1000000000116', 'Chicken Enchiladas', 133, '2 ENCHILADAS (133 g)', 2);
        expect(r?.servingTier).not.toBe('plural_dish_order');
    });
    it('keeps a singular (`un taco`)', async () => {
        const r = await bill('un taco', 'off_1000000000123', 'Tacos', 128, '2 TACOS (128 g)', 2);
        expect(r?.servingTier).not.toBe('plural_dish_order');
    });
});
