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
    const unitlessQty = parsed && !parsed.unit && parsed.multiplier === 1 ? parsed.qty : null;
    return bareDishPlateGrams({ grams, bareRequest: isBareUnitlessQty1(parsed, line), rawLine: line, foodName, unitlessQty });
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
        ['un huarache', 'Huarache'], ['birria', 'Birria'], ['huevos rancheros', 'Huevos rancheros'],
        ['arroz con frijoles', 'Beans and rice'], ['arroz con leche', 'Arroz con leche'],
    ];
    it.each(KEEPS)('keeps `%s` on %s', (line, food) => {
        expect(run(line, food)).toBeNull();
    });

    // s490 TORTA-320: the two named sandwich tortas bill one torta.
    const TORTA_FIRES: Array<[string, string, number]> = [
        ['una torta de jamon', 'Ham sandwich', 100], ['una torta de jamón', 'Ham sandwich', 100], ['torta de jamón', 'Ham sandwich', 100],
        ['Torta de Jamon', 'Ham sandwich', 100], ['la torta de jamon', 'Ham sandwich', 100],
        ['torta de pierna', 'Roast pork sandwich', 142], ['una torta de pierna', 'Roast pork sandwich', 142],
        // s490 TORTA-BARE: the door sends bare `torta` / `tortas` to the ham sandwich (Diego 2026-12-10, item 26).
        ['torta', 'Ham sandwich', 100], ['una torta', 'Ham sandwich', 100], ['Una Torta', 'Ham sandwich', 100], ['la torta', 'Ham sandwich', 100],
        ['tortas', 'Ham sandwich', 100],
    ];
    it.each(TORTA_FIRES)('bills `%s` on %s (%d g) one torta', (line, food, grams) => {
        const r = run(line, food, grams);
        expect(r?.grams).toBe(320);
        expect(r?.serving).toBe('torta');
    });

    // s490 TORTA-320 controls: bare and plural tortas, counts, English, the omelette / cake / fritter senses, the
    // FatSecret-billed tortas, and every huarache keep their bill.
    const TORTA_KEEPS: Array<[string, string]> = [
        ['torta', 'Torta (Roll)'], ['una torta', 'Torta (Roll)'], ['tortas', 'Tortas'], ['tortas de jamon', 'Ham sandwich'],
        ['2 tortas de jamon', 'Ham sandwich'], ['dos tortas de jamón', 'Ham sandwich'], ['1 torta de jamon', 'Ham sandwich'],
        ['una pieza de torta de jamon', 'Ham sandwich'], ['media torta de jamon', 'Ham sandwich'],
        ['ham torta', 'Ham sandwich'], ['ham sandwich', 'Ham sandwich'], ['a ham sandwich', 'Ham sandwich'],
        ['torta de huevo', 'Egg sandwich'], ['una torta de huevo', 'Torta de huevo'], ['una torta de elote', 'Corn cake'],
        ['torta de papa', 'Tortilla de papa'], ['tortas de camaron', 'Shrimp Tortillas'], ['torta de queso', 'Cheese sandwich'],
        ['torta de pollo', 'Pollo'], ['torta de milanesa', 'Steak sandwich'], ['torta ahogada', 'Carnitas sandwich'],
        ['una torta de tamal', 'Tamal'], ['torta cubana', 'Cuban sandwich'], ['torta de chorizo', 'Chorizo sandwich'],
        ['pastel', 'Pastel'], ['tarta', 'Tarta'], ['torta de jamon y queso', 'Ham sandwich'],
        ['un huarache', 'Huarache'], ['huarache', 'Huarache'], ['huarache de bistec', 'Steak Huarache'], ['huaraches', 'Huaraches'],
        // s490 TORTA-BARE: counted, half, unas, English and the other records bare `torta` / `tortas` rode keep their bill.
        ['2 tortas', 'Ham sandwich'], ['dos tortas', 'Ham sandwich'], ['media torta', 'Ham sandwich'], ['unas tortas', 'Ham sandwich'],
        ['a torta', 'Ham sandwich'], ['una torta', 'Cake'], ['tortas', 'Ham sandwich spread'], ['torta', 'Ham'],
    ];
    it.each(TORTA_KEEPS)('keeps `%s` on %s', (line, food) => {
        expect(run(line, food)).toBeNull();
    });

    // s490 BARE-SALAD-LABEL: a bare salad on a plain-salad record bills one salad in BOTH directions (live labels 361 / 300 g).
    const SALAD_FIRES: Array<[string, string, number]> = [
        ['ensalada', 'Salad', 361], ['una ensalada', 'Ensalada', 300], ['Una Ensalada', 'Salad', 361], ['salad', 'Salad', 361],
        ['a salad', 'Salad', 227], ['salad', 'Salad', 100], ['ensalada verde', 'Garden salad', 171],
        ['ensalada', 'Side Salad', 125], ['la ensalada', 'Green salad', 300],
    ];
    it.each(SALAD_FIRES)('bills `%s` on %s (%d g) one salad', (line, food, grams) => {
        expect(run(line, food, grams)).toEqual({ grams: 150, key: 'ensalada', serving: 'salad' });
    });

    // s490 BARE-SALAD-LABEL controls: named and main salads, a size word, the side-salad line, counts, weights and the records
    // a bare salad line can re-draw onto that are not a plain salad keep their bill.
    const SALAD_KEEPS: Array<[string, string]> = [
        ['ensalada de pollo', 'Salad'], ['ensalada cesar', 'Salad'], ['ensalada césar', 'Caesar Salad'], ['caesar salad', 'Salad'],
        ['chicken salad', 'Salad'], ['ensalada de frutas', 'Salad'], ['ensalada rusa', 'Salad'],
        ['a side salad', 'Side Salad'], ['side salad', 'Salad'], ['a big salad', 'Salad'],
        ['ensaladas', 'Ensalada'], ['200 g de ensalada', 'Ensalada'],
        ['una taza de ensalada', 'Salad'], ['un plato de ensalada', 'Salad'], ['ensalada con pollo', 'Salad'],
        ['ensalada', 'Egg salad'], ['salad', 'Fruit salad'], ['a salad', 'Big Salad'], ['ensalada', 'Ensalada rusa'],
        ['ensalada', 'Salad dressing'], ['salad', 'Salad kit'], ['ensalada', 'Chicken caesar salad'],
    ];
    it.each(SALAD_KEEPS)('keeps `%s` on %s', (line, food) => {
        expect(run(line, food, 361)).toBeNull();
    });

    it('keeps a bare salad already at one salad', () => {
        expect(run('ensalada', 'Salad', 150)).toBeNull();
    });

    // s490 SALAD-SIZE: a size word scales the one salad, up or down, on a plain-salad record (live: 171 / 300 / 170 g grande,
    // 50 g media on the floor).
    const SIZE_FIRES: Array<[string, string, number, number]> = [
        ['una ensalada grande', 'Garden salad', 171, 225], ['una ensalada grande', 'Ensalada', 300, 225],
        ['ensalada grande', 'Salad', 170, 225], ['La ensalada grande', 'Salad', 361, 225],
        ['una ensalada pequeña', 'Ensalada', 300, 112.5], ['ensalada chica', 'Salad', 200, 112.5],
        ['una ensaladita', 'Salad', 361, 112.5], ['ensaladita', 'Garden salad', 171, 112.5],
        ['media ensalada', 'Garden salad', 50, 75], ['media ensalada', 'Salad', 180.5, 75],
        ['media ensalada verde', 'Garden salad', 50, 75], ['half a salad', 'Salad', 113.5, 75],
        // s490 SALAD-MEDIANA: a medium salad is the one salad (live 171 g package_count_sibling on the garden salad).
        ['una ensalada mediana', 'Garden salad', 171, 150], ['ensalada mediana', 'Salad', 361, 150],
        ['Una Ensalada Mediana', 'Ensalada', 300, 150], ['una ensalada mediano', 'Garden salad', 171, 150],
        ['la ensalada mediana', 'Salad', 100, 150],
    ];
    it.each(SIZE_FIRES)('bills `%s` on %s (%d g) as %d g', (line, food, grams, sized) => {
        expect(run(line, food, grams)).toEqual({ grams: sized, key: 'ensalada', serving: 'salad' });
    });

    // s490 SALAD-SIZE controls: a named or dressed sized salad, a count, a unit, a digit, a sized line on a record that is not
    // a plain salad, English size words the parser reads as a unit, and the other rows' sized lines keep their bill.
    const SIZE_KEEPS: Array<[string, string]> = [
        ['una ensalada grande de pollo', 'Salad'], ['ensalada cesar grande', 'Salad'], ['media ensalada de pollo', 'Salad'],
        ['media ensalada cesar', 'Caesar Salad'],
        ['1 ensalada grande', 'Salad'], ['1/2 ensalada', 'Salad'], ['media taza de ensalada', 'Salad'], ['medio plato de ensalada', 'Salad'],
        ['una ensalada grande', 'Egg salad'], ['media ensalada', 'Fruit salad'], ['ensaladita', 'Chicken caesar salad'],
        ['a large salad', 'Salad'], ['a small salad', 'Salad'], ['a big salad', 'Big Salad'], ['una ensalada verde grande', 'Salad'],
        ['media torta', 'Ham sandwich'], ['un ceviche grande', 'Ceviche'], ['medio ceviche', 'Ceviche'],
        // s490 SALAD-MEDIANA controls: named, counted, a digit, a unit, the wrong record, English `medium` (a unit), and `media` + `mediana`.
        ['una ensalada mediana de pollo', 'Salad'],
        ['1 ensalada mediana', 'Salad'], ['una ensalada mediana', 'Egg salad'], ['a medium salad', 'Salad'], ['medium salad', 'Salad'],
        ['media ensalada mediana', 'Salad'], ['una ensalada verde mediana', 'Salad'], ['una papa mediana', 'Salad'],
    ];
    it.each(SIZE_KEEPS)('keeps `%s` on %s', (line, food) => {
        expect(run(line, food, 361)).toBeNull();
    });

    it('keeps a sized salad already at its size', () => {
        expect(run('una ensalada grande', 'Salad', 225)).toBeNull();
        expect(run('media ensalada', 'Salad', 75)).toBeNull();
        expect(run('una ensalada mediana', 'Garden salad', 150)).toBeNull();
        expect(run('dos ensaladas medianas', 'Garden salad', 300)).toBeNull();
    });

    // s490 SALAD-PLURAL-SIZE: a counted salad is that many salads, each at its size (live: `dos ensaladas medianas` 342 g,
    // 2 x the garden salad's 171 g package_count_sibling).
    const COUNT_FIRES: Array<[string, string, number, number]> = [
        ['dos ensaladas medianas', 'Garden salad', 342, 300], ['Dos Ensaladas Medianas', 'Salad', 722, 300],
        ['dos ensaladas medianos', 'Garden salad', 342, 300], ['dos ensaladas grandes', 'Salad', 722, 450],
        ['dos ensaladas chicas', 'Salad', 200, 225], ['dos ensaladas pequeñas', 'Garden salad', 342, 225],
        ['dos ensaladitas', 'Salad', 722, 225], ['tres ensaladas', 'Ensalada', 900, 450], ['dos ensaladas', 'Ensalada', 600, 300],
        ['cuatro ensaladas verdes', 'Salad', 400, 600], ['diez ensaladas', 'Salad', 1000, 1500], ['dos salads', 'Salad', 722, 300],
    ];
    it.each(COUNT_FIRES)('bills `%s` on %s (%d g) as %d g', (line, food, grams, counted) => {
        expect(run(line, food, grams)).toEqual({ grams: counted, key: 'ensalada', serving: 'salad' });
    });

    // s490 SALAD-PLURAL-SIZE controls: a digit, a half, a named salad, the wrong record, a singular after the count, no count
    // word, `un par de`, a count past diez, and the rows without sizes keep their bill.
    const COUNT_KEEPS: Array<[string, string]> = [
        ['dos medias ensaladas', 'Salad'], ['dos ensaladas de pollo', 'Salad'],
        ['dos ensaladas cesar', 'Salad'], ['dos ensaladas medianas', 'Egg salad'], ['dos ensaladas mediana', 'Salad'], ['dos ensaladas grande', 'Salad'],
        ['dos ensalada', 'Salad'], ['ensaladas grandes', 'Salad'], ['un par de ensaladas', 'Salad'], ['doce ensaladas', 'Salad'],
        ['tres ceviches', 'Ceviche'], ['cuatro tortas', 'Ham sandwich'], ['tres ensaladas', 'Fruit salad'],
    ];
    it.each(COUNT_KEEPS)('keeps `%s` on %s', (line, food) => {
        expect(run(line, food, 361)).toBeNull();
    });

    // s490 SALAD-COUNT-DIGIT: a leading digit counts like a count word (live: `3 ensaladas medianas` 513 g, 3 x the garden
    // salad's 171 g package_count_sibling; `2 ensaladas` 200 g on a 300 g Ensalada label).
    const DIGIT_FIRES: Array<[string, string, number, number]> = [
        ['3 ensaladas medianas', 'Garden salad', 513, 450], ['2 ensaladas', 'Ensalada', 200, 300], ['2 ensaladas grandes', 'Salad', 722, 450],
        ['2 ensaladas chicas', 'Salad', 361, 225], ['2 ensaladas medianas', 'Salad', 722, 300], ['2 Ensaladas Pequeñas', 'Garden salad', 342, 225],
        ['2 ensaladitas', 'Salad', 722, 225], ['4 ensaladas verdes', 'Salad', 400, 600], ['10 ensaladas', 'Salad', 1000, 1500],
        ['2 salads', 'Salad', 722, 300], [' 2  ensaladas', 'Ensalada', 600, 300],
    ];
    it.each(DIGIT_FIRES)('bills `%s` on %s (%d g) as %d g', (line, food, grams, counted) => {
        expect(run(line, food, grams)).toEqual({ grams: counted, key: 'ensalada', serving: 'salad' });
    });

    // s490 SALAD-COUNT-DIGIT controls: a digit is never a size word or a bare line (`1 ensalada grande`, refute-saladsize), and
    // counts only as one leading integer 2..10 with no other digit, on a plural, a plain-salad record and the salad row.
    const DIGIT_KEEPS: Array<[string, string]> = [
        ['1 ensalada grande', 'Salad'], ['1 ensalada mediana', 'Salad'], ['1 ensalada', 'Ensalada'], ['1 salad', 'Salad'], ['1 ensaladas', 'Salad'],
        ['0 ensaladas', 'Salad'], ['12 ensaladas', 'Salad'], ['2 1/2 ensaladas', 'Salad'], ['2.5 ensaladas', 'Salad'], ['2x ensaladas', 'Salad'],
        ['2 ensaladas 300g', 'Salad'], ['2 ensalada', 'Salad'], ['2 ensaladas mediana', 'Salad'], ['2 medias ensaladas', 'Salad'],
        ['2 ensaladas de pollo', 'Salad'], ['2 platos de ensalada', 'Salad'], ['2 ensaladas', 'Egg salad'], ['2 dos ensaladas', 'Salad'],
        ['dos ensaladas 2', 'Salad'], ['ensalada 2', 'Salad'], ['2 ensaladas 2', 'Salad'], ['2 3 ensaladas', 'Salad'],
        ['2 ceviches', 'Ceviche'], ['2 tortas', 'Ham sandwich'],
    ];
    it.each(DIGIT_KEEPS)('keeps `%s` on %s', (line, food) => {
        expect(run(line, food, 361)).toBeNull();
    });

    it('keeps a torta whose record is not the sandwich', () => {
        expect(run('una torta de jamon', 'Torta (Roll)')).toBeNull();
        expect(run('una torta de jamon', 'Jamon de pavo')).toBeNull();
        expect(run('torta de jamon', 'Ham')).toBeNull();
        expect(run('torta de pierna', 'Pierna de cerdo')).toBeNull();
        expect(run('torta de pierna', 'Pork roast')).toBeNull();
        expect(run('torta de jamon', 'Ham sandwich spread')).toBeNull();
        expect(run('torta de jamon', 'Ham and cheese sandwich kit')).toBeNull();
    });

    it('keeps a torta on a deli meat sold for a sandwich (s490 refute)', () => {
        expect(run('torta de jamon', 'Sliced Sandwich Ham')).toBeNull();
        expect(run('torta de jamon', 'Sandwich Ham')).toBeNull();
        expect(run('una torta de jamon', 'Jamon para sandwich')).toBeNull();
        expect(run('torta de pierna', 'Pork Breakfast Sandwich Steaks')).toBeNull();
        expect(run('torta de jamon', 'Ham & Munster Torta w/ spicy Brown Mustard')?.grams).toBe(320);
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
        expect(run('una torta de jamon', 'Ham sandwich', 320)).toBeNull();
        expect(run('torta de pierna', 'Roast pork sandwich', 403)).toBeNull();
    });

    it('holds exactly the measured rows', () => {
        expect(BARE_DISH_PLATES.map((r) => [r.key, r.grams])).toEqual([
            ['ceviche', 300], ['arroz con pollo', 350], ['pollo en mole', 250], ['camarones a la diabla', 250], ['coctel de camaron', 227],
            ['torta de jamon', 320], ['torta de pierna', 320], ['ensalada', 150],
        ]);
        expect(BARE_DISH_PLATES.filter((r) => r.serving).map((r) => [r.key, r.serving])).toEqual([['torta de jamon', 'torta'], ['torta de pierna', 'torta'], ['ensalada', 'salad']]);
        expect(BARE_DISH_PLATES.filter((r) => r.twoWay).map((r) => r.key)).toEqual(['ensalada']);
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
    it('bills `ensalada` one salad UNDER its 361 g label (s490 BARE-SALAD-LABEL)', async () => {
        const r = await bill('ensalada', 'off_1000000000116', 'Salad', 361, '361.0g');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(150);
        expect(r?.servingDescription).toBe('1 salad (~150g, dish default)');
    });
    it('bills `una ensalada` one salad under its 300 g label (s490 BARE-SALAD-LABEL)', async () => {
        const r = await bill('una ensalada', 'off_1000000000123', 'Ensalada', 300, '300.0g');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(150);
    });
    it('bills `una ensalada grande` one and a half salads under its 300 g label (s490 SALAD-SIZE)', async () => {
        const r = await bill('una ensalada grande', 'off_1000000000123', 'Ensalada', 300, '300.0g');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(225);
        expect(r?.servingDescription).toBe('1 salad (~225g, dish default)');
    });
    it('bills `media ensalada` half a salad over the floor (s490 SALAD-SIZE)', async () => {
        const r = await bill('media ensalada', 'off_1000000000147', 'Garden salad', null, null);
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(75);
        expect(r?.servingDescription).toBe('0.5 salad (~75g, dish default)');
    });
    it('bills `una ensalada mediana` one salad under its 171 g label (s490 SALAD-MEDIANA)', async () => {
        const r = await bill('una ensalada mediana', 'off_1000000000168', 'Garden salad', 171, '171.0g');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(150);
        expect(r?.servingDescription).toBe('1 salad (~150g, dish default)');
    });
    it('bills `dos ensaladas medianas` two salads under its 171 g label (s490 SALAD-PLURAL-SIZE)', async () => {
        const r = await bill('dos ensaladas medianas', 'off_1000000000175', 'Garden salad', 171, '171.0g');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(300);
        expect(r?.servingDescription).toBe('2 salad (~300g, dish default)');
    });
    it('bills `3 ensaladas medianas` three salads under its 171 g label: a digit counts (s490 SALAD-COUNT-DIGIT)', async () => {
        const r = await bill('3 ensaladas medianas', 'off_1000000000182', 'Garden salad', 171, '171.0g');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(450);
        expect(r?.servingDescription).toBe('3 salad (~450g, dish default)');
    });
    it('keeps `2 ensaladas 300g` on its label: a second digit is not a count (s490 SALAD-COUNT-DIGIT)', async () => {
        expect((await bill('2 ensaladas 300g', 'off_1000000000189', 'Salad', 361, '361.0g'))?.servingTier).not.toBe('bare_dish_plate');
    });
    it('keeps `media ensalada de pollo` off the salad row (s490 SALAD-SIZE)', async () => {
        const r = await bill('media ensalada de pollo', 'off_1000000000154', 'Salad', null, null);
        expect(r?.servingTier).not.toBe('bare_dish_plate');
    });
    it('keeps `1 ensalada grande` on its label: a digit is not a size word (s490 SALAD-SIZE)', async () => {
        expect((await bill('1 ensalada grande', 'off_1000000000161', 'Salad', 361, '361.0g'))?.servingTier).not.toBe('bare_dish_plate');
    });
    it('keeps `a side salad` on its label (s490 BARE-SALAD-LABEL)', async () => {
        expect((await bill('a side salad', 'off_1000000000130', 'Side Salad', 125, '1 pack (125 g)'))?.servingTier).not.toBe('bare_dish_plate');
    });
    it('bills `una torta de jamón` one torta over its 100 g label (s490 TORTA-320)', async () => {
        const r = await bill('una torta de jamón', 'off_1000000000079', 'Ham sandwich', 100, '100.0g');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(320);
        expect(r?.servingDescription).toBe('1 torta (~320g, dish default)');
    });
    it('bills `torta de pierna` one torta over its 142 g label (s490 TORTA-320)', async () => {
        const r = await bill('torta de pierna', 'off_1000000000086', 'Roast pork sandwich', 142, '5 ONZ (142 g)');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(320);
    });
    it('bills bare `torta` on the ham sandwich the door sends it to one torta (s490 TORTA-BARE)', async () => {
        const r = await bill('torta', 'off_1000000000109', 'Ham sandwich', 100, '100.0g');
        expect(r?.servingTier).toBe('bare_dish_plate');
        expect(r?.grams).toBe(320);
        expect(r?.servingDescription).toBe('1 torta (~320g, dish default)');
    });
    it('keeps bare `torta` on a plain roll (s490 TORTA-320)', async () => {
        const r = await bill('torta', 'off_1000000000093', 'Torta (Roll)', 135, '1 torta (135 g)');
        expect(r?.servingTier).not.toBe('bare_dish_plate');
    });
    it('still says one plate for a plate row', async () => {
        const r = await bill('ceviche', 'off_1000000000017', 'Ceviche', 85, '3 ONZ (85 g)');
        expect(r?.servingDescription).toBe('1 plate (~300g, dish default)');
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
