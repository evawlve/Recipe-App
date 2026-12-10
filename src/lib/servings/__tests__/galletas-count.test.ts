/**
 * s485 GALLETAS-COUNT — a counted plain galleta bills that many small biscuits (7 g each,
 * getDefaultCountServing()'s exact-only `galleta` row), not that many packages.
 *
 * Live, deploy 83 warm nosave (2026-12-09): `dos galletas` / `2 galletas` 226.8 g, `tres galletas` 340.2 g,
 * `1 galleta` 113.4 g, each on off_0195602012701 (`Galletas`, no brand, no label serving, a 113.4 g package),
 * servingTier package_count_own. The record's first name token (`Galletas`) passes as buildOffResult()'s
 * pseudo-brand and `galleta` is not a piece noun pieceNounInName() knows, so the whole-package rung (D)
 * multiplied the package by the count. The seed rung (B) runs before (D), so a seeded name never reaches it.
 *
 * Fixtures: every `parsed` comes from parseIngredientLine(rawLine); every label from parseOffServingSize().
 * The panel's energy is derived from its macros (Atwater 4/4/9), so this file states no energy figure.
 */

import { buildOffResult } from '../../mapping/map-ingredient-with-fallback';
import { hydrateOffCandidate } from '../../openfoodfacts/hydrate';
import { getOrCreateAmbiguousServing } from '../../mapping/ambiguous-unit-backfill';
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

jest.mock('../../mapping/ambiguous-unit-backfill', () => {
    const actual = jest.requireActual('../../mapping/ambiguous-unit-backfill');
    return {
        ...actual,
        getOrCreateAmbiguousServing: jest.fn(),
    };
});

const ID = 'off_0195602012701';
const PACKAGE_GRAMS = 113.3980925;
const MACROS = { protein: 6, carbs: 70, fat: 18 };
const PANEL = { ...MACROS, calories: 4 * MACROS.protein + 4 * MACROS.carbs + 9 * MACROS.fat };

function makeHydrated(foodName: string, servingSize: string | null, servingGrams: number | null, packageQuantity: number | null) {
    const label = servingSize
        ? parseOffServingSize(servingSize, servingGrams)
        : { grams: null, description: null, unitCount: null };
    return {
        foodId: ID,
        foodName,
        brandName: null,
        nutrientsPer100g: PANEL,
        servingGrams: label.grams,
        servingDescription: label.description,
        servingUnitCount: label.unitCount,
        packageQuantity,
        packageQuantityUnit: packageQuantity != null ? 'g' : null,
    };
}

async function run(rawLine: string, foodName: string, packageQuantity: number | null = PACKAGE_GRAMS,
    servingSize: string | null = null, servingGrams: number | null = null) {
    (hydrateOffCandidate as jest.Mock).mockResolvedValue(makeHydrated(foodName, servingSize, servingGrams, packageQuantity));
    const parsed = parseIngredientLine(rawLine);
    const candidate = { id: ID, source: 'openfoodfacts' as const, name: foodName, score: 1, foodType: 'generic', rawData: {} } as any;
    return buildOffResult(candidate, parsed, 0.9, rawLine);
}

beforeEach(() => {
    jest.clearAllMocks();
    (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue({ status: 'error', error: 'not mocked' });
});

describe('a counted plain galleta on the serving-less Galletas record bills n x 7 g, not n packages', () => {
    it.each([
        ['dos galletas', 14],
        ['2 galletas', 14],
        ['tres galletas', 21],
        ['1 galleta', 7],
        ['2 galleta', 14],
        ['un par de galletas', 14],
        ['doce galletas', 84],
        // Live, deploy 83 warm nosave (refute-galletas, 2026-12-09): `dos galletitas` rode the same `galletas` cache
        // row (normalizedForm `galletas`) to off_0195602012701 and billed 226.8 g package_count_own.
        ['dos galletitas', 14],
    ])('%s -> %d g seed_count_default', async (line, grams) => {
        const r = await run(line, 'Galletas');
        expect(r?.servingTier).toBe('seed_count_default');
        expect(r?.grams).toBeCloseTo(grams, 1);
    });

    it('holds on a serving-less Galletas record with no package too (the floor record the cache drew before)', async () => {
        const r = await run('dos galletas', 'Galletas', null);
        expect(r?.servingTier).toBe('seed_count_default');
        expect(r?.grams).toBeCloseTo(14, 1);
    });
});

describe('lines this row does not move', () => {
    // QUEUED (BARE-GALLETA): a digitless qty-1 line asks for A SERVING, so the bare tiny-piece rule skips a 7 g seed and
    // the whole-package rung still bills the package. A later row moves these pins on purpose.
    it.each([['una galleta'], ['galleta']])('%s stays package_count_own 113.4 g', async (line) => {
        const r = await run(line, 'Galletas');
        expect(r?.servingTier).toBe('package_count_own');
        expect(r?.grams).toBeCloseTo(PACKAGE_GRAMS, 1);
    });

    it.each([['galletas'], ['unas galletitas']])('a bare plural `%s` never reads the seed', async (line) => {
        const r = await run(line, 'Galletas');
        expect(r?.servingTier).not.toBe('seed_count_default');
    });

    // QUEUED ((D) census): `2 galletas grandes` rides the same cache row (normalizedForm `galletas`, 226.8 g live), but a
    // big cookie is not a 7 g biscuit, so the size word keeps the seed off and the package rung still bills it.
    it('`2 galletas grandes` stays package_count_own (a size word is not a plain galleta)', async () => {
        const r = await run('2 galletas grandes', 'Galletas');
        expect(r?.servingTier).toBe('package_count_own');
        expect(r?.grams).toBeCloseTo(2 * PACKAGE_GRAMS, 1);
    });

    it('`dos galletas saladas` on a serving-less Galletas Saladas record keeps floor_piece_seed 6 g', async () => {
        const r = await run('dos galletas saladas', 'Galletas Saladas', null);
        expect(r?.servingTier).toBe('floor_piece_seed');
        expect(r?.grams).toBeCloseTo(6, 1);
    });

    it('`dos galletas de chocolate` on a 13 g label keeps label_serving_default 26 g', async () => {
        const r = await run('dos galletas de chocolate', 'Galletas chocolate', null, '13.0g', 13);
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(26, 1);
    });

    it('`2 cookies` on a label-less Cookies record keeps the 30 g cookie seed', async () => {
        const r = await run('2 cookies', 'Cookies', null);
        expect(r?.servingTier).toBe('seed_count_default');
        expect(r?.grams).toBeCloseTo(60, 1);
    });

    it('`dos paquetes de galletas` never reads the seed', async () => {
        const r = await run('dos paquetes de galletas', 'Galletas');
        expect(r?.servingTier).not.toBe('seed_count_default');
    });
});
