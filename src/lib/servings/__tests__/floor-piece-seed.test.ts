/**
 * floorPieceGrams() (s483 FLOOR-PIECE-ES, r2 refute-es4): a counted Mexican piece that buildOffResult() still billed at the
 * `count_unresolved_floor` flat 100 g bills qty x the piece's measured weight. Record names and kcal/100 g
 * below are the measured OFF floor-census rows (seat-floor fixture, 2026-12-07) or invented OFF-shaped rows.
 */

import { floorPieceGrams, FLOOR_PIECE_SEEDS, FLOOR_PIECE_MAX_COUNT } from '../floor-piece-seed';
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
    return floorPieceGrams({ servingTier: tier, qty, rawLine: line, queryName: parsed?.name ?? '', foodName, kcalPer100g: kcal });
}

describe('floorPieceGrams', () => {
    const FIRES: Array<[string, string, number, number, string]> = [
        ['dos chiles rellenos', 'Chile relleno', 235, 298, 'chile relleno'],
        ['two chiles rellenos', 'Chile relleno', 235, 298, 'chile relleno'],
        ['one chile relleno', 'Chile relleno', 235, 149, 'chile relleno'],
        ['chile relleno', 'Chile relleno', 235, 149, 'chile relleno'],
        ['dos tostadas', 'Tostadas', 464, 28, 'tostada'],
        ['tres tostadas', 'Tostada shells', 470, 42, 'tostada'],
        ['3 taco shells', 'Taco Shells', 432, 34.5, 'taco shell'],
        ['dos enchiladas de pollo', 'Chicken Enchiladas', 144, 263, 'enchilada'],
        ['2 chicken enchiladas', 'Chicken Enchiladas', 144, 263, 'enchilada'],
        ['1 chile relleno', 'Chile relleno', 235, 149, 'chile relleno'],
        ['una quesadilla', 'Quesadilla de queso', 280, 113, 'quesadilla'],
        ['2 quesadillas', 'Three cheese quesadillas', 283, 226, 'quesadilla'],
        ['dos empanadas', 'Empanadas de carne', 260, 142, 'empanada'],
        ['tres flautas', 'Flautas de pollo', 240, 223.5, 'flauta'],
        ['dos sopes', 'Sopes', 211, 116, 'sope'],
        ['dos tostadas de maiz', 'Tostadas de Maiz', 500, 28, 'tostada'],
        ['tres tostadas horneadas', 'Tostadas Horneadas', 470, 42, 'tostada'],
        ['6 enchiladas', 'Chicken Enchiladas', 144, 789, 'enchilada'],
        ['12 tostadas', 'Corn Tostadas', 500, 168, 'tostada'],
        // the galleta plural check reaches only a `galletas ...` phrase: another row's plural first word still fires
        ['chiles relleno', 'Chile relleno', 235, 149, 'chile relleno'],
        // s483 GALLETA-PIECE: a Maria biscuit and a saltine, named on the line and on the record (OFF floor records, 2026-12-08)
        ['una galleta maria', 'Galletas Maria', 424, 5.4, 'galleta maria'],
        ['galleta maria', 'Galletas Maria', 424, 5.4, 'galleta maria'],
        ['cuatro galletas maria', 'Galletas Maria', 424, 21.6, 'galleta maria'],
        ['dos galletas marías', 'Goya Maria Cookies', 433, 10.8, 'galleta maria'],
        ['3 maria biscuits', 'Maria Biscuits', 433, 16.2, 'galleta maria'],
        ['2 maria cookies', 'Biscuits Maria', 414, 10.8, 'galleta maria'],
        ['12 galletas marias', 'Galletas Maria', 424, 64.8, 'galleta maria'],
        ['dos galletas saladas', 'Galletas Saladas', 417, 6, 'galleta salada'],
        ['5 galletas saladas', 'Galletas Saladas', 417, 15, 'galleta salada'],
        ['una galleta salada', 'Galletas Saladas', 417, 3, 'galleta salada'],
        ['2 saltines', 'Saltines', 429, 6, 'galleta salada'],
        ['6 saltines', 'Saltine crackers', 467, 18, 'galleta salada'],
        ['2 saltine crackers', 'Original Saltine Crackers', 438, 6, 'galleta salada'],
        ['tres galletas saladas', 'Original Crackers / Galletas Saladas / Biscoito Salgado', 432, 9, 'galleta salada'],
        // refute-es8: a galleta phrase is plural by its first word, so the brand's own spelling `marías` is one biscuit
        ['una galleta marías', 'Galletas Maria', 424, 5.4, 'galleta maria'],
        ['galleta marias', 'Galletas Maria', 424, 5.4, 'galleta maria'],
    ];
    it.each(FIRES)('bills %s on %s (%s kcal) as %s g', (line, food, kcal, grams, key) => {
        expect(run(line, food, kcal)).toEqual({ grams, key });
    });

    const DECLINES: Array<[string, string, number | null, string, string]> = [
        // another tier, not the floor
        ['dos tostadas', 'Tostadas', 464, 'label_serving_default', 'not the floor'],
        ['dos tostadas', 'Tostadas', 464, 'floor_drink_cup', 'already a cup'],
        // a plural piece word with no count asks for a serving
        ['tostadas', 'Tostadas', 464, FLOOR, 'bare plural'],
        ['sopes', 'Sopes', 211, FLOOR, 'bare plural'],
        ['gorditas', 'Gorditas', 294, FLOOR, 'bare plural'],
        ['beef enchiladas', 'Beef enchiladas', 143, FLOOR, 'bare plural'],
        ['enchiladas de pollo', 'Chicken Enchiladas', 144, FLOOR, 'plural piece, no count'],
        ['tostadas de tinga', 'Tostadas', 464, FLOOR, 'plural piece, no count'],
        // the record is another food or a part of the piece
        ['dos enchiladas de pollo', 'Consome de Pollo', 25, FLOOR, 'wrong-food record'],
        ['un taquito de huevo', 'Claras de huevo', 54, FLOOR, 'wrong-food record'],
        ['dos enchiladas de pollo', 'Pechuga de pollo', 165, FLOOR, 'wrong-food record inside the kcal window'],
        ['dos sopes', 'Frijoles negros', 130, FLOOR, 'wrong-food record inside the kcal window'],
        ['dos enchiladas', 'Enchilada sauce', 40, FLOOR, 'a sauce'],
        ['masa para tamales', 'Masa para tamales', 360, FLOOR, 'a masa'],
        ['dos empanadas', 'Disco para empanadas', 328, FLOOR, 'a dough disc'],
        ['dos empanadas', 'Fargo tapas para Empanadas', 321, FLOOR, 'a dough disc'],
        ['dos chiles rellenos', 'Chile relleno chicken sausage', 176, FLOOR, 'a sausage that carries the word'],
        ['un chile relleno', 'Vegan Chile Relleno Burrito', 180, FLOOR, 'a burrito that carries the word'],
        ['dos flautas', 'Flauta Corn Tortilla', 200, FLOOR, 'a tortilla for flautas'],
        ['dos quesadillas', 'Queso quesadilla cheese', 321, FLOOR, 'the cheese'],
        ['una quesadilla', 'Quesadilla', 357, FLOOR, 'the cheese panel'],
        ['dos enchiladas', 'Susalitas enchiladas', 273, FLOOR, 'a chili-coated snack'],
        ['dos enchiladas', 'Enchilada sticks', 331, FLOOR, 'a snack stick'],
        ['enchilada sauce', 'Chicken Enchiladas', 144, FLOOR, 'the line asks for the sauce'],
        ['salsa para enchiladas', 'Enchilada', 141, FLOOR, 'the line asks for the sauce'],
        ['dos mini empanadas', 'Empanadas', 229, FLOOR, 'the line asks for minis'],
        ['dos tostadas', 'Tostadas de maiz chips', 480, FLOOR, 'chips'],
        ['dos enchiladas', 'Enchilada shells', 200, FLOOR, 'shells of another piece'],
        ['un tamal', 'Mini tamales', 220, FLOOR, 'a mini pack'],
        // outside the row's kcal window
        ['dos tostadas de tinga', 'Tostada de tinga', 180, FLOOR, 'a topped tostada, not a shell'],
        ['quesadilla sin queso', 'Quesadilla', 447, FLOOR, 'a snack panel'],
        ['dos chiles rellenos', 'Chile relleno', null, FLOOR, 'no panel'],
        // a shell record for a dressed tostada
        ['dos tostadas de frijoles', 'Tostadas', 464, FLOOR, 'a dressed tostada on the shell'],
        ['un sope de chorizo', 'Sopes', 211, FLOOR, 'a dressed sope on the masa base'],
        ['2 chicken tostadas', 'Corn tostadas', 494, FLOOR, 'a dressed tostada on the shell'],
        ['dos almendras tostadas', 'Tostadas', 464, FLOOR, 'tostadas is an adjective here'],
        // a count the row does not bill, or a percent read as a count
        ['7 enchiladas', 'Chicken Enchiladas', 144, FLOOR, 'above the dish cap of 6'],
        ['3 % fat enchiladas', 'Chicken Enchiladas', 144, FLOOR, 'a percent is not a count'],
        // a word the table does not hold
        ['3 tamales', 'Pork Tamales', 210, FLOOR, 'tamal is OUT'],
        ['2 hot tamales', 'Hot tamales', 367, FLOOR, 'tamal is OUT (and this is a candy)'],
        ['una gordita', 'Gordita de chicharron', 290, FLOOR, 'gordita is OUT'],
        ['dos tacos de asada', 'Tacos', 230, FLOOR, 'taco is OUT'],
        ['tacobell taco', 'Taco', 536, FLOOR, 'taco is OUT'],
        ['a churro', 'Churro', 422, FLOOR, 'churro is OUT'],
        ['dos galletas de avena', 'Galletas de avena', 75, FLOOR, 'galleta is OUT'],
        ['dos conchas', 'Conchas', 375, FLOOR, 'concha is OUT'],
        ['pan tostado con mantequilla', 'Pan tostado', 333, FLOOR, 'tostado is not a tostada'],
        ['una sopa de fideo', 'Sopa de fideo', 60, FLOOR, 'sopa is not a sope'],
        // the line does not name the piece
        ['dos piezas', 'Tostadas', 464, FLOOR, 'line names no piece'],
        ['dos piezas', 'Chicken Enchiladas', 144, FLOOR, 'line names no piece (a dish row)'],
        // a count the parser did not read
        ['taco shells 3', 'Taco Shells', 432, FLOOR, 'trailing count parses qty 1'],
        ['chile relleno 2', 'Chile relleno', 235, FLOOR, 'trailing count parses qty 1'],
        // s483 GALLETA-PIECE declines
        ['galletas maria', 'Galletas Maria', 424, FLOOR, 'plural first word, no count'],
        ['galletas marias', 'Galletas Maria', 424, FLOOR, 'bare plural'],
        ['galletas saladas', 'Galletas Saladas', 417, FLOOR, 'bare plural'],
        ['saltine crackers', 'Saltine crackers', 467, FLOOR, 'bare plural (the trailing crackers)'],
        ['1 sleeve saltine crackers', 'Saltine crackers', 467, FLOOR, 'a sleeve is not one cracker'],
        ['dos galletas', 'Galletas', 417, FLOOR, 'a generic galleta stays OUT (Diego)'],
        ['dos marias', 'Galletas Maria', 424, FLOOR, 'marias alone is not a row phrase'],
        ['dos galletas saladas', 'Galletas Maria', 424, FLOOR, 'another kind of galleta'],
        ['dos galletas maria', 'Galletas Saladas', 417, FLOOR, 'another kind of galleta'],
        ['dos galletas maria', 'Chocolate Maria Cookie', 62, FLOOR, 'a panel outside the Maria window'],
        ['2 saltines', "Ranchin' Saltines", 190, FLOOR, 'a panel outside the saltine window'],
        ['2 mini saltines', 'Saltines', 429, FLOOR, 'the line asks for minis'],
        ['2 saltines', 'Mini Saltine Crackers', 433, FLOOR, 'a mini record'],
        ['13 galletas marias', 'Galletas Maria', 424, FLOOR, 'above the cap of 12'],
        ['2 galletas maria', 'Galletas Maria', 424, 'fs_label_count', 'not the floor'],
        // refute-es8: a package, a dish made of the cookie, or chips on the line (deploy 80 warm drew Galletas Maria on the floor)
        ['pay de galleta maria', 'Galletas Maria', 424, FLOOR, 'a pie'],
        ['pastel de galleta maria', 'Galletas Maria', 424, FLOOR, 'a cake'],
        ['carlota de galleta maria', 'Galletas Maria', 424, FLOOR, 'an icebox cake'],
        ['helado de galleta maria', 'Galletas Maria', 424, FLOOR, 'an ice cream'],
        ['1 paquete de galleta maria', 'Galletas Maria', 424, FLOOR, 'a package'],
        ['2 paquetes de galletas saladas', 'Galletas Saladas', 417, FLOOR, 'two packages'],
        ['2 cajas de galletas maria', 'Galletas Maria', 424, FLOOR, 'two boxes'],
        ['2 saltine chips', 'Saltines', 429, FLOOR, 'chips'],
        ['2 sopas de galletas saladas', 'Galletas Saladas', 417, FLOOR, 'a soup'],
    ];
    it.each(DECLINES)('declines %s on %s (%s kcal, %s): %s', (line, food, kcal, tier) => {
        expect(run(line, food, kcal, tier)).toBeNull();
    });

    it('keeps the floor for a fraction or a count above the cap', () => {
        expect(floorPieceGrams({ servingTier: FLOOR, qty: 0.5, rawLine: 'media enchilada', queryName: 'enchilada', foodName: 'Enchiladas', kcalPer100g: 150 })).toBeNull();
        expect(floorPieceGrams({ servingTier: FLOOR, qty: FLOOR_PIECE_MAX_COUNT + 1, rawLine: '13 tostadas', queryName: 'tostadas', foodName: 'Tostadas', kcalPer100g: 464 })).toBeNull();
        expect(floorPieceGrams({ servingTier: FLOOR, qty: FLOOR_PIECE_MAX_COUNT, rawLine: '12 tostadas', queryName: 'tostadas', foodName: 'Tostadas', kcalPer100g: 464 })).toEqual({ grams: 168, key: 'tostada' });
    });

    it('holds exactly the measured rows', () => {
        expect(FLOOR_PIECE_SEEDS.map((s) => `${s.key}=${s.grams}`)).toEqual([
            'tostada=14', 'taco shell=11.5', 'chile relleno=149', 'enchilada=131.5',
            'quesadilla=113', 'empanada=71', 'flauta=74.5', 'sope=58', 'galleta maria=5.4', 'galleta salada=3',
        ]);
    });

    it('is off under the bare-guard kill switch', () => {
        const prev = process.env.OFF_BARE_SERVING_GUARD;
        process.env.OFF_BARE_SERVING_GUARD = '0';
        try {
            expect(run('dos chiles rellenos', 'Chile relleno', 235)).toBeNull();
        } finally {
            if (prev === undefined) delete process.env.OFF_BARE_SERVING_GUARD; else process.env.OFF_BARE_SERVING_GUARD = prev;
        }
    });

    it('is a defaulted tier on the wire, not a floor', () => {
        expect(isBorrowedOrDefaultedTier('floor_piece_seed')).toBe(true);
        expect(isFloorTier('floor_piece_seed')).toBe(false);
        expect(portionProvenanceForTier('floor_piece_seed')).toBe('borrowed');
    });
});

describe('buildOffResult on a serving-less OFF record', () => {
    beforeEach(() => {
        (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue({ status: 'error', error: 'declined' });
    });
    async function bill(line: string, id: string, name: string, kcal: number) {
        (hydrateOffCandidate as jest.Mock).mockResolvedValue({
            foodId: id, foodName: name, brandName: null,
            nutrientsPer100g: { calories: kcal, protein: 6, carbs: 20, fat: 9 },
            servingGrams: null, servingDescription: null, servingUnitCount: 1,
            packageQuantity: null, packageQuantityUnit: null,
        });
        const parsed = parseIngredientLine(line);
        const cand = { id, source: 'openfoodfacts', name, score: 1, foodType: 'generic', rawData: {} } as any;
        return buildOffResult(cand, parsed, 0.9, line);
    }
    it('bills `dos chiles rellenos` two chiles', async () => {
        const r = await bill('dos chiles rellenos', 'off_1000000000017', 'Chile relleno', 235);
        expect(r?.servingTier).toBe('floor_piece_seed');
        expect(r?.grams).toBe(298);
    });
    it('bills `dos tostadas` two shells', async () => {
        const r = await bill('dos tostadas', 'off_1000000000024', 'Tostadas', 464);
        expect(r?.servingTier).toBe('floor_piece_seed');
        expect(r?.grams).toBe(28);
    });
    it('keeps the floor for a candy that carries a dish word (`2 hot tamales`)', async () => {
        const r = await bill('2 hot tamales', 'off_1000000000055', 'Hot tamales', 367);
        expect(r?.servingTier).toBe('count_unresolved_floor');
        expect(r?.grams).toBe(100);
    });
    it('keeps the floor for a wrong-food record (`dos enchiladas de pollo` on a consomme)', async () => {
        const r = await bill('dos enchiladas de pollo', 'off_1000000000031', 'Consome de Pollo', 25);
        expect(r?.servingTier).toBe('count_unresolved_floor');
        expect(r?.grams).toBe(100);
    });
    it('bills `dos galletas saladas` two saltines (s483 GALLETA-PIECE)', async () => {
        const r = await bill('dos galletas saladas', 'off_1000000000062', 'Galletas Saladas', 417);
        expect(r?.servingTier).toBe('floor_piece_seed');
        expect(r?.grams).toBe(6);
    });
    it('bills `una galleta maria` one Maria biscuit (s483 GALLETA-PIECE)', async () => {
        const r = await bill('una galleta maria', 'off_1000000000079', 'Galletas Maria', 424);
        expect(r?.servingTier).toBe('floor_piece_seed');
        expect(r?.grams).toBe(5.4);
    });
    it('bills a generic `dos galletas` at the 7 g count seed before the floor (s485 GALLETAS-COUNT)', async () => {
        const r = await bill('dos galletas', 'off_1000000000086', 'Galletas', 417);
        expect(r?.servingTier).toBe('seed_count_default');
        expect(r?.grams).toBe(14);
    });
    it('leaves a drink to the drink cup (`dos limonadas`)', async () => {
        const r = await bill('dos limonadas', 'off_1000000000048', 'Limonada', 46);
        expect(r?.servingTier).toBe('floor_drink_cup');
        expect(r?.grams).toBe(480);
    });
});
