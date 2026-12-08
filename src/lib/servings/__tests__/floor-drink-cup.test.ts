/**
 * floorDrinkCupGrams() (s483 FLOOR-DRINK-CUP): a drink that buildOffResult() still billed at the
 * `count_unresolved_floor` flat 100 g bills qty x a 240 g cup (a 150 g glass for wine). Records and
 * kcal/100 g below are the measured OFF census rows (seat-floor, 2026-12-07).
 */

import { floorDrinkCupGrams } from '../bare-query-guard';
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

const FLOOR = 'count_unresolved_floor';

function run(line: string, foodName: string, kcal: number | null, tier: string = FLOOR) {
    const parsed = parseIngredientLine(line);
    const qty = parsed ? parsed.qty * parsed.multiplier : 1;
    return floorDrinkCupGrams({ servingTier: tier, qty, rawLine: line, queryName: parsed?.name ?? '', foodName, kcalPer100g: kcal });
}

describe('floorDrinkCupGrams', () => {
    const FIRES: Array<[string, string, number, number]> = [
        ['2% milk', '2% Milk', 55.1, 240],
        ['glass of 2% milk', '2% Milk', 52, 240],
        ['mango lassi', 'Mango Lassi', 87, 240],
        ['jugo de mango jumex', 'Jugo de mango', 44, 240],
        ['agua de jamaica sin azúcar', 'Agua frescas jamaica', 72, 240],
        ['jamaica agua fresca', 'Jamaica Aguas Frescas', 28, 240],
        ['un café americano sin azúcar', 'Cafe Real Americano Black Coffee', 1.75, 240],
        ['un té de manzanilla sin azúcar', 'Chamomile tea', 1, 240],
        ['limonada sin azúcar', 'Limonada', 46, 240],
        ['leche de almendra sin azúcar', 'Leche de almendras', 42, 240],
        ['a mug of hot apple cider', 'Original hot apple cider', 53, 240],
        ['venti iced caramel macchiato', 'iced caramel macchiato', 48, 240],
        ['diet ginger ale', 'Diet Ginger Ale', 1, 240],
        ['coffee with cream and sugar', 'Iced Coffee with sugar and cream', 100, 240],
        ['a margarita on the rocks', 'Margarita', 67.4, 240],
        // the count is honoured: the unit (one cup) is known
        ['dos limonadas', 'Limonada', 46, 480],
        ['2 mango lassis', 'Mango Lassi', 87, 480],
        ['three decaf coffees', 'Decaf Coffee', 29, 720],
        ['four beers', 'Beer', 43, 960],
        // wine is a 150 g glass
        ['vino tinto', 'Red Wine', 87, 150],
        ['red wine', 'Red Wine', 87, 150],
    ];
    it.each(FIRES)('fires on %s (%s, %d kcal) -> %d g', (line, food, kcal, grams) => {
        expect(run(line, food, kcal)).toBe(grams);
    });

    const DECLINES: Array<[string, string, number | null, string]> = [
        // a powder / mix panel keeps the floor
        ['masala chai', 'Masala Chai', 375, FLOOR],
        ['2 masala chai', 'Masala Chai', 375, FLOOR],
        ['cafe con leche', 'cafe con leche', 470.6, FLOOR],
        ['un champurrado', 'Champurrado', 277.8, FLOOR],
        // an amount smaller than a cup
        ['splash of 2% milk', '2% Milk', 55, FLOOR],
        ['un poquito de leche', 'Leche', 50, FLOOR],
        // not a drink, or a creamer
        ['coffee no cream', 'Non dairy coffee creamer', 130, FLOOR],
        ['2 half and half', 'Half and half', 100, FLOOR],
        // a drink word on a creamer / frozen-concentrate record
        ['iced coffee', 'Iced coffee creamer', 130, FLOOR],
        ['frozen lemonade', 'Frozen lemonade', 110, FLOOR],
        ['c4 fruit punch pre workout', 'Fruit Punch', 42, FLOOR],
        ['mayonesa baja en grasa', 'Leche baja en grasa', 110, FLOOR],
        ['honeydew melon', 'Honeydew Melon drink', 43, FLOOR],
        ['water chestnuts', 'Water chestnuts', 97, FLOOR],
        // the head clause ends at `in` / `on`: tuna packed in water is tuna
        ['canned tuna in water', 'Chunk light tuna in water', 94, FLOOR],
        ['atun en agua', 'Atun en agua', 110, FLOOR],
        ['arroz con pollo', 'Arroz con pollo', 120, FLOOR],
        ['una manzana y un platano', 'Manzana', 66.7, FLOOR],
        // an energy shot is ~57 g, and `5 hour energy` reads qty 5
        ['bang energy', 'Bang Energy Shot', 5.6, FLOOR],
        ['5 hour energy', '5-hour Energy', 7, FLOOR],
        // r2: a percent is not a count, and a count above four is a missed unit, not cups
        ['2 % milk', '2% Milk', 55, FLOOR],
        ['2 percent milk', '2% Milk', 50, FLOOR],
        ['100 % orange juice', 'Orange juice', 45, FLOOR],
        ['16 water', 'Water', 0, FLOOR],
        ['12 beers', 'Beer', 43, FLOOR],
        // r2: an add-in, a cooking or seasoning liquid, a squeezed citrus juice, beaten eggs
        ['un poco de leche', 'Leche', 61, FLOOR],
        ['leche para el cafe', 'Leche', 61, FLOOR],
        ['leche evaporada', 'Leche evaporada', 134, FLOOR],
        ['vinagre de vino', 'Vinagre de vino', 19, FLOOR],
        ['cooking wine', 'Cooking wine', 50, FLOOR],
        ['jugo maggi', 'Jugo Maggi', 40, FLOOR],
        ['agua de rosas', 'Agua de rosas', 0, FLOOR],
        ['jugo de limon', 'Jugo de limon', 22, FLOOR],
        ['lime juice', 'Lime juice', 25, FLOOR],
        ['huevos batidos', 'Huevos batidos', 148, FLOOR],
        // r2: the record must name a drink too (the census's wrong-food and cannot-tell movers)
        ['un licuado de platano', 'Palitos de platano', 80, FLOOR],
        ['te verde', 'VERDE', 21, FLOOR],
        // only the floor tier
        ['2% milk', '2% Milk', 55, 'label_serving_default'],
        ['2% milk', '2% Milk', 55, 'flat_100g_default'],
        ['2% milk', '2% Milk', 55, 'bare_prepared_drink_cup'],
        // no panel
        ['2% milk', '2% Milk', null, FLOOR],
    ];
    it.each(DECLINES)('declines %s (%s, %s kcal, %s)', (line, food, kcal, tier) => {
        expect(run(line, food, kcal, tier)).toBeNull();
    });

    it('is off under the bare-guard kill switch', () => {
        const prev = process.env.OFF_BARE_SERVING_GUARD;
        process.env.OFF_BARE_SERVING_GUARD = '0';
        try {
            expect(run('2% milk', '2% Milk', 55)).toBeNull();
        } finally {
            if (prev === undefined) delete process.env.OFF_BARE_SERVING_GUARD; else process.env.OFF_BARE_SERVING_GUARD = prev;
        }
    });

    it('is a defaulted tier on the wire, not a floor', () => {
        expect(isBorrowedOrDefaultedTier('floor_drink_cup')).toBe(true);
        expect(isFloorTier('floor_drink_cup')).toBe(false);
        expect(portionProvenanceForTier('floor_drink_cup')).toBe('borrowed');
    });
});

describe('buildOffResult on a serving-less OFF record', () => {
    beforeEach(() => {
        (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue({ status: 'error', error: 'declined' });
    });
    async function bill(line: string, id: string, name: string, kcal: number) {
        (hydrateOffCandidate as jest.Mock).mockResolvedValue({
            foodId: id, foodName: name, brandName: null,
            nutrientsPer100g: { calories: kcal, protein: 3, carbs: 5, fat: 2 },
            servingGrams: null, servingDescription: null, servingUnitCount: 1,
            packageQuantity: null, packageQuantityUnit: null,
        });
        const parsed = parseIngredientLine(line);
        const cand = { id, source: 'openfoodfacts', name, score: 1, foodType: 'generic', rawData: {} } as any;
        return buildOffResult(cand, parsed, 0.9, line);
    }
    it('bills `2% milk` one cup', async () => {
        const r = await bill('2% milk', 'off_0070924005528', '2% Milk', 55.1);
        expect(r?.servingTier).toBe('floor_drink_cup');
        expect(r?.grams).toBe(240);
    });
    it('bills `dos limonadas` two cups', async () => {
        const r = await bill('dos limonadas', 'off_0815847009013', 'Limonada', 46);
        expect(r?.servingTier).toBe('floor_drink_cup');
        expect(r?.grams).toBe(480);
    });
    it('keeps the floor for a powder panel (`2 masala chai`)', async () => {
        const r = await bill('2 masala chai', 'off_0861465002622', 'Masala Chai', 375);
        expect(r?.servingTier).toBe('count_unresolved_floor');
        expect(r?.grams).toBe(100);
    });
    it('is no cup for a counted non-drink (`dos tostadas`: two shells, s483 FLOOR-PIECE-ES)', async () => {
        const r = await bill('dos tostadas', 'off_7503002143049', 'Tostadas', 464);
        expect(r?.servingTier).toBe('floor_piece_seed');
        expect(r?.grams).toBe(28);
    });
});
