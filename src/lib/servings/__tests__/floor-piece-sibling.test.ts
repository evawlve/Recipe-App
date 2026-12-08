/**
 * floorPieceSiblingGrams() (s483 NAME-PIECE-SIB): a counted piece that buildOffResult() still billed at the
 * `count_unresolved_floor` flat 100 g bills qty x the median piece weight OTHER same-name OFF records state on
 * their labels. Record names and kcal/100 g are measured OFF floor-census rows (seat-floor fixture) or invented
 * OFF-shaped rows; the label rows are OFF-shaped label strings built from the measured medians (seat-piecesib).
 */

import {
    floorPieceSiblingGrams,
    floorPieceSiblingHeads,
    namePieceVariants,
    pieceLabel,
    pieceSiblingGrams,
    pieceStem,
    PieceSiblingRow,
} from '../floor-piece-sibling';
import { parseIngredientLine } from '../../parse/ingredient-line';
import { isBorrowedOrDefaultedTier, isFloorTier, portionProvenanceForTier } from '../../mapping/serving-ai-tiers';
import { buildOffResult } from '../../mapping/map-ingredient-with-fallback';
import { hydrateOffCandidate } from '../../openfoodfacts/hydrate';
import { getOrCreateAmbiguousServing } from '../../mapping/ambiguous-unit-backfill';
import { prisma } from '../../db';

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

/** OFF-shaped label rows: `${count} ${word} (${count x per} g)` at one kcal/100 g. */
function labels(word: string, kcal: number, per: number[], count = 1): PieceSiblingRow[] {
    return per.map((g) => ({ servingSize: `${count} ${word} (${Math.round(count * g * 10) / 10} g)`, servingGrams: count * g, kcal }));
}

// Measured medians (seat-piecesib, read-only SQL over OffFood, 2026-12-08).
const BUNS = labels('bun', 268, [43, 43, 50, 50, 53, 64, 64]);
const FILLETS = labels('fillets', 225, [90, 97, 110, 110, 113, 113, 126], 2);
const ROLLS = labels('rolls', 235, [14.2, 14.2, 14.2, 14.2, 14.2], 6);
const BARS = labels('bar', 383, [50, 58, 60, 60, 64]);
const MACARONS = labels('macarons', 460, [11, 11.6, 12, 13], 2);
const NUGGETS = labels('nuggets', 230, [15.6, 17, 18.2, 19, 20], 4);
const ALMONDS = labels('almonds', 580, [1.2174, 1.2174, 1.2174, 1.2174], 23);
const EMPANADAS = labels('empanada', 250, [71, 71, 78, 85, 94]);
const CROISSANTS = labels('croissant', 400, [45, 57, 57, 60, 65]);
const TOSTADAS = labels('tostadas', 476, [12.8, 14, 15, 15, 16.5], 2);
const TAMALES = labels('tamale', 210, [142, 150, 156]);
const MEATBALLS_MIXED = labels('meatballs', 259, [14.2, 14.2, 17, 20, 28.3, 28.3], 3);

function input(line: string, foodName: string, kcal: number | null, tier: string = FLOOR) {
    const parsed = parseIngredientLine(line);
    const qty = parsed ? parsed.qty * parsed.multiplier : 1;
    return { servingTier: tier, qty, rawLine: line, queryName: parsed?.name ?? '', foodName, kcalPer100g: kcal };
}
function grams(line: string, foodName: string, kcal: number | null, rows: PieceSiblingRow[], tier: string = FLOOR): number | null {
    return pieceSiblingGrams(input(line, foodName, kcal, tier), rows)?.grams ?? null;
}

describe('pieceLabel / pieceStem / namePieceVariants', () => {
    it.each([
        ['1 bun (43 g)', 1, 'bun'],
        ['2 fillets (226 g)', 2, 'fillet'],
        ['6 Pizza Rolls (85 g)', 6, 'roll'],
        ['23 almonds (28 g)', 23, 'almond'],
        ['3 patties (120 g)', 3, 'patty'],
    ])('reads %s as %s x %s', (ss, count, head) => {
        expect(pieceLabel(ss)).toMatchObject({ count, head });
    });
    it.each([
        ['1 slice (30 g)'], ['2 pieces (60 g)'], ['1 serving (85 g)'], ['1 package (42 g)'], ['30 g'], ['1/4 pizza (120 g)'],
        ['1 cup (240 ml)'], ['1 stick (28 g)'], ['30 crackers (31 g)'], ['1 large (50 g)'],
    ])('reads %s as no named piece (or a count over 24)', (ss) => {
        expect(pieceLabel(ss)).toBeNull();
    });
    it('stems plurals one way for the label, the record and the line', () => {
        expect(['buns', 'patties', 'tomatoes', 'peaches', 'empanadas', 'hummus'].map(pieceStem)).toEqual(['bun', 'patty', 'tomato', 'peach', 'empanada', 'hummus']);
    });
    it('asks for the case and plural spellings of the record name, at most 25', () => {
        const v = namePieceVariants('Hamburger bun');
        expect(v).toEqual(expect.arrayContaining(['Hamburger bun', 'hamburger bun', 'HAMBURGER BUN', 'Hamburger Bun', 'Hamburger buns', 'hamburger buns']));
        expect(v.length).toBeLessThanOrEqual(25);
        expect(namePieceVariants('Salmon fillets')).toEqual(expect.arrayContaining(['Salmon fillet', 'salmon fillets', 'Salmon Fillets']));
        expect(namePieceVariants(' ')).toEqual([]);
    });
});

describe('pieceSiblingGrams', () => {
    const FIRES: Array<[string, string, number, PieceSiblingRow[], number]> = [
        ['hamburger bun', 'Hamburger bun', 246, BUNS, 50],
        ['a hamburger bun', 'Hamburger bun', 246, BUNS, 50],
        ['2 hamburger buns', 'Hamburger buns', 277, BUNS, 100],
        ['two salmon fillets', 'Salmon fillets', 217, FILLETS, 220],
        ['6 pizza rolls', 'Pizza Rolls', 255, ROLLS, 85.2],
        ['1 protein bar', 'protein bar', 398, BARS, 60],
        ['a macaron', 'Macaron', 500, MACARONS, 11.8],
        ['20 chicken nuggets', 'chicken nuggets', 237, NUGGETS, 364],
        ['15 almonds', 'almonds', 600, ALMONDS, 18],
        ['an almond', 'almonds', 600, ALMONDS, 1.2],
        ['tres empanadas', 'Empanadas', 251, EMPANADAS, 234],
        ['2 croissants', 'Croissants', 394, CROISSANTS, 114],
        ['dos tostadas', 'Tostadas', 464, TOSTADAS, 30],
        ['spinach wrap', 'Spinach wrap', 296, labels('wrap', 280, [68, 68, 100]), 68],
    ];
    it.each(FIRES)('bills %s on %s (%s kcal) as %s g', (line, food, kcal, rows, g) => {
        expect(grams(line, food, kcal, rows)).toBe(g);
    });

    const DECLINES: Array<[string, string, number | null, PieceSiblingRow[], string, string]> = [
        // not the floor
        ['hamburger bun', 'Hamburger bun', 246, BUNS, 'label_serving_default', 'another tier'],
        ['hamburger bun', 'Hamburger bun', 246, BUNS, 'floor_piece_seed', 'the table answered'],
        // the line is not a piece count
        ['40 almonds', 'almonds', 600, ALMONDS, FLOOR, 'count above the cap (48 g would pass the gram cap)'],
        ['12 croissants', 'Croissants', 394, CROISSANTS, FLOOR, 'more than 600 g'],
        ['meatballs 4', 'meatballs', 259, labels('meatballs', 259, [20, 20, 21, 22], 3), FLOOR, 'a digit the parser did not read'],
        ['3% meatballs', 'meatballs', 259, labels('meatballs', 259, [20, 20, 21, 22], 3), FLOOR, 'a percent is not a count'],
        ['dos mini empanadas', 'Mini Empanadas', 251, EMPANADAS, FLOOR, 'the line asks for a mini'],
        ['a side of pizza rolls', 'Pizza Rolls', 255, ROLLS, FLOOR, 'a portion phrase: `side` is no word of the record'],
        ['carrot cake slice', 'Carrot cake slice', 391, labels('cake', 357, [95, 97, 99, 102]), FLOOR, 'a measure word on the line'],
        ['rice cakes', 'Rice cakes', 384, labels('cakes', 400, [10, 10, 10.5, 11], 2), FLOOR, 'a bare plural asks for a serving'],
        ['almond', 'almonds', 600, ALMONDS, FLOOR, 'a bare singular under 20 g asks for a serving'],
        // the record is not what the line names
        ['dos tostadas de frijoles', 'Tostadas', 464, TOSTADAS, FLOOR, 'a dressed tostada on a shell'],
        ['2 tostadas with beans', 'Tostadas', 464, TOSTADAS, FLOOR, 'a dressed tostada on a shell'],
        ['dos almendras tostadas', 'Tostadas', 464, TOSTADAS, FLOOR, 'tostada as an adjective'],
        ['queso quesadilla', 'Quesadilla', 250, labels('quesadilla', 225, [113, 113, 113]), FLOOR, 'the line names the cheese'],
        ['enchilada sauce', 'Chicken Enchiladas', 144, labels('enchilada', 142, [128, 155, 160, 170]), FLOOR, 'the line names a sauce'],
        ['2 enchiladas', 'Enchilada sauce', 40, labels('enchilada', 40, [128, 155, 160]), FLOOR, 'the record is a sauce'],
        ['dos quesadillas', 'Queso Quesadilla', 357, labels('quesadilla', 357, [113, 113, 113]), FLOOR, 'the record is a cheese'],
        ['dos tamales', 'Tamales', 204, TAMALES, FLOOR, 'tamale is priced by golden n-s429-03'],
        // the siblings do not agree on one piece of this food
        ['two apricots', 'Apricot', 50, labels('apricots', 257, [8.3, 8.7, 9, 9.3], 5), FLOOR, 'a dried-fruit sibling'],
        ['4 meatballs', 'Meatballs', 353, MEATBALLS_MIXED, FLOOR, 'cocktail and dinner meatballs'],
        ['two chiles rellenos', 'Chile relleno', 235, labels('chile relleno', 274, [113]), FLOOR, 'one label'],
        ['6 pizza rolls', 'Pizza Rolls', 255, labels('mini rolls', 235, [14.2, 14.2, 14.2], 6), FLOOR, 'mini labels'],
        ['2 bread', 'Bread', 256, labels('slice', 260, [28, 30, 32, 35]), FLOOR, 'a measure label'],
        ['hamburger bun', 'Hamburger bun', null, BUNS, FLOOR, 'no panel'],
        // three labels that do not agree end to end (refute-piecesib)
        ['10 gummy bears', 'Gummy Bears', 454, labels('bears', 350, [3, 5, 5], 5), FLOOR, '3 g and 5 g bears'],
        ['3 chicken breast tenderloins', 'Chicken Breast Tenderloins', 80, labels('tenderloin', 90, [60, 112, 113.4]), FLOOR, 'two 4-oz servings labelled one tenderloin'],
        ['3 original meatballs', 'Original Meatballs', 329, labels('meatballs', 290, [14.2, 14.2, 28.3], 3), FLOOR, 'two meatball sizes'],
    ];
    it.each(DECLINES)('keeps the floor: %s on %s (%s kcal; %s)', (line, food, kcal, rows, tier) => {
        expect(grams(line, food, kcal, rows, tier)).toBeNull();
    });

    it('is off under the bare-guard kill switch', () => {
        const prev = process.env.OFF_BARE_SERVING_GUARD;
        process.env.OFF_BARE_SERVING_GUARD = '0';
        try {
            expect(grams('hamburger bun', 'Hamburger bun', 246, BUNS)).toBeNull();
        } finally {
            if (prev === undefined) delete process.env.OFF_BARE_SERVING_GUARD; else process.env.OFF_BARE_SERVING_GUARD = prev;
        }
    });

    it('borrows only the piece the line names (`hamburger bun` ignores patty labels under the same name)', () => {
        expect(grams('hamburger bun', 'Hamburger bun', 246, [...BUNS, ...labels('patty', 268, [113, 113, 113, 113, 113, 113, 113, 113])])).toBe(50);
    });

    it('reads no percent as a count (`3% meatballs` read as three)', () => {
        const rows = labels('meatballs', 259, [20, 20, 21, 22], 3);
        expect(pieceSiblingGrams({ servingTier: FLOOR, qty: 3, rawLine: '3% meatballs', queryName: 'meatballs', foodName: 'meatballs', kcalPer100g: 259 }, rows)).toBeNull();
        expect(pieceSiblingGrams({ servingTier: FLOOR, qty: 3, rawLine: '3 meatballs', queryName: 'meatballs', foodName: 'meatballs', kcalPer100g: 259 }, rows)?.grams).toBe(61.5);
    });

    it('needs no read when the line gate fails', () => {
        expect(floorPieceSiblingHeads(input('rice cakes', 'Rice cakes', 384))).toBeNull();
        expect(floorPieceSiblingHeads(input('hamburger bun', 'Hamburger bun', 246))).toEqual(new Set(['hamburger', 'bun']));
    });

    it('is a defaulted tier on the wire, not a floor', () => {
        expect(isBorrowedOrDefaultedTier('floor_piece_sibling')).toBe(true);
        expect(isFloorTier('floor_piece_sibling')).toBe(false);
        expect(portionProvenanceForTier('floor_piece_sibling')).toBe('borrowed');
    });
});

describe('floorPieceSiblingGrams: the indexed read', () => {
    const queryRaw = prisma.$queryRaw as jest.Mock;
    afterEach(() => queryRaw.mockReset().mockResolvedValue([]));

    it('reads OffFood by the record name spellings, excluding the record itself', async () => {
        queryRaw.mockResolvedValue(BUNS);
        const r = await floorPieceSiblingGrams({ ...input('hamburger bun', 'Hamburger bun', 246), selfBarcode: '1000000000017' });
        expect(r).toMatchObject({ grams: 50, head: 'bun', samples: 7 });
        const [strings, ...values] = queryRaw.mock.calls[0];
        expect(strings.join('?')).toContain('name = ANY(');
        expect(values[0]).toEqual(namePieceVariants('Hamburger bun'));
        expect(values[1]).toBe('1000000000017');
    });
    it('issues no read when the line gate fails', async () => {
        expect(await floorPieceSiblingGrams({ ...input('rice cakes', 'Rice cakes', 384), selfBarcode: '1000000000024' })).toBeNull();
        expect(queryRaw).not.toHaveBeenCalled();
    });
    it('keeps the floor when the read throws', async () => {
        queryRaw.mockRejectedValue(new Error('db down'));
        expect(await floorPieceSiblingGrams({ ...input('hamburger bun', 'Hamburger bun', 246), selfBarcode: '1000000000031' })).toBeNull();
    });
});

describe('buildOffResult on a serving-less OFF record', () => {
    const queryRaw = prisma.$queryRaw as jest.Mock;
    beforeEach(() => {
        (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue({ status: 'error', error: 'declined' });
    });
    afterEach(() => queryRaw.mockReset().mockResolvedValue([]));
    function siblingsAre(rows: PieceSiblingRow[]) {
        queryRaw.mockImplementation((strings: TemplateStringsArray) =>
            Promise.resolve(Array.isArray(strings) && strings.join('?').includes('name = ANY(') ? rows : []));
    }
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
    it('bills `two salmon fillets` two fillets', async () => {
        siblingsAre(FILLETS);
        const r = await bill('two salmon fillets', 'off_1000000000048', 'Salmon fillets', 217);
        expect(r?.servingTier).toBe('floor_piece_sibling');
        expect(r?.grams).toBe(220);
    });
    it('bills `6 pizza rolls` six rolls', async () => {
        siblingsAre(ROLLS);
        const r = await bill('6 pizza rolls', 'off_1000000000055', 'Pizza Rolls', 255);
        expect(r?.servingTier).toBe('floor_piece_sibling');
        expect(r?.grams).toBe(85.2);
    });
    it('lets the FLOOR-PIECE-ES table answer first (`2 chicken enchiladas`)', async () => {
        siblingsAre(labels('enchiladas', 142, [128, 155, 160, 170, 182], 2));
        const r = await bill('2 chicken enchiladas', 'off_1000000000062', 'Chicken Enchiladas', 144);
        expect(r?.servingTier).toBe('floor_piece_seed');
        expect(r?.grams).toBe(263);
    });
    it('keeps the floor for a mixed group (`4 meatballs`)', async () => {
        siblingsAre(MEATBALLS_MIXED);
        const r = await bill('4 meatballs', 'off_1000000000079', 'Meatballs', 353);
        expect(r?.servingTier).toBe('count_unresolved_floor');
        expect(r?.grams).toBe(100);
    });
    it('keeps the floor when no sibling states a piece', async () => {
        const r = await bill('two salmon fillets', 'off_1000000000086', 'Salmon fillets', 217);
        expect(r?.servingTier).toBe('count_unresolved_floor');
        expect(r?.grams).toBe(100);
    });
});
