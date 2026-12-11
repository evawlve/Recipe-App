/**
 * floorSpoonGrams() (s483 FLOOR-SPOON): a condiment or chips that buildOffResult() still billed at the
 * `count_unresolved_floor` flat 100 g bills qty x the row's measured spoon or bag weight. Record names and
 * kcal/100 g below are the measured OFF floor-census rows (seat-floor fixture, 2026-12-07), the s483 unbiased
 * day (2026-12-08) or invented OFF-shaped rows.
 */

import { floorSpoonGrams, FLOOR_SPOON_SEEDS, FLOOR_SPOON_MAX_COUNT } from '../floor-spoon-seed';
import { FLOOR_PIECE_SEEDS } from '../floor-piece-seed';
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
    return floorSpoonGrams({ servingTier: tier, qty, rawLine: line, foodName, kcalPer100g: kcal });
}

describe('floorSpoonGrams', () => {
    const FIRES: Array<[string, string, number, number, string]> = [
        ['crema', 'Crema', 260, 30, 'crema'],
        ['un poquito de crema', 'Crema', 260, 30, 'crema'],
        ['crema mexicana', 'Crema Mexicana', 200, 30, 'crema'],
        ['sour cream', 'Sour Cream', 200, 30, 'crema'],
        ['clotted cream', 'clotted cream', 399, 30, 'crema'],
        ['1 mayo', 'Mayo', 649, 15, 'mayonesa'],
        ['2 mayo', 'Mayo', 649, 30, 'mayonesa'],
        ['mayonesa', 'Mayonesa', 714, 15, 'mayonesa'],
        ['mantequilla', 'Mantequilla', 714, 14, 'mantequilla'],
        ['sweet cream butter', 'Sweet Cream Butter', 717, 14, 'mantequilla'],
        ['aceite de oliva', 'Aceite de oliva', 884, 15, 'aceite'],
        ['mermelada de fresa', 'Mermelada de fresa', 250, 20, 'mermelada'],
        ['miel', 'Miel', 304, 21, 'miel'],
        ['salsa verde', 'Salsa verde', 35, 30, 'salsa'],
        ['mild salsa', 'Garlic chipotle mild Salsa', 32, 30, 'salsa'],
        ['una bolsita de papitas', 'Papitas', 464, 28, 'papitas'],
        ['unas papitas', 'Papitas', 464, 28, 'papitas'],
        ['una bolsa de papitas', 'Papitas', 464, 28, 'papitas'],
        ['tortilla chips', 'Tortilla chips', 498, 28, 'papitas'],
        ['dos bolsitas de papitas', 'Papitas', 464, 56, 'papitas'],
        ['natural sour cream', 'Natural sour cream', 200, 30, 'crema'],
    ];
    it.each(FIRES)('bills %s on %s (%s kcal) as %s g', (line, food, kcal, grams, key) => {
        expect(run(line, food, kcal)).toEqual({ grams, key });
    });

    const DECLINES: Array<[string, string, number, string, string]> = [
        ['fresas con crema', 'Fresas con Crema', 183, FLOOR, 'a dish that holds the word'],
        ['mochi ice cream', 'Mochi ice cream', 225, FLOOR, 'ice cream'],
        ['coffee mate creamer', 'Coffee mate creamer', 500, FLOOR, 'a creamer is not cream'],
        ['1 sm coffee w/ cream', 'coffee cream', 200, FLOOR, 'a coffee line'],
        ['peanut butter', 'Peanut butter', 588, FLOOR, 'peanut butter'],
        ['pan tostado con mantequilla', 'Pan tostado', 333, FLOOR, 'the record is bread'],
        ['pollo en salsa verde', 'Salsa verde', 35, FLOOR, 'a dish in the sauce'],
        ['unas papitas', 'Papas', 153, FLOOR, 'a potato panel, not chips'],
        ['papas fritas', 'Papas fritas', 129, FLOOR, 'fries, not chips'],
        ['papas', 'Papitas', 464, FLOOR, 'the line says potatoes'],
        ['pita chips 10', 'Pita chips', 500, FLOOR, 'a count the parser did not read'],
        ['papas con huevo', 'Papas fritas con sabor', 529, FLOOR, 'a second food'],
        ['brown sugar', 'brown sugar', 397, FLOOR, 'sugar is OUT'],
        ['cajeta', 'Cajeta', 313, FLOOR, 'cajeta is OUT'],
        ['crema', 'Crema', 260, 'bare_name_sibling_serving', 'not the floor tier'],
        ['sour cream', 'Sour Cream', 6, FLOOR, 'a panel below the window'],
        ['salsa', 'Salsa', 400, FLOOR, 'a panel above the window'],
        ['crema de elote', 'Crema de elote', 80, FLOOR, 'a soup'],
        ['miel de maple', 'Miel de maple', 260, FLOOR, 'maple is not honey'],
        ['honeydew', 'Honeydew Melon drink', 30, FLOOR, 'honeydew is not honey'],
        ['crema', 'Crema', null as unknown as number, FLOOR, 'no panel'],
        ['crema', 'Crema de champiñones', 150, FLOOR, 'a cream soup record'],
        ['salsa', 'Salsa de tomate', 40, FLOOR, 'a tomato sauce record'],
        ['una bolsa de crema', 'Crema', 260, FLOOR, 'a pouch of crema is not one spoon'],
        ['una bolsita de salsa', 'Salsa', 50, FLOOR, 'a to-go bag of salsa is not one spoon'],
        ['heavy cream', 'Heavy cream', 400, FLOOR, 'heavy cream labels say 15 g, not 30'],
        ['whipping cream', 'Heavy Whipping Cream', 333, FLOOR, 'whipping cream labels say 15 g'],
        ['cream', 'Cream', 193, FLOOR, 'bare English cream is a 15 g coffee cream group'],
        ['light cream', 'Light cream', 200, FLOOR, 'light cream labels say 15 g'],
        ['2 totopos', 'Totopos', 500, FLOOR, 'a count of chips, not of bags'],
        ['dos papitas', 'Papitas', 464, FLOOR, 'a count of chips, not of bags'],
        ['3 crisps', 'crisps', 444, FLOOR, 'a count of crisps, not of bags'],
        ['crema', 'Heavy cream', 400, FLOOR, 'a heavy-cream record is a 15 g label group'],
        ['un frasco de mermelada', 'Mermelada de fresa', 250, FLOOR, 'a jar is an amount, not one spoon'],
    ];
    it.each(DECLINES)('declines %s on %s (%s kcal, %s): %s', (line, food, kcal, tier) => {
        expect(run(line, food, kcal, tier)).toBeNull();
    });

    it('keeps the floor for a fraction, a percent or a count above the cap', () => {
        expect(floorSpoonGrams({ servingTier: FLOOR, qty: 0.5, rawLine: 'media crema', foodName: 'Crema', kcalPer100g: 260 })).toBeNull();
        expect(floorSpoonGrams({ servingTier: FLOOR, qty: 0.5, rawLine: '1/2 crema', foodName: 'Crema', kcalPer100g: 260 })).toBeNull();
        expect(floorSpoonGrams({ servingTier: FLOOR, qty: 2, rawLine: '2% sour cream', foodName: 'Sour Cream', kcalPer100g: 200 })).toBeNull();
        expect(floorSpoonGrams({ servingTier: FLOOR, qty: FLOOR_SPOON_MAX_COUNT + 1, rawLine: '5 mayo', foodName: 'Mayo', kcalPer100g: 649 })).toBeNull();
        expect(floorSpoonGrams({ servingTier: FLOOR, qty: FLOOR_SPOON_MAX_COUNT, rawLine: '4 mayo', foodName: 'Mayo', kcalPer100g: 649 })).toEqual({ grams: 60, key: 'mayonesa' });
    });

    it('keeps the floor for a digit the parser did not read as the count', () => {
        expect(floorSpoonGrams({ servingTier: FLOOR, qty: 1, rawLine: 'crema 3', foodName: 'Crema', kcalPer100g: 260 })).toBeNull();
        expect(floorSpoonGrams({ servingTier: FLOOR, qty: 1, rawLine: '1 crema', foodName: 'Crema', kcalPer100g: 260 })).toEqual({ grams: 30, key: 'crema' });
    });

    it('holds exactly the measured rows', () => {
        expect(FLOOR_SPOON_SEEDS.map((s) => `${s.key}=${s.grams}`)).toEqual([
            'crema=30', 'mayonesa=15', 'mantequilla=14', 'aceite=15', 'mermelada=20', 'miel=21', 'salsa=30', 'papitas=28',
            'galletas saladas=15', 'pan de caja=30', 'cacahuates=28', 'pan tostado=9',
        ]);
    });

    it('is off under the bare-guard kill switch', () => {
        const prev = process.env.OFF_BARE_SERVING_GUARD;
        process.env.OFF_BARE_SERVING_GUARD = '0';
        try {
            expect(run('crema', 'Crema', 260)).toBeNull();
        } finally {
            if (prev === undefined) delete process.env.OFF_BARE_SERVING_GUARD; else process.env.OFF_BARE_SERVING_GUARD = prev;
        }
    });

    it('is a defaulted tier on the wire, not a floor', () => {
        expect(isBorrowedOrDefaultedTier('floor_spoon_seed')).toBe(true);
        expect(isFloorTier('floor_spoon_seed')).toBe(false);
        expect(portionProvenanceForTier('floor_spoon_seed')).toBe('borrowed');
    });
});

// s490 BARE-SNACK-FLOOR: a bare plural snack line on the floor bills ONE serving. These rows carry no energy window, so
// the pins pass no panel (null): the record name alone admits them. Lines: seat-esaudit's home week (2026-12-08) and
// the MappingEventLog floor census (2026-12-10); record names are the live floor records' names.
describe('floorSpoonGrams, the bare snack rows (s490 BARE-SNACK-FLOOR)', () => {
    const SNACK_FIRES: Array<[string, string, number, string]> = [
        ['galletas saladas', 'Galletas Saladas', 15, 'galletas saladas'],
        ['unas galletas saladas', 'Galletas Saladas', 15, 'galletas saladas'],
        ['saltines', 'Saltine crackers', 15, 'galletas saladas'],
        ['pan de caja', 'Pan de caja', 30, 'pan de caja'],
        ['pan integral', 'Pan integral', 30, 'pan de caja'],
        ['white bread', 'White bread', 30, 'pan de caja'],
        ['cacahuates con chile', 'Cacahuates con Chile y Limon', 28, 'cacahuates'],
        ['cacahuates japoneses', 'Cacahuates japoneses', 28, 'cacahuates'],
        ['unos cacahuates', 'Cacahuates', 28, 'cacahuates'],
        ['peanuts', 'Dry roasted peanuts', 28, 'cacahuates'],
    ];
    it.each(SNACK_FIRES)('bills %s on %s as one %s g serving (%s)', (line, food, grams, key) => {
        expect(run(line, food, null)).toEqual({ grams, key });
    });

    const SNACK_DECLINES: Array<[string, string, string]> = [
        ['dos galletas saladas', 'Galletas Saladas', 'a count: the piece table bills crackers'],
        ['5 galletas saladas', 'Galletas Saladas', 'a digit count'],
        ['10 galletas saladas', 'Galletas Saladas', 'a digit count'],
        ['3 galletas saladas', 'Galletas Saladas', 'a digit count under the spoon cap'],
        ['4 cacahuates', 'Cacahuates', 'a digit count under the spoon cap'],
        ['una galleta salada', 'Galletas Saladas', 'one cracker, not a serving'],
        ['galletas', 'Galletas', 'a bare cookie is not a saltine (BARE-GALLETA, queued)'],
        ['galletas saladas con queso', 'Galletas Saladas', 'a second food on the line'],
        ['un paquete de galletas saladas', 'Galletas Saladas', 'a package'],
        ['una bolsita de cacahuates', 'Cacahuates', 'a bag'],
        ['dos cacahuates', 'Cacahuates', 'a count of nuts'],
        ['cacahuate', 'Cacahuates', 'one nut'],
        ['crema de cacahuate', 'Crema de cacahuate', 'peanut butter is not peanuts'],
        ['mantequilla de cacahuate', 'Mantequilla de cacahuate', 'peanut butter is not peanuts'],
        ['peanut butter', 'Peanut butter', 'peanut butter is not peanuts'],
        ['cacahuates', 'Cacahuates garapiñados con chocolate', 'the record is a candy'],
        ['2 rebanadas de pan', 'Pan de caja', 'a counted slice'],
        ['una rebanada de pan de caja', 'Pan de caja', 'a slice'],
        ['a slice of whole wheat toast', 'Whole wheat bread', 'a slice of toast'],
        ['pan de caja', 'Pan dulce', 'the record is another bread'],
        ['pan dulce', 'Pan dulce', 'a sweet roll is not sliced bread'],
        ['barra de cacahuate', 'Barra de cacahuate', 'a bar'],
        ['peanuts 2 oz', 'Peanuts', 'an explicit amount'],
    ];
    it.each(SNACK_DECLINES)('declines %s on %s: %s', (line, food) => {
        expect(run(line, food, null)).toBeNull();
    });

    // s490 SNACK-FLOOR-2: a counted slice of sliced bread and a counted piece of crisp toast (MappingEventLog floor lines,
    // deploy 86, 2026-12-11; record names are the live floor records' names).
    const COUNTED_FIRES: Array<[string, string, number, string]> = [
        ['un pan de caja', 'Pan de caja', 30, 'pan de caja'],
        ['dos panes de caja', 'Pan de caja', 60, 'pan de caja'],
        ['2 pan de caja', 'Pan de caja', 60, 'pan de caja'],
        ['un pan integral', 'Pan integral', 30, 'pan de caja'],
        ['un pan tostado', 'Pan tostado', 9, 'pan tostado'],
        ['dos panes tostados', 'Pan tostado', 18, 'pan tostado'],
        ['4 panes tostados', 'Pan tostado', 36, 'pan tostado'],
        ['pan tostado', 'Pan tostado', 9, 'pan tostado'],
        ['un pan tostado integral', 'Pan tostado integral', 9, 'pan tostado'],
    ];
    it.each(COUNTED_FIRES)('bills %s on %s as %s g (%s)', (line, food, grams, key) => {
        expect(run(line, food, null)).toEqual({ grams, key });
    });

    const COUNTED_DECLINES: Array<[string, string, string]> = [
        ['5 panes tostados', 'Pan tostado', 'a count above the cap'],
        ['cinco panes tostados', 'Pan tostado', 'a count word the line table does not hold'],
        ['un pan tostado con mantequilla', 'Pan tostado', 'a second food on the line'],
        ['pan tostado con aguacate', 'Pan tostado', 'a second food on the line'],
        ['un pan tostado', 'Pan tostado con ajo', 'the record is another toast'],
        ['un pan tostado', 'Pan de caja', 'the record is not toast'],
        ['un pan de caja', 'Pan tostado', 'the record is not sliced bread'],
        ['pan de caja tostado', 'Pan de caja', 'a toasted slice is not a row word'],
        ['una bolsa de pan tostado', 'Pan tostado', 'a bag'],
        ['un paquete de pan de caja', 'Pan de caja', 'a package'],
        ['medio pan de caja', 'Pan de caja', 'a half is not a count'],
        ['un pan', 'Pan de caja', 'a bare pan names no row'],
        ['una tostada', 'Pan tostado', 'a tostada is a corn shell'],
        ['un pan tostado', 'Pan blanco', 'the record is sliced bread, not crisp toast'],
        ['dos panes tostados', 'Pan integral', 'the record is sliced bread, not crisp toast'],
    ];
    it.each(COUNTED_DECLINES)('declines %s on %s: %s', (line, food) => {
        expect(run(line, food, null)).toBeNull();
    });

    it('bills a snack only on the floor tier', () => {
        expect(run('galletas saladas', 'Galletas Saladas', null, 'bare_name_sibling_serving')).toBeNull();
    });

    it('still declines a windowed row with no panel', () => {
        expect(run('crema', 'Crema', null)).toBeNull();
    });
});

describe('buildOffResult on a serving-less OFF record', () => {
    beforeEach(() => {
        (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue({ status: 'error', error: 'declined' });
    });
    async function bill(line: string, id: string, name: string, kcal: number) {
        (hydrateOffCandidate as jest.Mock).mockResolvedValue({
            foodId: id, foodName: name, brandName: null,
            nutrientsPer100g: { calories: kcal, protein: 3, carbs: 10, fat: 20 },
            servingGrams: null, servingDescription: null, servingUnitCount: 1,
            packageQuantity: null, packageQuantityUnit: null,
        });
        const parsed = parseIngredientLine(line);
        const cand = { id, source: 'openfoodfacts', name, score: 1, foodType: 'generic', rawData: {} } as any;
        return buildOffResult(cand, parsed, 0.9, line);
    }
    it('bills `crema` one serving of crema', async () => {
        const r = await bill('crema', 'off_1000000000062', 'Crema', 260);
        expect(r?.servingTier).toBe('floor_spoon_seed');
        expect(r?.grams).toBe(30);
    });
    it('bills `una bolsita de papitas` one bag', async () => {
        const r = await bill('una bolsita de papitas', 'off_1000000000079', 'Papitas', 464);
        expect(r?.servingTier).toBe('floor_spoon_seed');
        expect(r?.grams).toBe(28);
    });
    it('keeps the floor for a dish that holds the word (`fresas con crema`)', async () => {
        const r = await bill('fresas con crema', 'off_1000000000086', 'Fresas con Crema', 183);
        expect(r?.servingTier).toBe('count_unresolved_floor');
        expect(r?.grams).toBe(100);
    });
    // The panel is the piece table's own saltine window floor (no figure written here), so the piece table COULD take
    // the line: it must leave a bare plural to this serving row, and take a counted line itself.
    const SALTINE = () => FLOOR_PIECE_SEEDS.find((s) => s.key === 'galleta salada')!.minKcal;
    it('bills a bare `galletas saladas` one serving of saltines, not the 100 g floor (s490)', async () => {
        const r = await bill('galletas saladas', 'off_1000000000109', 'Galletas Saladas', SALTINE());
        expect(r?.servingTier).toBe('floor_spoon_seed');
        expect(r?.grams).toBe(15);
    });
    it('leaves a counted `dos galletas saladas` to the piece table (s490)', async () => {
        const r = await bill('dos galletas saladas', 'off_1000000000116', 'Galletas Saladas', SALTINE());
        expect(r?.servingTier).toBe('floor_piece_seed');
        expect(r?.grams).toBe(6);
    });
    it('bills a counted `un pan de caja` one slice (s490 SNACK-FLOOR-2)', async () => {
        const r = await bill('un pan de caja', 'off_1000000000123', 'Pan de caja', SALTINE());
        expect(r?.servingTier).toBe('floor_spoon_seed');
        expect(r?.grams).toBe(30);
    });
    it('bills a counted `dos panes tostados` two pieces of toast, not the 100 g floor (s490 SNACK-FLOOR-2)', async () => {
        const r = await bill('dos panes tostados', 'off_1000000000130', 'Pan tostado', SALTINE());
        expect(r?.servingTier).toBe('floor_spoon_seed');
        expect(r?.grams).toBe(18);
    });
    it('leaves a counted Mexican piece to the piece table (`dos chiles rellenos`)', async () => {
        const r = await bill('dos chiles rellenos', 'off_1000000000093', 'Chile relleno', 235);
        expect(r?.servingTier).toBe('floor_piece_seed');
        expect(r?.grams).toBe(298);
    });
});
