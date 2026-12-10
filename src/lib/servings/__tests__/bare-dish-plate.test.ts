/**
 * bareDishPlateGrams() (s487 BARE-DISH): a bare Spanish dish line that buildOffResult() billed under a plate bills one
 * plate. Record names and serving labels below are the OFF records the measured lines ride live (deploy 83, warm
 * nosave, 2026-12-10) or invented OFF-shaped rows. Grams only.
 */

import { bareDishPlateGrams, BARE_DISH_PLATES } from '../bare-dish-plate';
import { isBareUnitlessQty1 } from '../bare-query-guard';
import { parseIngredientLine } from '../../parse/ingredient-line';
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

function run(line: string, foodName: string, grams: number = 100) {
    const parsed = parseIngredientLine(line);
    return bareDishPlateGrams({ grams, bareRequest: isBareUnitlessQty1(parsed, line), rawLine: line, foodName });
}

describe('bareDishPlateGrams', () => {
    const FIRES: Array<[string, string, number, number, string]> = [
        ['ceviche', 'Ceviche', 85, 300, 'ceviche'],
        ['un ceviche', 'Ceviche', 85, 300, 'ceviche'],
        ['ceviche de pescado', 'Ceviche de pescado', 100, 300, 'ceviche'],
        ['arroz con pollo', 'Arroz con pollo', 100, 350, 'arroz con pollo'],
        ['Arroz con pollo', 'Arroz con pollo', 100, 350, 'arroz con pollo'],
        ['un arroz con pollo', 'Arroz con pollo', 100, 350, 'arroz con pollo'],
        ['pollo en mole', 'Pollo con Mole', 100, 250, 'pollo en mole'],
        ['pollo con mole', 'Pollo con Mole', 100, 250, 'pollo en mole'],
        ['mole de pollo', 'Pollo con Mole', 100, 250, 'pollo en mole'],
        ['camarones a la diabla', 'Shrimp', 85, 250, 'camarones a la diabla'],
        ['coctel de camaron', 'Mexican Style Shrimp Cocktail', 141, 227, 'coctel de camaron'],
        ['cóctel de camarón', 'Mexican Style Shrimp Cocktail', 141, 227, 'coctel de camaron'],
        ['coctel de camarones', 'Mexican Style Shrimp Cocktail', 141, 227, 'coctel de camaron'],
    ];
    it.each(FIRES)('bills `%s` on %s (%d g) one plate', (line, food, grams, plate, key) => {
        expect(run(line, food, grams)).toEqual({ grams: plate, key });
    });

    // Item 85a (a plural dish with no number), counts, units, English twins, other dishes and brands keep their bill.
    const KEEPS: Array<[string, string]> = [
        ['un plato de ceviche', 'Ceviche'], ['una orden de ceviche', 'Ceviche'], ['un plato de arroz con pollo', 'Arroz con pollo'],
        ['un vaso de coctel de camaron', 'Mexican Style Shrimp Cocktail'], ['una taza de arroz con pollo', 'Arroz con pollo'],
        ['2 ceviches', 'Ceviche'], ['dos ceviches', 'Ceviche'], ['1 ceviche', 'Ceviche'], ['ceviches', 'Ceviche'],
        ['taquitos', 'Taquitos'], ['tamales', 'Tamales'], ['dos tamales', 'Tamales'], ['3 tacos', 'Tacos'],
        ['chicken and rice', 'Chicken and rice'], ['shrimp cocktail', 'Shrimp Cocktail'], ['a shrimp cocktail', 'Shrimp Cocktail'],
        ['chicken mole', 'Chicken Mole'], ['a ceviche', 'Ceviche'], ['ceviche tostada', 'Ceviche'], ['una tostada de ceviche', 'Ceviche'],
        ['ceviche de camaron', 'Ceviche'], ['arroz con pollo goya', 'Arroz con pollo'], ['arroz', 'Arroz con pollo'], ['mole', 'Pollo con Mole'],
        ['una torta de jamon', 'Ham sandwich'], ['un huarache', 'Huarache'], ['birria', 'Birria'], ['huevos rancheros', 'Huevos rancheros'],
        ['arroz con frijoles', 'Beans and rice'], ['arroz con leche', 'Arroz con leche'],
    ];
    it.each(KEEPS)('keeps `%s` on %s', (line, food) => {
        expect(run(line, food)).toBeNull();
    });

    it('keeps the bill when the record is not the dish', () => {
        expect(run('ceviche', 'Tostadas')).toBeNull();
        expect(run('arroz con pollo', 'Arroz')).toBeNull();
        expect(run('pollo en mole', 'Pechuga de pollo')).toBeNull();
        expect(run('pollo en mole', 'Mole Poblano Paste')).toBeNull();
        expect(run('pollo en mole', 'Pasta de mole')).toBeNull();
        expect(run('arroz con pollo', 'Arroz con pollo seasoning mix')).toBeNull();
        expect(run('coctel de camaron', 'Coctel sauce')).toBeNull();
        // s487 refute-baredish: the OFF names a re-drawn retrieval could land on (a jar of mole, chips, a marinade, a noodle cup, fruit).
        expect(run('pollo en mole', 'Mole Negro')).toBeNull();
        expect(run('pollo con mole', 'Mole poblano')).toBeNull();
        expect(run('ceviche', 'Ceviche marinade')).toBeNull();
        expect(run('ceviche', 'Ceviche plantain chips')).toBeNull();
        expect(run('ceviche', 'Ceviche tostadas')).toBeNull();
        expect(run('camarones a la diabla', 'Shrimp Chips')).toBeNull();
        expect(run('camarones a la diabla', 'Shrimp ramen noodle soup')).toBeNull();
        expect(run('camarones a la diabla', 'Dried shrimp')).toBeNull();
        expect(run('coctel de camaron', 'Fruit cocktail')).toBeNull();
    });

    it('only ever raises', () => {
        expect(run('ceviche', 'Ceviche', 300)).toBeNull();
        expect(run('ceviche', 'Ceviche', 454)).toBeNull();
        expect(run('arroz con pollo', 'Arroz con pollo', 349.9)).toEqual({ grams: 350, key: 'arroz con pollo' });
    });

    it('holds exactly the measured rows', () => {
        expect(BARE_DISH_PLATES.map((r) => [r.key, r.grams])).toEqual([
            ['ceviche', 300], ['arroz con pollo', 350], ['pollo en mole', 250], ['camarones a la diabla', 250], ['coctel de camaron', 227],
        ]);
    });

    it('is off under the bare-guard kill switch', () => {
        const prev = process.env.OFF_BARE_SERVING_GUARD;
        process.env.OFF_BARE_SERVING_GUARD = '0';
        try {
            expect(run('ceviche', 'Ceviche', 85)).toBeNull();
        } finally {
            if (prev === undefined) delete process.env.OFF_BARE_SERVING_GUARD; else process.env.OFF_BARE_SERVING_GUARD = prev;
        }
    });

    it('is a defaulted tier on the wire, not a floor', () => {
        expect(isBorrowedOrDefaultedTier('bare_dish_plate')).toBe(true);
        expect(isFloorTier('bare_dish_plate')).toBe(false);
        expect(portionProvenanceForTier('bare_dish_plate')).toBe('borrowed');
    });
});

describe('buildOffResult on the records the bare dish lines ride', () => {
    beforeEach(() => {
        (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue({ status: 'error', error: 'declined' });
    });
    async function bill(line: string, id: string, name: string, servingGrams: number | null, servingDescription: string | null) {
        (hydrateOffCandidate as jest.Mock).mockResolvedValue({
            foodId: id, foodName: name, brandName: null,
            nutrientsPer100g: { calories: 10 * 4 + 12 * 4 + 4.5 * 9, protein: 10, carbs: 12, fat: 4.5 },
            servingGrams, servingDescription, servingUnitCount: 1,
            packageQuantity: null, packageQuantityUnit: null,
        });
        const parsed = parseIngredientLine(line);
        const cand = { id, source: 'openfoodfacts', name, score: 1, foodType: 'generic', rawData: {} } as any;
        return buildOffResult(cand, parsed, 0.9, line);
    }
    it('bills `ceviche` one plate over its 85 g label', async () => {
        const r = await bill('ceviche', 'off_1000000000017', 'Ceviche', 85, '3 ONZ (85 g)');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(300);
    });
    it('bills `arroz con pollo` one plate over the 100 g floor', async () => {
        const r = await bill('arroz con pollo', 'off_1000000000024', 'Arroz con pollo', null, null);
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(350);
    });
    it('bills `pollo con mole` one plate over the 100 g floor', async () => {
        const r = await bill('pollo con mole', 'off_1000000000031', 'Pollo con Mole', null, null);
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(250);
    });
    it('bills `coctel de camaron` one glass over its 141 g label', async () => {
        const r = await bill('coctel de camaron', 'off_1000000000048', 'Mexican Style Shrimp Cocktail', 141, '5 z (141 g)');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(227);
    });
    it('keeps a counted dish on its label (`2 ceviches`)', async () => {
        const r = await bill('2 ceviches', 'off_1000000000055', 'Ceviche', 85, '3 ONZ (85 g)');
        expect(r?.servingTier).not.toBe('bare_dish_plate');
    });
    it('keeps the floor for an English twin (`chicken and rice` on a serving-less record)', async () => {
        const r = await bill('chicken and rice', 'off_1000000000062', 'Chicken and rice', null, null);
        expect(r?.servingTier).not.toBe('bare_dish_plate');
    });
});
