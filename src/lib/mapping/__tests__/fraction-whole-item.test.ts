/**
 * s461 WHOLE-ONE — `half a <item>` with no unit bills the fraction of the item's
 * `whole` weight when the record's "one" is a portion (serving/fraction-whole-item.ts).
 * Measured cold on deploy 46: `half a rotisserie chicken` 50 g (no label), `half a
 * sandwich` 18.5 g (`37.0g`), `quarter of a digiorno pepperoni pizza` 30.75 g (`1 | (123 g)`).
 * OFF only: buildFatSecretResult() is untouched (a FatSecret id has no serving table to
 * persist the estimate in, so it would re-ask the model on every request).
 */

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

import { buildOffResult } from '../map-ingredient-with-fallback';
import { hydrateOffCandidate } from '../../openfoodfacts/hydrate';
import { getOrCreateAmbiguousServing } from '../ambiguous-unit-backfill';
import { parseOffServingSize } from '../../openfoodfacts/serving-resolver';
import { parseIngredientLine } from '../../parse/ingredient-line';
import * as fs from 'fs';
import * as path from 'path';
import {
    FRACTION_ES_WHOLE_GRAMS, FRACTION_WHOLE_MAX_GRAMS, fractionOneShape, fractionSizeUnit, fractionWholeDecline,
    isFractionOfAnItem, recordIsTheItem, spanishFractionHead, spanishHeadRecordIsTheItem, spanishHeadStyleTail,
    spanishHeadWholeGrams, spanishStyleRecordIsTheBird,
    wholeAccepted, wholeBeatsPortion,
} from '../serving/fraction-whole-item';

const amb = getOrCreateAmbiguousServing as jest.Mock;

function offRun(rawLine: string, foodName: string, servingSize: string | null, servingGrams: number | null,
    id = 'off_0218359300577', parseText?: string, per100: Record<string, number> = { calories: 150, protein: 20, carbs: 0, fat: 8 }) {
    const label = servingSize ? parseOffServingSize(servingSize, servingGrams ?? 0) : { grams: null, description: null, unitCount: null };
    (hydrateOffCandidate as jest.Mock).mockResolvedValue({
        foodId: id, foodName, brandName: null,
        nutrientsPer100g: per100,
        servingGrams: label.grams, servingDescription: label.description, servingUnitCount: label.unitCount,
        packageQuantity: null, packageQuantityUnit: null,
    });
    const parsed = parseIngredientLine(parseText ?? rawLine);
    return buildOffResult({ id, source: 'openfoodfacts', name: foodName, score: 1, foodType: 'generic', rawData: {} } as any,
        parsed, 0.9, rawLine);
}

const ENV = process.env.SERVING_FRACTION_WHOLE;
beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.SERVING_FRACTION_WHOLE;
    amb.mockResolvedValue({ status: 'success', grams: 1200 });
});
afterAll(() => { if (ENV === undefined) delete process.env.SERVING_FRACTION_WHOLE; else process.env.SERVING_FRACTION_WHOLE = ENV; });

describe('isFractionOfAnItem — the line asks for a fraction of ONE item', () => {
    it.each([
        'half a rotisserie chicken', 'half an avocado', 'half of a sandwich', '1/2 a bagel', '1/4 an onion',
        'about half a pizza', 'quarter of a digiorno pepperoni pizza',
    ])('fires: %s', (line) => {
        expect(isFractionOfAnItem(parseIngredientLine(line), line)).toBe(true);
    });
    // s463 WORD-FRACTION-COUNT-NOUN (QTY-35): these parsed qty 1 (or 3 `quarters`); the parser now
    // reads them as the fraction, so the rule sees them on the raw line, as it sees the twin.
    it.each([
        ['a quarter of a pizza', '1/4 pizza'], ['three quarters of a burrito', '3/4 burrito'],
        ['a half of a banana', '1/2 banana'],
    ])('fires on the QTY-35 twin parse: %s', (raw, twin) => {
        expect(isFractionOfAnItem(parseIngredientLine(raw), raw)).toBe(true);
        expect(isFractionOfAnItem(parseIngredientLine(twin), raw)).toBe(true);
    });
    it.each([
        '1/2 muffin', '1/4 rotisserie chicken', 'half the cream cheese', 'half of it', 'the remaining half of the lasagna',
        'half sweet tea', '1/2 dressing on the side', 'half to three quarters of a bagel', 'half a cup of rice',
        'a banana', 'one and a half bananas',
    ])('declines: %s', (line) => {
        expect(isFractionOfAnItem(parseIngredientLine(line), line)).toBe(false);
    });
    it.each(['half a glass of milk', 'half an order of fries', 'half a 2 liter of mountain dew', 'half a rack of ribs'])(
        'declines an X-of-Y container item: %s', (line) => {
            // MUTATION M3: drop the `\bof\b` item check -> these fire.
            expect(isFractionOfAnItem(parseIngredientLine(line), line)).toBe(false);
        });
    it('reads the article from the RAW line, so a rewritten parse still qualifies', () => {
        const raw = 'a quarter of a costco rotisserie chicken';
        expect(isFractionOfAnItem(parseIngredientLine('1/4 costco rotisserie chicken'), raw)).toBe(true);
        expect(isFractionOfAnItem(parseIngredientLine('1/4 costco rotisserie chicken'), '1/4 costco rotisserie chicken')).toBe(false);
    });
});

describe('fractionOneShape — is the record\'s "one" a portion?', () => {
    it.each([
        [null, 'a rotisserie chicken'], ['3 oz', 'a rotisserie chicken'], ['177 g', 'a cantaloupe'],
        ['100.0g', 'a pizza'], ['1 portion (85.048 g)', 'a rotisserie chicken'], ['1 | (123 g)', 'a pizza'],
        ['1 serving (85 g)', 'a chicken'],
    ])('portion: %s on %s', (d, item) => expect(fractionOneShape(d, item)).toBe('portion'));
    it.each([
        ['1 muffin', 'a costco muffin'], ['1 medium (7" to 7-7/8" long)', 'a banana'], ['1/8 pie', 'a pumpkin pie'],
        ['1 sandwich', 'a sandwich'], ['1 slice', 'a cheese slice'], ['1 bar (40 g)', 'a snickers bar'],
        // MUTATION M5: add 'slice' to PORTION_WORDS -> this row reads 'portion'.
        ['1 slice (74 g)', 'a cookies and creme pop-tart'], ['1 piece (1/8 9" dia)', 'an apple pie'],
        ['1 can (355 ml)', 'a celsius'],
    ])('whole: %s on %s', (d, item) => expect(fractionOneShape(d, item)).toBe('whole'));
    it.each([['1 cup', 'a glass of milk'], ['240 ml', 'a lemonade'], ['8 fl oz', 'a juice']])(
        'volume: %s', (d, item) => expect(fractionOneShape(d, item)).toBe('volume'));
});

describe('wholeBeatsPortion — raise-only', () => {
    it('takes a heavier whole, refuses a lighter or missing one', () => {
        expect(wholeBeatsPortion(1200, 85)).toBe(true);
        expect(wholeBeatsPortion(69, 177)).toBe(false);
        expect(wholeBeatsPortion(177, 177)).toBe(false);
        expect(wholeBeatsPortion(null, 85)).toBe(false);
    });
});

describe('buildOffResult — fraction_whole_item', () => {
    it('1/3 of a portion-labelled rotisserie chicken bills 1/3 x the whole (QTY-35 twin parse, raw line kept)', async () => {
        const r = await offRun('a third of a sams club rotisserie chicken', 'Rotisserie Chicken', '1 portion (85.048 g)', 85.048,
            'off_0218359300577', '1/3 sams club rotisserie chicken');
        expect(r?.servingTier).toBe('fraction_whole_item');
        expect(r?.grams).toBeCloseTo(400, 0);
        expect(amb).toHaveBeenCalledWith('off_0218359300577', 'Rotisserie Chicken', 'whole', expect.anything());
    });
    it('half a rotisserie chicken with no label bills half the whole, not 50 g', async () => {
        // MUTATION M1: delete the OFF block -> flat_100g_default 50 g.
        const r = await offRun('half a rotisserie chicken', 'Rotisserie chicken', null, null, 'off_0299838006500');
        expect(r?.servingTier).toBe('fraction_whole_item');
        expect(r?.grams).toBeCloseTo(600, 0);
    });
    it('raise-only: a whole lighter than the label keeps qty x label (cantaloupe 69 g vs 177 g)', async () => {
        // MUTATION M2: make wholeBeatsPortion() return true -> 23 g.
        amb.mockResolvedValue({ status: 'success', grams: 69 });
        const r = await offRun('a third of a cantaloupe', 'Cantaloupe', '177 g', 177, 'off_7422832043261', '1/3 cantaloupe');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(59, 0);
    });
    it('an estimator error keeps today', async () => {
        amb.mockResolvedValue({ status: 'error' });
        const r = await offRun('half a rotisserie chicken', 'Rotisserie chicken', null, null, 'off_0299838006500');
        expect(r?.servingTier).toBe('flat_100g_default');
        expect(r?.grams).toBeCloseTo(50, 0);
    });
    it('a label naming the item is a whole item: half a muffin on "1 muffin (113 g)" is not asked', async () => {
        const r = await offRun('half a blueberry muffin', 'Blueberry muffin', '1 muffin (113 g)', 113, 'off_0864710000862');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(56.5, 1);
        expect(amb).not.toHaveBeenCalled();
    });
    it('a volume label keeps today: half a lemonade on "240 ml"', async () => {
        const r = await offRun('half a lemonade', 'Lemonade', '240 ml', 240, 'off_0011110506351');
        expect(r?.servingTier).not.toBe('fraction_whole_item');
        expect(amb).not.toHaveBeenCalled();
    });
    it('no article keeps today: 1/2 spaghetti on "100 g"', async () => {
        const r = await offRun('1/2 spaghetti', 'Spaghetti', '100 g', 100, 'off_4902121239306');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(50, 0);
        expect(amb).not.toHaveBeenCalled();
    });
    it('a unit keeps today: half a cup of rice is not touched', async () => {
        const r = await offRun('half a cup of rice', 'Rice', '100 g', 100, 'off_0000000000017');
        expect(r?.servingTier).not.toBe('fraction_whole_item');
    });
    it('a whole count keeps today: a rotisserie chicken (qty 1)', async () => {
        const r = await offRun('a rotisserie chicken', 'Rotisserie Chicken', '1 portion (85.048 g)', 85.048);
        expect(r?.servingTier).not.toBe('fraction_whole_item');
    });
    it('kill switch SERVING_FRACTION_WHOLE=0 restores today', async () => {
        process.env.SERVING_FRACTION_WHOLE = '0';
        const r = await offRun('half a rotisserie chicken', 'Rotisserie chicken', null, null, 'off_0299838006500');
        expect(r?.servingTier).toBe('flat_100g_default');
        expect(amb).not.toHaveBeenCalled();
    });
    it('a synthetic-barcode chain record keeps its label: half a taco bell mexican pizza on "100g"', async () => {
        // MUTATION M6: drop `!syntheticChainLabel` -> fraction_whole_item, 0.5 x 1200 g.
        const r = await offRun('half a taco bell mexican pizza', 'Taco Bell, Mexican Pizza', '100g', 100, 'off_6167851048066382');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(50, 0);
        expect(amb).not.toHaveBeenCalled();
    });
    it('a real-GTIN record with a mass label is asked: half a sandwich on "37.0g"', async () => {
        amb.mockResolvedValue({ status: 'success', grams: 180 });
        const r = await offRun('half a sandwich', 'Sandwich', '37.0g', 37, 'off_6040590701066');
        expect(r?.servingTier).toBe('fraction_whole_item');
        expect(r?.grams).toBeCloseTo(90, 0);
    });
    it('a record MADE FROM the item is not asked: half an avocado on "Avocado Oil" keeps 7.5 g (rf-whole replay: 250 g)', async () => {
        // MUTATION M9: drop the recordIsTheItem() check -> fraction_whole_item, 0.5 x 1200 g.
        const r = await offRun('half an avocado', 'Avocado Oil', '1 serving (15 g)', 15, 'off_0041618502142');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(7.5, 1);
        expect(amb).not.toHaveBeenCalled();
    });
});

describe('recordIsTheItem — the record and the line share a head word (s461 rf-whole)', () => {
    it.each([
        ['Rotisserie Chicken', 'costco rotisserie chicken'], ['Pepperoni Pizza', 'of a digiorno pepperoni pizza'],
        ['Big mac', 'mcdonalds big mac'], ['Pop-tarts', 'pop-tart'], ['Bell Peppers', 'bell pepper'], ['Hot Pockets', 'hot pocket'],
        ["Wendy's Baconator", 'wendys baconator'], ['Chipotle steak bowl', 'chipotle steak burrito bowl'],
        ['Original Bagels With Cream Cheese', 'bagel with cream cheese'],
    ])('same item: %s / %s', (rec, item) => expect(recordIsTheItem(rec, item)).toBe(true));
    it.each([
        ['Avocado Oil', 'avocado'], ['Muffin mix', 'muffin'], ['Lemon Juice', 'lemon'], ['Cookie Dough', 'cookie'],
        ['85% Lean Ground Beef', 'hamburger'], ['Brisket', 'brisket plate'], ['Beef Chili and Beans', 'beef and bean chili dog'],
        ['Sugar Free Jello', 'sugar free jello cup'], ['Guacamole', 'avocado'], ['Pizza', ''], ['', 'pizza'],
    ])('another product: %s / %s', (rec, item) => expect(recordIsTheItem(rec, item)).toBe(false));
});

describe('r2 (s461 pd-whole2) — the four held-out WORSE classes, each a class guard that keeps today', () => {
    const decline = (line: string, record: string, per100: Record<string, number> | null) =>
        fractionWholeDecline({ itemName: parseIngredientLine(line)?.name, recordName: record, rawLine: line, per100 });

    it('PANEL: a dry-mix / powder / spread panel is never a prepared whole item (Harvest Grain Bowl 403 kcal/100 g)', async () => {
        // MUTATION M10: drop the FRACTION_WHOLE_MAX_KCAL_PER_100G check -> fraction_whole_item, 0.5 x 1200 g.
        const r = await offRun('half a grain bowl', 'Harvest Grain Bowl', null, null, 'off_0000000000101', undefined,
            { calories: 403, protein: 12, carbs: 70, fat: 8 });
        expect(r?.servingTier).toBe('flat_100g_default');
        expect(r?.grams).toBeCloseTo(50, 0);
        expect(amb).not.toHaveBeenCalled();
    });
    it('PANEL: a panel the rank-time drink rules call implausible is declined (Vietnamese iced coffee at 220)', () => {
        // MUTATION M11: drop the assessRankTimePlausibility() check -> null.
        expect(decline('half a vietnamese iced coffee', 'Vietnamese iced coffee', { calories: 220, protein: 3, carbs: 40, fat: 5 }))
            .toBe('implausible_panel');
        expect(decline('half a vietnamese iced coffee', 'Vietnamese iced coffee', { calories: 90, protein: 2, carbs: 16, fat: 2 }))
            .toBeNull();
    });
    it('PANEL: a water-rich prepared panel passes (rotisserie chicken 161, pizza 215, Big Mac 242)', () => {
        expect(decline('half a rotisserie chicken', 'Rotisserie Chicken', { calories: 161, protein: 22, carbs: 0, fat: 8 })).toBeNull();
        expect(decline('half a pizza', 'Pizza', { calories: 215, protein: 9, carbs: 27, fat: 8 })).toBeNull();
        expect(decline('half a big mac', 'Big Mac', { calories: 242, protein: 12, carbs: 20, fat: 13 })).toBeNull();
    });
    it.each([
        ['half a kid size mac and cheese', 'Mac and Cheese'], ['half a mini muffin', 'Muffin'],
        ['half a little rice on the side', 'White Rice'], ['half a fun size snickers', 'Snickers'],
    ])('SIZE: a below-standard size has no unit to ask and keeps today: %s', (line, record) => {
        // MUTATION M12: empty BELOW_STANDARD_SIZE -> null.
        expect(decline(line, record, { calories: 140 })).toBe('below_standard_size');
    });
    it('SIZE: a standard size asks its own unit, read from the parser qualifiers (`a fries` + small)', async () => {
        // MUTATION M15: ask 'whole' instead of fractionSizeUnit() -> called with 'whole'.
        amb.mockResolvedValue({ status: 'success', grams: 800 });
        const r = await offRun('half a large pizza', 'Pizza', '326 g (0.5 PIZZA)', 326, 'off_0856497004010', undefined,
            { calories: 215, protein: 9, carbs: 27, fat: 8 });
        expect(amb).toHaveBeenCalledWith('off_0856497004010', 'Pizza', 'large', expect.anything());
        expect(r?.servingTier).toBe('fraction_whole_item');
        expect(r?.grams).toBeCloseTo(400, 0);
        expect(fractionSizeUnit(parseIngredientLine('half a small fries'))).toBe('small');
        expect(fractionSizeUnit(parseIngredientLine('half a med apple'))).toBe('medium');
        expect(fractionSizeUnit(parseIngredientLine('half a vanilla milkshake, medium'))).toBe('medium');
        expect(fractionSizeUnit(parseIngredientLine('half a rotisserie chicken'))).toBeNull();
    });
    it('PACKAGE: a line naming a package keeps today (half a small container smuckers blackberry)', () => {
        // MUTATION M13: empty PACKAGE_WORDS -> null.
        expect(decline('half a small container smuckers blackberry', 'Strawberry jelly', { calories: 250 })).toBe('package');
    });
    it('PACKAGE: a bottle-sold pour keeps today (half a vodka on `1 portion (42.524 g)` is not half the bottle)', async () => {
        // MUTATION M14: drop the BOTTLE_POUR_RE check -> fraction_whole_item, 0.5 x 750 g.
        amb.mockResolvedValue({ status: 'success', grams: 750 });
        const r = await offRun('half a vodka', 'Vodka', '1 portion (42.524 g)', 42.524, 'off_0000000000102', undefined,
            { calories: 231, protein: 0, carbs: 0, fat: 0 });
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(21.3, 1);
        expect(amb).not.toHaveBeenCalled();
    });
    it('MARGIN: a bare-mass label within 1.5x of the whole may BE the item (half a baked potato on `173.0g`)', async () => {
        // MUTATION M16: drop the BARE_MASS_WHOLE_MARGIN check -> fraction_whole_item, 0.5 x 213 g.
        amb.mockResolvedValue({ status: 'success', grams: 213 });
        const r = await offRun('half a baked potato', 'Baked potato', '173.0g', 173, 'off_0000000000103', undefined,
            { calories: 161, protein: 4, carbs: 37, fat: 0.2 });
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(86.5, 1);
    });
    it('MARGIN: reads the normalizer\'s `1 serving` as a bare mass, and never applies to a real `portion` label', () => {
        expect(wholeAccepted(213, 173, '1 serving')).toBe(false);
        expect(wholeAccepted(180, 37, '1 serving')).toBe(true);
        expect(wholeAccepted(130, 123, '123 g')).toBe(false);
        expect(wholeAccepted(150, 113, '1 portion (113 g)')).toBe(true);
        expect(wholeAccepted(150, 100, null)).toBe(true);
    });
    it('CAP: a whole above FRACTION_WHOLE_MAX_GRAMS is a roast or a multipack and keeps today (Roast Turkey 3,000 g)', async () => {
        // MUTATION M17: drop the FRACTION_WHOLE_MAX_GRAMS check -> fraction_whole_item, 1,500 g.
        amb.mockResolvedValue({ status: 'success', grams: 3000 });
        const r = await offRun('half a roast turkey', 'Roast Turkey', null, null, 'off_0000000000104', undefined,
            { calories: 135, protein: 25, carbs: 0, fat: 3 });
        expect(r?.servingTier).toBe('flat_100g_default');
        expect(r?.grams).toBeCloseTo(50, 0);
        expect(wholeAccepted(FRACTION_WHOLE_MAX_GRAMS, 100, null)).toBe(true);
    });
});

// s483 FRACTION-ES-HEADS: `medio pollo` 50 g, `media pizza` 106 g and `media baguette` 37 g (MEASURED warm, deploy 80,
// off_2272940004648, off_5099839669101 and off_6594780288443, whose labels are `100.0g`, `212.0g` and `74.0g`).
// A listed Spanish head noun stands for the English article; its whole is a SEED, never a model draw.
describe('spanishFractionHead — a Spanish fraction of a LISTED whole item (s483 FRACTION-ES-HEADS)', () => {
    it('the heads and their seeded wholes are pollo 600 g, pizza 600 g and baguette 250 g', () => {
        // MUTATION R1: add 'pastel'; R2: change a seed; E15: drop 'pollo'.
        expect([...FRACTION_ES_WHOLE_GRAMS.entries()].sort()).toEqual([['baguette', 250], ['pizza', 600], ['pollo', 600]]);
    });
    it.each([
        // MUTATION E14: a case-sensitive pattern -> `Medio Pollo`, `MEDIA PIZZA` red.
        'medio pollo', 'media pollo', 'Medio Pollo', 'MEDIA PIZZA', '  medio pollo', 'medio pollo.', 'medio pollo rostizado',
        'medio pollo en mole', 'media pizza', 'media pizza de pepperoni', 'media pizza hawaiana', 'media pizza grande',
        'media pizza de pepperoni grande', 'un tercio de un pollo', 'un tercio de una pizza', 'dos tercios de una pizza',
        'tres cuartos de una pizza', 'tres cuartos de un pollo', 'media baguette', 'medio baguette', 'medio pollo asado',
        'media pizza de jamon', 'media pizza de chorizo',
    ])('fires: %s', (line) => {
        // MUTATION E2: make the function return null -> every row here red.
        expect(spanishFractionHead(parseIngredientLine(line), line)).toBe(foldHead(line));
        expect(isFractionOfAnItem(parseIngredientLine(line), line)).toBe(false);
    });
    it.each([
        'medio litro de leche', 'medio kilo de pollo', 'media taza de pollo', 'medio vaso de leche', 'medio plato de pollo',
        'media docena de huevos', 'media crema', 'media noche', 'medio dia',
    ])('a measure, a count or a product keeps today: %s', (line) => {
        expect(spanishFractionHead(parseIngredientLine(line), line)).toBeNull();
    });
    it.each([
        'media pechuga de pollo', 'medio muslo de pollo', 'media pierna de pollo', 'medio caldo de pollo',
        'media rebanada de pizza', 'medio pedazo de pizza', 'media orden de pizza', 'media caja de pizza', 'medio de pollo',
    ])('a cut, a slice or a container of the head keeps today: %s', (line) => {
        // MUTATION E4: read the head anywhere in the line instead of right after the fraction -> these fire.
        expect(spanishFractionHead(parseIngredientLine(line), line)).toBeNull();
    });
    it.each([
        'media pizza rolls', 'media pizza sauce', 'medio pollo nuggets', 'media baguette chips', 'medio pollo sabor bbq',
        'media pizza snackers', 'medio pollo jamoncitos', 'media pizza slice',
        'media pizza chica', 'media pizza personal', 'medio pollo chico', 'media pizza individual', 'media pizza small',
        // MUTATION R10: drop the accent fold -> `pequeño` / `pequeña` split into pieces and these fire.
        'medio pollo pequeño', 'media pizza pequeña',
    ])('a product made from the head, or a smaller item, keeps today: %s', (line) => {
        // MUTATION R3: drop the NOT-THE-ITEM / SMALL check on the line -> these fire. R9: drop the size-word and unitHint check.
        expect(spanishFractionHead(parseIngredientLine(line), line)).toBeNull();
    });
    it.each([
        'medio pollito', 'media pizzita', 'media pizzas', 'media sandia', 'medio melon', 'media piña', 'medio pastel', 'medio pay',
        'media torta', 'media rosca', 'medio aguacate', 'medio flan', 'medio salmon', 'media milanesa',
    ])('an unlisted head keeps today: %s', (line) => {
        expect(spanishFractionHead(parseIngredientLine(line), line)).toBeNull();
    });
    it.each(['1/2 pollo', '½ pollo', '1/2 pizza', '½ pizza', '0.5 pollo', 'half pizza'])(
        'a numeral or an English word before the head keeps today: %s', (line) => {
            // MUTATION E5: accept a numeral before the head -> `1/2 pollo` fires. E8: accept `half` -> `half pizza` fires.
            expect(spanishFractionHead(parseIngredientLine(line), line)).toBeNull();
        });
    it.each(['un tercio de pizza', 'dos tercios de pizza', 'tres cuartos de pollo'])(
        'a fraction with a numerator needs `de un|una`, as English needs `of a|an`: %s', (line) => {
            // MUTATION E13: make `un|una` after `tercio de` optional -> `un tercio de pizza` fires.
            expect(spanishFractionHead(parseIngredientLine(line), line)).toBeNull();
        });
    it.each(['un cuarto de pollo', 'la mitad de un pollo', 'una pizza', 'un pollo', 'pollo entero', 'dos medios pollos'])(
        'qty 1 or more never qualifies: %s', (line) => {
            expect(spanishFractionHead(parseIngredientLine(line), line)).toBeNull();
        });
    it('a unit or a quantity of one or more on the parse declines, whatever the raw line says', () => {
        const half = parseIngredientLine('medio pollo')!;
        // MUTATION E3: drop the `parsed.unit` check -> 'pollo'.
        expect(spanishFractionHead({ ...half, unit: 'kg' }, 'medio pollo')).toBeNull();
        // MUTATION E6: drop the `q < 1` bound -> 'pollo'.
        expect(spanishFractionHead({ ...half, qty: 1 }, 'medio pollo')).toBeNull();
        expect(spanishFractionHead(half, 'medio pollo')).toBe('pollo');
    });
    it('the parser\'s item must start on the head the raw line names', () => {
        // MUTATION E7: drop the parsed-name check -> 'pollo'.
        expect(spanishFractionHead(parseIngredientLine('media pechuga de pollo'), 'medio pollo')).toBeNull();
        expect(spanishFractionHead(parseIngredientLine('1/2 pollo'), 'medio pollo')).toBe('pollo');
    });
    it.each([
        'half a chicken', 'half a pizza', 'half a rotisserie chicken', 'a quarter of a pizza', 'half a pollo', '1/2 a pizza',
    ])('an English line is the English rule\'s alone: %s', (line) => {
        expect(spanishFractionHead(parseIngredientLine(line), line)).toBeNull();
        expect(isFractionOfAnItem(parseIngredientLine(line), line)).toBe(true);
    });
});

function foldHead(line: string): string {
    return /pollo/i.test(line) ? 'pollo' : /pizza/i.test(line) ? 'pizza' : 'baguette';
}

describe('spanishHeadRecordIsTheItem / spanishHeadWholeGrams (s483 FRACTION-ES-HEADS)', () => {
    it.each([
        ['pollo', 'Pollo'], ['pollo', 'Pollo con Mole'], ['pollo', 'Pollo Asado'], ['pizza', 'Pizza'], ['pizza', 'PIZZA DE QUESO'],
        ['pizza', 'Pizza Salami'], ['pizza', 'pizza pepperoni'], ['pizza', 'Mushroom Pizza'], ['pizza', 'Thin Crust Pizza'],
        ['pizza', 'Cheese Pizza'], ['baguette', 'Baguette'], ['baguette', 'Baguette Francaise'],
    ])('the record is the head: %s on %s', (head, record) => {
        expect(spanishHeadRecordIsTheItem(head, record)).toBe(true);
    });
    it.each([
        ['pollo', 'Arroz con pollo'], ['pollo', 'Caldo De Pollo'], ['pollo', 'Pechuga de pollo'], ['pollo', 'Nuggets de Pollo'],
        ['pollo', 'Pollo Jamoncitos'], ['pollo', 'Pollo rebozado'], ['pollo', 'El Pollo Loco, Horchata, Small'],
        ['pizza', 'Pizza Rolls'], ['pizza', 'Pizza Sauce'], ['pizza', 'Pizza cheese'], ['pizza', 'Pizza crust mix'],
        ['pizza', 'Salsa para pizza'], ['pizza', 'Rebanada de pizza'], ['pizza', 'Cheese Pizza Bites'],
        ['pizza', 'Pizza Snackers'], ['pizza', 'Pizza Roll-Ups'], ['pizza', 'Masa para Pizza'],
        ['baguette', 'Baguette Chips'], ['baguette', 'Baguette Rolls'], ['pizza', ''], ['pizza', null],
    ])('a product, a cut or a dish made from the head is not: %s on %s', (head, record) => {
        // MUTATION R4: drop the NOT-THE-ITEM check on the record; R5: drop the Spanish link words (`Arroz con pollo`).
        expect(spanishHeadRecordIsTheItem(head as string, record as string | null)).toBe(false);
    });
    it('the seed is capped at the record\'s own gram package, never raised, and a ml package is ignored', () => {
        // MUTATION R6: drop the package cap -> 600.
        expect(spanishHeadWholeGrams('pizza', 350, 'g')).toBe(350);
        expect(spanishHeadWholeGrams('pizza', 2000, 'g')).toBe(600);
        expect(spanishHeadWholeGrams('pizza', 350, 'ml')).toBe(600);
        expect(spanishHeadWholeGrams('pollo', null, null)).toBe(600);
        expect(spanishHeadWholeGrams('baguette', 0, 'g')).toBe(250);
        expect(spanishHeadWholeGrams('pastel', null, null)).toBeNull();
    });
});

describe('buildOffResult — a Spanish fraction of a listed head bills the SEEDED whole (s483 FRACTION-ES-HEADS)', () => {
    it('`medio pollo` on a `100.0g` label bills half the seeded bird, asks no model and saves nothing', async () => {
        // MUTATION E9: drop `|| spanishFractionHead(...) != null` from the caller -> label_serving_default 50 g.
        // MUTATION R7: ask getOrCreateAmbiguousServing() for a Spanish head too -> the model's 1200 g, amb called.
        const r = await offRun('medio pollo', 'Pollo', '100.0g', 100, 'off_2272940004648');
        expect(r?.servingTier).toBe('fraction_whole_item');
        expect(r?.grams).toBeCloseTo(300, 0);
        expect(amb).not.toHaveBeenCalled();
    });
    it('`media pizza` on a `212.0g` label bills 300 g; `tres cuartos de una pizza` 450 g', async () => {
        const r = await offRun('media pizza', 'Pizza', '212.0g', 212, 'off_5099839669101');
        expect(r?.servingTier).toBe('fraction_whole_item');
        expect(r?.grams).toBeCloseTo(300, 0);
        const t = await offRun('tres cuartos de una pizza', 'Pizza', '212.0g', 212, 'off_5099839669101');
        expect(t?.grams).toBeCloseTo(450, 0);
        expect(amb).not.toHaveBeenCalled();
    });
    it('`media baguette` on a `74.0g` label bills half the seeded baguette', async () => {
        const r = await offRun('media baguette', 'Baguette', '74.0g', 74, 'off_6594780288443');
        expect(r?.servingTier).toBe('fraction_whole_item');
        expect(r?.grams).toBeCloseTo(125, 0);
    });
    it('a gram package below the seed is the item: `media pizza` on a 350 g package bills 175 g', async () => {
        // offRun()'s own record, with a 350 g gram package on it (the once-implementation wraps offRun()'s default).
        const h = hydrateOffCandidate as jest.Mock;
        h.mockImplementationOnce(async (...a: unknown[]) => ({
            ...(await h.getMockImplementation()!(...a)), packageQuantity: 350, packageQuantityUnit: 'g',
        }));
        const r = await offRun('media pizza', 'Pizza', null, null, 'off_1000000000017');
        expect(r?.servingTier).toBe('fraction_whole_item');
        expect(r?.grams).toBeCloseTo(175, 0);
    });
    it('the margin still holds: a bare-mass label of 420 g keeps today (a frozen pizza labelled by its own weight)', async () => {
        // MUTATION E10: skip wholeAccepted() for a Spanish line -> fraction_whole_item 300 g.
        const r = await offRun('media pizza', 'Pizza', '420.0g', 420, 'off_1000000000024');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(210, 0);
    });
    it('the record must be the item: `medio pollo en mole` on `Pollo`, `medio pollo` on `Arroz con pollo`', async () => {
        // MUTATION E11: skip recordIsTheItem() for a Spanish line -> fraction_whole_item. R8: skip spanishHeadRecordIsTheItem().
        // s483 FRACTION-ES-STYLE moved this pin off `medio pollo rostizado`, which now bills the bird (below).
        const r = await offRun('medio pollo en mole', 'Pollo', '100.0g', 100, 'off_2272940004648');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(50, 0);
        const a = await offRun('medio pollo', 'Arroz con pollo', null, null, 'off_0774756209450');
        expect(a?.servingTier).toBe('flat_100g_default');
        expect(a?.grams).toBeCloseTo(50, 0);
        expect(amb).not.toHaveBeenCalled();
    });
    it('a cut and a numeral keep today: `media pechuga de pollo`, `1/2 pollo`', async () => {
        const c = await offRun('media pechuga de pollo', 'Pollo', '100.0g', 100, 'off_2272940004648');
        expect(c?.servingTier).toBe('label_serving_default');
        const n = await offRun('1/2 pollo', 'Pollo', '100.0g', 100, 'off_2272940004648');
        expect(n?.servingTier).toBe('label_serving_default');
        expect(n?.grams).toBeCloseTo(50, 0);
        expect(amb).not.toHaveBeenCalled();
    });
    it('English is untouched: `half a pizza` on the same record still asks the `whole` rung', async () => {
        amb.mockResolvedValue({ status: 'success', grams: 800 });
        const en = await offRun('half a pizza', 'Pizza', '212.0g', 212, 'off_5099839669101');
        expect(en?.servingTier).toBe('fraction_whole_item');
        expect(en?.grams).toBeCloseTo(400, 0);
        expect(amb).toHaveBeenCalledWith('off_5099839669101', 'Pizza', 'whole', expect.anything());
    });
    it('kill switch SERVING_FRACTION_WHOLE=0 restores today for a Spanish line too', async () => {
        process.env.SERVING_FRACTION_WHOLE = '0';
        const r = await offRun('medio pollo', 'Pollo', '100.0g', 100, 'off_2272940004648');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(amb).not.toHaveBeenCalled();
    });
    it('only buildOffResult() asks it: the FatSecret caller never names it (source wiring pin)', () => {
        // MUTATION E12: wire it into buildFatSecretResult() -> red.
        const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
        expect(src('serving/hydration-lane.ts')).toContain('|| spanishFractionHead(parsed, rawLine) != null)) {');
        expect(src('build-fatsecret-result.ts')).not.toContain('spanishFractionHead');
    });
});

// s483 FRACTION-ES-STYLE: `medio pollo rostizado` 50 g on off_5000129373936 (`Rotisserie Chicken`, no label), `medio pollo
// a la leña` 100 g on off_2200308004160 (`Pollo`, `200.0g`), `medio pollo al horno` 20 g on off_5022977009225 (`Roast
// chicken`, `40.0g`): MEASURED warm, deploy 80. A whole-bird style after `pollo` reads predicate 4 on the head.
describe('spanishHeadStyleTail — a whole-bird style after the head (s483 FRACTION-ES-STYLE)', () => {
    it.each([
        'medio pollo rostizado', 'medio pollo rostisado', 'Medio Pollo Rostizado', 'MEDIO POLLO ASADO', 'medio pollo asado',
        'medio pollo a la leña', 'medio pollo al carbón', 'medio pollo a la brasa', 'medio pollo al horno', 'medio pollo horneado',
        'medio pollo frito', 'medio pollo entero', 'medio pollo adobado', 'medio pollo ahumado', 'medio pollo a la parrilla',
        'un tercio de un pollo rostizado', 'tres cuartos de un pollo asado', 'medio pollo rostizado.',
    ])('a style: %s', (line) => {
        // MUTATION S1: the function returns false -> every row here red.
        expect(spanishHeadStyleTail('pollo', parseIngredientLine(line))).toBe(true);
    });
    it.each([
        'medio pollo', 'medio pollo rostizado de costco', 'medio pollo rostizado del walmart', 'medio pollo asado entero',
        'medio pollo frito y asado', 'medio pollo en mole', 'medio pollo en salsa verde', 'medio pollo asado al limon',
        'medio pollo a la naranja', 'medio pollo al pastor', 'medio pollo deshebrado', 'medio pollo cocido',
        'medio pollo rostizado sin piel', 'medio pollo frito empanizado', 'medio pollo rostizado congelado',
        'media pechuga de pollo asado', 'medio pollito rostizado', 'medio pollo a la', 'medio pollo horno',
    ])('no style, or more than one word group after it: %s', (line) => {
        // MUTATION S2: any tail that STARTS with a style -> `de costco`, `asado entero`, `al limon` red. S3: no tail at all
        // qualifies -> `medio pollo` red. S4: read the head anywhere -> `media pechuga de pollo asado` red.
        // MUTATION S15: add `cocido` to the styles -> red.
        expect(spanishHeadStyleTail('pollo', parseIngredientLine(line))).toBe(false);
    });
    it('pollo only: a pizza or a baguette style is not read, and a null parse is not', () => {
        // MUTATION S5: give `pizza` a style -> red.
        expect(spanishHeadStyleTail('pizza', parseIngredientLine('media pizza asado'))).toBe(false);
        expect(spanishHeadStyleTail('baguette', parseIngredientLine('media baguette horneado'))).toBe(false);
        expect(spanishHeadStyleTail('pollo', null)).toBe(false);
    });
});

// Panels below carry protein, fat and carbs only (per 100 g). BIRD: a roast bird with its skin (off_5000129373936).
const BIRD = { protein: 19, fat: 9.1, carbs: 0.8 };
describe('spanishStyleRecordIsTheBird — the record is the whole bird, never a dish, a product, a cut or a slice (s483 FRACTION-ES-STYLE)', () => {
    it.each([
        ['Pollo', null], ['Pollo asado', null], ['Pollo Asada', null], ['Pollo bio', null], ['Pollo frito día', 'Día'],
        ['Rotisserie Chicken', 'Coop'], ['Rotisserie chicken', null], ['Roasted Chicken', 'Sprouts Farmers Market'],
        ['Roast chicken', 'Organic pantry'], ['Baked chicken', null], ['fried chicken', null], ['Chicken', 'Chicken'],
        ['Whole Fryer Chicken', null], ['Organic Chicken', null], ['Big Cs Smoked Whole Chicken', 'Big Cs'],
        ['Kirkland Organic Chicken', 'Kirkland'], ['Trader Joe\'s Organic Free Range Chicken', 'Trader Joe\'s'],
    ])('the bird: %s (brand %s)', (record, brand) => {
        // MUTATION S6: the function returns false -> every row here red. S7: no trailing strip -> `Pollo frito día` red.
        // MUTATION S8: the leading strip runs through the head -> `Chicken` by `Chicken` red.
        expect(spanishStyleRecordIsTheBird('pollo', record, brand, BIRD, null)).toBe(true);
    });
    it.each([
        ['Pollo curry'], ['Pollo con Mole'], ['Pollo BBQ'], ['Pollo veracruz'], ['Pollo Empanada'], ['Pollo Jamoncitos'],
        ['Pollo frito día'], ['Caldo De Pollo'], ['Pechuga de pollo'], ['Orange Chicken'], ['Popcorn Chicken'],
        ['Butter Chicken'], ['Cup A Soup Chicken'], ['Mexican Style Rice, Chicken'], ['Chicken salad made with rotisserie chicken'],
        ['Chicken Breast'], ['Chicken Quarters'], ['Pulled Chicken'], ['Shredded Chicken'], ['Buffalo chicken'], [''], [null],
        ['80% Chicken'], ['Rotisserie Chicken 2 lb'], ['Caldo pollo asado'], ['Chicken Whole Roasted'],
    ])('a dish, a product or a cut: %s', (record) => {
        // MUTATION S18: drop the digit check -> `80% Chicken`, `Rotisserie Chicken 2 lb` red.
        // MUTATION S9: drop the Spanish word list (any word after `pollo`) -> `Pollo curry`, `Pollo con Mole` red.
        // MUTATION S10: drop the English word list (any `X Chicken`) -> `Orange Chicken`, `Popcorn Chicken` red.
        // MUTATION S16: add `curry` to the Spanish list; S17: add `orange` to the English list -> red.
        // MUTATION R7: read the Spanish head anywhere -> `Caldo pollo asado` red. R8: the twin anywhere -> `Chicken Whole Roasted` red.
        expect(spanishStyleRecordIsTheBird('pollo', record as string | null, null, BIRD, null)).toBe(false);
    });
    it.each([
        ['Chicken', 'Aldi Chicken Breast'], ['Chicken', 'Discover-in Smoky Bourbon Chicken Wings'], ['Chicken', 'Smart Chicken'],
        ['Orange Chicken', 'Hart Orange Chicken'], ['Ground Chicken', 'JRs Ground Chick'], ['Big soup roast chicken', 'Heinz big soup'],
        ['Like Chicken', 'Like Meat'], ['Dawg Food - Chicken', 'Dawg Food'], ['Tyson Chicken', 'Tyson'],
        ['Vegan fried chicken', 'The vegan butcher'],
    ])('the brand is read, never trusted to delete words: %s by %s', (record, brand) => {
        // MUTATION R4: a brand that names the bird is not read -> `Chicken` by `Aldi Chicken Breast` red.
        // MUTATION R5: the brand's words are removed anywhere -> `Ground Chicken` by `JRs Ground Chick`, `Big soup roast chicken` red.
        // MUTATION R6: a maker's name over the bare head is the bird -> `Like Chicken`, `Dawg Food - Chicken` red.
        expect(spanishStyleRecordIsTheBird('pollo', record, brand, BIRD, null)).toBe(false);
    });
    it.each([
        ['Rotisserie Chicken', 'Coop', { protein: 19.4, fat: 0.9, carbs: 3.5 }, null],
        ['Pollo', null, { protein: 19.6, fat: 0.6, carbs: 1.1 }, 200],
        ['Pollo', 'Yatekomo', { protein: 2.3, fat: 4.2, carbs: 13.1 }, null],
        ['Roast Chicken', null, { protein: 11.6, fat: 2.9, carbs: 9.6 }, 450],
        ['Chicken', 'Chicken', { protein: 24, fat: 10, carbs: 9.2 }, 100],
        ['Rotisserie Chicken', 'Wegmans', BIRD, 56.699],
        ['Roast chicken', 'Organic pantry', BIRD, 40],
        ['Rotisserie Chicken', null, null, null],
    ])('not a bird with its skin, or a slice of a package: %s by %s', (record, brand, per100, label) => {
        // MUTATION R1: no fat floor -> the deli panel (`Rotisserie Chicken`, fat 0.9) red. R2: no carbs ceiling -> the
        // sauced `Chicken` (carbs 9.2) red. R3: no 2 oz label line -> `Rotisserie Chicken` by `Wegmans` (56.699 g) red.
        expect(spanishStyleRecordIsTheBird('pollo', record, brand, per100 as Record<string, number> | null, label)).toBe(false);
    });
    it('pollo only', () => {
        expect(spanishStyleRecordIsTheBird('pizza', 'Pizza', null, BIRD, null)).toBe(false);
        expect(spanishStyleRecordIsTheBird('pastel', 'Pastel', null, BIRD, null)).toBe(false);
    });
});

/** The next hydrate returns offRun()'s own record with these panel fields (and brand) changed: no panel is restated here. */
function withPanel(fields: Record<string, number>, brandName?: string) {
    const hy = hydrateOffCandidate as jest.Mock;
    hy.mockImplementationOnce(async (...a: unknown[]) => {
        const v = await hy.getMockImplementation()!(...a);
        return { ...v, ...(brandName ? { brandName } : {}), nutrientsPer100g: { ...v.nutrientsPer100g, ...fields } };
    });
}

describe('buildOffResult — a styled `pollo` line bills half the SEEDED bird (s483 FRACTION-ES-STYLE)', () => {
    it('`medio pollo rostizado` on `Rotisserie Chicken` (no label, a bird panel: fat 8, carbs 0) bills 300 g, asks no model', async () => {
        // MUTATION S11: the caller never asks the style path -> flat_100g_default 50 g.
        const r = await offRun('medio pollo rostizado', 'Rotisserie Chicken', null, null, 'off_5000129373936');
        expect(r?.servingTier).toBe('fraction_whole_item');
        expect(r?.grams).toBeCloseTo(300, 0);
        expect(amb).not.toHaveBeenCalled();
    });
    it('`un tercio de un pollo rostizado` 200 g and `tres cuartos de un pollo asado` 450 g', async () => {
        const t = await offRun('un tercio de un pollo rostizado', 'Rotisserie Chicken', null, null, 'off_5000129373936');
        expect(t?.grams).toBeCloseTo(200, 0);
        const q = await offRun('tres cuartos de un pollo asado', 'Rotisserie Chicken', null, null, 'off_5000129373936');
        expect(q?.grams).toBeCloseTo(450, 0);
    });
    it('the brand ends the record: `medio pollo frito` on `Pollo frito día` by `Día` bills 300 g', async () => {
        withPanel({ fat: 7.2, carbs: 0.5 }, 'Día');
        const r = await offRun('medio pollo frito', 'Pollo frito día', '100.0g', 100, 'off_2500328002703');
        expect(r?.servingTier).toBe('fraction_whole_item');
        expect(r?.grams).toBeCloseTo(300, 0);
    });
    it('a slice of a package, a skinless pack or a slice-labelled roast keeps today', async () => {
        // MUTATION R9: the caller passes no label -> the 56.699 g `Rotisserie Chicken` bills 300 g.
        const d = await offRun('medio pollo rostizado', 'Rotisserie Chicken', '1 portion (56.699 g)', 56.699, 'off_0227421203043');
        expect(d?.servingTier).not.toBe('fraction_whole_item');
        expect(d?.grams).toBeCloseTo(28.3, 1);
        // MUTATION R10: the caller passes a fixed bird panel -> `Pollo` (`200.0g`, fat 0.6) bills 300 g.
        withPanel({ fat: 0.6, carbs: 1.1 });
        const p = await offRun('medio pollo a la leña', 'Pollo', '200.0g', 200, 'off_2200308004160');
        expect(p?.servingTier).toBe('label_serving_default');
        expect(p?.grams).toBeCloseTo(100, 0);
        withPanel({ fat: 2.5, carbs: 0.4 });
        const h = await offRun('medio pollo al horno', 'Roast chicken', '40.0g', 40, 'off_5022977009225');
        expect(h?.grams).toBeCloseTo(20, 0);
        expect(amb).not.toHaveBeenCalled();
    });
    it('a dish, a product, a store tail or a whole-item label keeps today', async () => {
        // MUTATION S12: the caller drops spanishStyleRecordIsTheBird() -> `Orange Chicken` 300 g.
        const o = await offRun('medio pollo frito', 'Orange Chicken', null, null, 'off_1000000000031');
        expect(o?.servingTier).toBe('flat_100g_default');
        expect(o?.grams).toBeCloseTo(50, 0);
        const c = await offRun('medio pollo asado', 'Pollo curry', '100.0g', 100, 'off_4460692698125');
        expect(c?.servingTier).toBe('label_serving_default');
        const s = await offRun('medio pollo rostizado de costco', 'Rotisserie Chicken', null, null, 'off_5000129373936');
        expect(s?.grams).toBeCloseTo(50, 0);
        // `1 TRAY (255 g)` names the item: predicate 2 keeps the tray's half (127.5 g).
        const t = await offRun('medio pollo horneado', 'Baked chicken', '1 TRAY (255 g)', 255, 'off_0021130104154');
        expect(t?.servingTier).not.toBe('fraction_whole_item');
        expect(t?.grams).toBeCloseTo(127.5, 1);
        expect(amb).not.toHaveBeenCalled();
    });
    it('a styled line asks only the bird test: a 388 g `Pollo a la Parrilla` meal (carbs 7.2) keeps half its label', async () => {
        // MUTATION R11: a styled line also takes predicate 4 (the record's last word is the style) -> 300 g.
        withPanel({ fat: 6.4, carbs: 7.2 });
        const r = await offRun('medio pollo a la parrilla', 'Pollo a la Parrilla', '1 serving (388 g)', 388, 'off_0828212007996');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(194, 0);
    });
    it('the margin and the cap still hold for a style: a `450.0g` bare-mass `Pollo asado` keeps its label', async () => {
        // MUTATION S13: the style path skips wholeAccepted() -> 300 g.
        const r = await offRun('medio pollo asado', 'Pollo asado', '450.0g', 450, 'off_1000000000048');
        expect(r?.servingTier).toBe('label_serving_default');
        expect(r?.grams).toBeCloseTo(225, 0);
    });
    it('English is untouched: `half a rotisserie chicken` still asks the `whole` rung', async () => {
        amb.mockResolvedValue({ status: 'success', grams: 720 });
        const en = await offRun('half a rotisserie chicken', 'Rotisserie Chicken', null, null, 'off_5000129373936');
        expect(en?.grams).toBeCloseTo(360, 0);
        expect(amb).toHaveBeenCalledWith('off_5000129373936', 'Rotisserie Chicken', 'whole', expect.anything());
    });
    it('only buildOffResult() asks the style path (source wiring pin)', () => {
        // MUTATION S14: import spanishHeadStyleTail into buildFatSecretResult() -> red.
        const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
        expect(src('serving/hydration-lane.ts')).toContain('(esHead != null && spanishHeadStyleTail(esHead, parsed)');
        expect(src('build-fatsecret-result.ts')).not.toContain('spanishHeadStyleTail');
    });
});
