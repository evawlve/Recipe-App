/**
 * BARE-OWN-CONTAINER (s483): a bare line on a record whose OWN label is one
 * drink container above the bare band (`1 bottle (414 ml)`, `414mL`,
 * `1 can (16 fl oz)`) bills that container (label_serving_default) instead of
 * the brand's median label serving (bare_sibling_serving), which for a
 * ready-to-drink record can be a powder scoop or stick. Records are read-only
 * OffFood rows (name, label, kcal/100 g) and the measured same-brand scan
 * aggregates (snapshots/s481/w2/seat-baresibling/out/replay-fixture.json).
 */
import { buildOffResult } from '../map-ingredient-with-fallback';
import { ownContainerLabelGrams, OWN_CONTAINER_LABEL_MAX_GRAMS } from '../serving/hydration-lane';
import { hydrateOffCandidate } from '../../openfoodfacts/hydrate';
import { parseOffServingSize } from '../../openfoodfacts/serving-resolver';
import { getOrCreateAmbiguousServing } from '../ambiguous-unit-backfill';
import { prisma } from '../../db';
import type { ParsedIngredient } from '../../parse/ingredient-line';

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
jest.mock('../../openfoodfacts/hydrate', () => ({ hydrateOffCandidate: jest.fn() }));
jest.mock('../ambiguous-unit-backfill', () => {
    const actual = jest.requireActual('../ambiguous-unit-backfill');
    return { ...actual, getOrCreateAmbiguousServing: jest.fn() };
});

const mockedQueryRaw = prisma.$queryRaw as jest.Mock;

interface Rec {
    id: string; name: string; brand: string; label: string; grams: number; kcal: number;
    sib: { med: number; n: number; kmed: number; p25?: number; p75?: number };
}
// Measured 2026-12-07 (read-only psql); `sib` = the unbanded same-brand label scan rung (C2) runs.
const R: Record<string, Rec> = {
    soylent:   { id: 'off_0858369006184', name: 'Meal replacement drink', brand: 'Soylent', label: '414mL', grams: 414, kcal: 96.6, sib: { med: 90, n: 18, kmed: 332 } },
    pedialyte: { id: 'off_0070074676029', name: 'Pedialyte', brand: 'Pedialyte', label: '16.9 fl oz (16.9 fl oz)', grams: 499.7921499999999, kcal: 6.0, sib: { med: 15.6, n: 12, kmed: 281 } },
    prime:     { id: 'off_0810116127580', name: 'Hydration', brand: 'Prime', label: '1 bottle (479.107 g)', grams: 479.107, kcal: 4.2, sib: { med: 9.8, n: 80, kmed: 169.5 } },
    ghost:     { id: 'off_0081006640002', name: 'Ghost Energy', brand: 'Ghost', label: '1 can (16 fl oz)', grams: 473.176, kcal: 1.1, sib: { med: 32.5, n: 153, kmed: 273 } },
    quest:     { id: 'off_0817849015986', name: 'Protein Shake', brand: 'Quest', label: '1 portion (414 ml)', grams: 414, kcal: 55.6, sib: { med: 54, n: 449, kmed: 360 } },
    corePower: { id: 'off_0711620020636', name: 'Fairlife Core Power High Protein Milkshake', brand: 'Fairlife', label: '1 bottle (414 ml)', grams: 414, kcal: 55.6, sib: { med: 250, n: 45, kmed: 44.1 } },
    // controls: the borrow stands
    fairlifeMilk: { id: 'off_0559400669671', name: 'Fairlife', brand: 'Fairlife', label: '414.0g', grams: 414, kcal: 41.1, sib: { med: 250, n: 45, kmed: 44.1 } },
    fiveGuys:  { id: 'off_2379159469918951961', name: 'Five Guys, Fries, Regular', brand: 'Five Guys', label: '411.00000000000006g', grams: 411.0000000000001, kcal: 233.9, sib: { med: 25.5, n: 16, kmed: 296.5 } },
    powerade:  { id: 'off_9300675070959', name: 'Powerade', brand: 'Powerade', label: '1 serving (1000 ml)', grams: 1000, kcal: 6.2, sib: { med: 360, n: 34, kmed: 22.2 } },
    espresso:  { id: 'off_1340237957548', name: 'Double Espresso', brand: 'Dare', label: '750 ml', grams: 750, kcal: 28, sib: { med: 34, n: 184, kmed: 428.8 } },
    creamer:   { id: 'off_0005000027007', name: 'Coffee mate french vanilla creamer', brand: 'Nestle', label: '2 tb (32 fl oz)', grams: 946.352, kcal: 3.7, sib: { med: 33, n: 451, kmed: 450 } },
    // r2 helper-only rows (no buildOffResult run, so no scan aggregate): real OffFood labels that are not ONE
    // container of the drink (whole-table read 2026-12-07, refute-baresibling)
    cube:      { id: 'off_20995201', name: 'Chicken Stock Cubes', brand: 'Newgate', label: '1 cube (450 ml)', grams: 450, kcal: 7.1, sib: { med: 0, n: 0, kmed: 0 } },
    twoPortion: { id: 'off_4062139024421', name: 'Pepsi', brand: 'Pepsi.Cola', label: '2 portion (500 ml)', grams: 500, kcal: 18.4, sib: { med: 0, n: 0, kmed: 0 } },
    halfBottle: { id: 'off_0852043003810', name: 'Kale It Up', brand: 'BluePrint', label: '0.5 BOTTLE (473 ml)', grams: 473, kcal: 23, sib: { med: 0, n: 0, kmed: 0 } },
    oil:       { id: 'off_0842798110277', name: 'Extra Virgin Olive Oil', brand: 'Freedom’s Choice', label: '15 Table spoon (500 ml)', grams: 500, kcal: 26, sib: { med: 0, n: 0, kmed: 0 } },
    pint:      { id: 'off_0011110149459', name: 'Cookies N Cream', brand: 'Kroger', label: '1 pint (473 ml)', grams: 473, kcal: 123, sib: { med: 0, n: 0, kmed: 0 } },
    iceCream:  { id: 'off_0076840003938', name: 'Lights! Caramel! Action!', brand: "Ben & Jerry's", label: '1 container (473 ml)', grams: 473, kcal: 249.5, sib: { med: 0, n: 0, kmed: 0 } },
    // a 500 ml bottle that answers a generic line naming no brand (census L253)
    cocoJoy:   { id: 'off_0348603000592', name: 'Pure Coconut Milk, Coffee', brand: 'Coco Joy', label: '500 ml (16.9 fl oz)', grams: 500, kcal: 62, sib: { med: 250, n: 14, kmed: 23.5, p25: 240, p75: 250 } },
    // a 15.2 oz single-serve bottle that answers juice lines (cold winner of `tropicana orange juice`, 2026-12-07)
    tropicana: { id: 'off_0048500008607', name: 'Tropicana Orange Juice', brand: 'Tropicana', label: '15.2 OZA (450 ml)', grams: 450, kcal: 47, sib: { med: 240, n: 196, kmed: 45.8 } },
};

const issued: string[] = [];
function arrange(rec: Rec) {
    const sv = parseOffServingSize(rec.label, rec.grams);
    (hydrateOffCandidate as jest.Mock).mockResolvedValue({
        foodId: rec.id, foodName: rec.name, brandName: rec.brand,
        nutrientsPer100g: { calories: rec.kcal, protein: 0, carbs: 0, fat: 0 },
        servingGrams: rec.grams, servingDescription: sv.description, servingUnitCount: sv.unitCount,
        packageQuantity: null, packageQuantityUnit: null,
    });
    mockedQueryRaw.mockImplementation((strings: TemplateStringsArray) => {
        const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
        if (sql.includes('"brandName" ILIKE') && !sql.includes('"packageQuantity"') && !sql.includes('"servingSize" ~*')) {
            issued.push('brand');
            return Promise.resolve([{ med: rec.sib.med, n: rec.sib.n, p25: rec.sib.p25 ?? null, p75: rec.sib.p75 ?? null, kmed: rec.sib.kmed }]);
        }
        issued.push('other');
        return Promise.resolve([]);
    });
}
const bare = (name: string): ParsedIngredient => ({ qty: 1, multiplier: 1, unit: null, name });
async function run(rec: Rec, line: string) {
    arrange(rec);
    return buildOffResult({ id: rec.id, source: 'openfoodfacts', name: rec.name, score: 1, foodType: 'generic', rawData: {} } as any, bare(line), 0.9, line);
}

beforeEach(() => {
    jest.clearAllMocks();
    issued.length = 0;
    (getOrCreateAmbiguousServing as jest.Mock).mockResolvedValue({ status: 'error', error: 'not mocked' });
});

describe('ownContainerLabelGrams()', () => {
    const own = (r: Rec) => ownContainerLabelGrams(r.grams, parseOffServingSize(r.label, r.grams).description, r.kcal);
    it('reads a volume or container label above the bare band as the record\'s own container', () => {
        expect(own(R.soylent)).toBe(414);
        expect(own(R.pedialyte)).toBeCloseTo(499.79, 2);
        expect(own(R.prime)).toBeCloseTo(479.107, 3);
        expect(own(R.ghost)).toBeCloseTo(473.176, 3);
        expect(own(R.quest)).toBe(414);
        expect(own(R.corePower)).toBe(414);
    });
    it('leaves a gram-only label to the borrow (the parser renders it `1 serving`)', () => {
        expect(own(R.fairlifeMilk)).toBeNull();
        expect(own(R.fiveGuys)).toBeNull();
    });
    it('leaves a container over the cap to the borrow (1 L, 750 ml, a 32 fl oz creamer label)', () => {
        expect(OWN_CONTAINER_LABEL_MAX_GRAMS).toBe(600);
        expect(own(R.powerade)).toBeNull();
        expect(own(R.espresso)).toBeNull();
        expect(own(R.creamer)).toBeNull();
        expect(ownContainerLabelGrams(600, '1 portion (600 ml)')).toBe(600);
        expect(ownContainerLabelGrams(600.5, '1 portion (600.5 ml)')).toBeNull();
    });
    it('needs the label to START with ONE container, a portion of a stated volume, or a volume', () => {
        expect(own(R.cube)).toBeNull();
        expect(own(R.twoPortion)).toBeNull();
        expect(own(R.halfBottle)).toBeNull();
        expect(own(R.oil)).toBeNull();
        expect(own(R.pint)).toBeNull();
        expect(ownContainerLabelGrams(473, '1 canette (473 ml)', 40)).toBe(473);
        expect(ownContainerLabelGrams(473, '16 ONZ (473 ml)', 40)).toBe(473);
    });
    it('leaves a panel above the prepared-drink ceiling (150 kcal/100 g) to the borrow', () => {
        expect(own(R.iceCream)).toBeNull();
        expect(ownContainerLabelGrams(473, '1 container (473 ml)', 150)).toBe(473);
        expect(ownContainerLabelGrams(473, '1 container (473 ml)', null)).toBe(473);
    });
    it('never answers inside the bare band or on an unknown label', () => {
        expect(ownContainerLabelGrams(400, '1 bottle (400 ml)')).toBeNull();
        expect(ownContainerLabelGrams(355, '1 can (355 ml)')).toBeNull();
        expect(ownContainerLabelGrams(414, null)).toBeNull();
        expect(ownContainerLabelGrams(null, '1 bottle (414 ml)')).toBeNull();
        expect(ownContainerLabelGrams(undefined, '1 bottle (414 ml)')).toBeNull();
    });
});

describe('rung (C2) keeps the record\'s own container', () => {
    it.each([
        ['soylent', R.soylent, 414],
        ['pedialyte', R.pedialyte, 499.7921499999999],
        ['prime hydration', R.prime, 479.107],
        ['ghost energy', R.ghost, 473.176],
        ['quest protein shake', R.quest, 414],
        ['fairlife core power', R.corePower, 414],
    ])('`%s` bills its own container, not the brand median', async (line, rec, grams) => {
        const r = await run(rec as Rec, line as string);
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(grams as number, 3);
        expect(issued).not.toContain('brand');
    });
    it('soylent bills one 414 ml bottle at its own panel (about 400 kcal, not 87)', async () => {
        const r = await run(R.soylent, 'soylent meal replacement shake');
        expect(r?.kcal).toBeCloseTo(399.9, 1);
    });
});

describe('rung (C2) still borrows where the label is not one container', () => {
    it.each([
        ['fairlife', R.fairlifeMilk, 250],
        ['regular five guys fries', R.fiveGuys, 25.5],
        ['powerade zero', R.powerade, 360],
        ['double espresso', R.espresso, 34],
        ['coffee mate french vanilla creamer', R.creamer, 33],
    ])('`%s` keeps bare_sibling_serving', async (line, rec, grams) => {
        const r = await run(rec as Rec, line as string);
        expect(r?.servingTier).toBe('bare_sibling_serving');
        expect(r?.grams).toBe(grams);
        expect(issued).toContain('brand');
    });
});

describe('the line must name the record\'s brand and no juice (s483 census: 4 reachable lines, 10 events keep the borrow)', () => {
    it('a bare `orange juice` that resolves a 15.2 oz Tropicana bottle keeps the brand median (a glass)', async () => {
        const r = await run(R.tropicana, 'orange juice');
        expect(r?.servingTier).toBe('bare_sibling_serving');
        expect(r?.grams).toBe(240);
        expect(issued).toContain('brand');
    });
    it('a generic `coconut milk coffee` on a Coco Joy bottle names no brand: it keeps the brand median', async () => {
        const r = await run(R.cocoJoy, 'coconut milk coffee');
        expect(r?.servingTier).toBe('bare_sibling_serving');
        expect(r?.grams).toBe(250);
    });
    it('`coco joy coconut milk coffee` names the brand: it bills the bottle', async () => {
        const r = await run(R.cocoJoy, 'coco joy coconut milk coffee');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBe(500);
    });
    it('`tropicana orange juice` names the brand and a juice: it keeps the glass too', async () => {
        const r = await run(R.tropicana, 'tropicana orange juice');
        expect(r?.servingTier).toBe('bare_sibling_serving');
        expect(r?.grams).toBe(240);
    });
    it('the same bottle on a line with no juice word bills the bottle', async () => {
        const r = await run(R.tropicana, 'tropicana');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBe(450);
    });
});
