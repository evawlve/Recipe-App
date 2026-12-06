/**
 * resolveRecordVolumeGrams() — a record whose BRAND is its only drink word
 * (s481 PINT-FS-DENSITY, 2026-12-06).
 *
 * FatSecret keeps the brand apart from the food name, so a branded drink can
 * reach the class test as a classless name and bill every volume unit at the
 * dry 0.5 g/ml. Live on deploy 71, `a pint of guinness` billed 236.6 g on
 * fs_865787 (a one-word name with no class token). The brand now joins the
 * test, only for DRINK_BRAND_RE's makers and only when the name alone is a
 * plain `solid`, so the one transition is `solid` -> `beverage` and no number
 * moves. Every name below is synthetic.
 */
import {
    resolveRecordVolumeGrams,
    recordVolumeToGrams,
    resolveVolumeGrams,
    VOLUME_UNIT_ML,
} from '../volume-density';

const NAME = 'House Pour';

describe('a drink maker\'s brand classes a classless name as a beverage', () => {
    const BRANDS = [
        'Guinness', 'GUINNESS', 'Gatorade', 'Gatorlyte', 'Powerade', 'BodyArmor', 'Body Armor',
        'BODYARMOUR', 'Celsius', 'Monster Energy', 'Monster Energy Company', 'Monster Beverage',
    ];
    it.each(BRANDS)('%s', (brand) => {
        // MUTATION: drop the brand test (return base) and each of these stays solid at 0.5 g/ml.
        const r = resolveRecordVolumeGrams(brand, NAME);
        expect(r.volumeClass).toBe('beverage');
        expect(r.perUnit.cup).toBe(240);
        expect(r.perUnit.ml).toBe(1);
        expect(r.perUnit.pint).toBeCloseTo(473.176, 6);
    });

    it('the name alone is the defect: solid at 0.5 g/ml, a pint 236.588 g', () => {
        const r = resolveVolumeGrams(NAME);
        expect(r.volumeClass).toBe('solid');
        expect(r.perUnit.pint).toBeCloseTo(236.588, 6);
    });
});

describe('every volume unit bills the liquid cell on a branded classless drink', () => {
    const UNITS: Array<[string, number, string, number]> = [
        ['a pint', 1, 'pint', 473.176],
        ['2 pints', 2, 'pint', 946.352],
        ['half a pint', 0.5, 'pint', 236.588],
        ['a quart', 1, 'quart', 946.353],
        ['a gallon', 1, 'gallon', 3785.41],
        ['a liter', 1, 'l', 1000],
        ['12 fl oz', 12, 'floz', 360],
        ['330 ml', 330, 'ml', 330],
        ['a cup', 1, 'cup', 240],
    ];
    it.each(UNITS)('%s', (_label, qty, unit, grams) => {
        const r = recordVolumeToGrams(qty, unit, 'Guinness', NAME);
        expect(r!.grams).toBeCloseTo(grams, 3);
        expect(r!.volumeClass).toBe('beverage');
        // the large units read the owner's millilitres: no second number
        if (unit !== 'cup' && unit !== 'floz') expect(r!.grams).toBeCloseTo(qty * VOLUME_UNIT_ML[unit], 3);
    });

    it('without the brand the same record still bills half (base unchanged)', () => {
        expect(recordVolumeToGrams(1, 'pint', null, NAME)!.grams).toBeCloseTo(236.588, 3);
        expect(recordVolumeToGrams(1, 'pint', '', NAME)!.grams).toBeCloseTo(236.588, 3);
        expect(recordVolumeToGrams(1, 'pint', undefined, NAME)!.grams).toBeCloseTo(236.588, 3);
    });

    it('returns null for no unit or a non-volume unit, like volumeToGrams()', () => {
        expect(recordVolumeToGrams(1, null, 'Guinness', NAME)).toBeNull();
        expect(recordVolumeToGrams(1, 'slice', 'Guinness', NAME)).toBeNull();
    });
});

describe('the maker\'s bars, powders, mixes and foods stay solid', () => {
    const KEPT: Array<[string, string]> = [
        ['Gatorade', 'Sample Whey Protein Bar'],
        ['Gatorade', 'Sample Thirst Quencher Powder'],
        ['Gatorade', 'Sample Instant Mix'],
        ['Gatorade', 'Sample Energy Chews'],
        ['Powerade', 'Sample Freezer Bars'],
        ['Celsius', 'Sample On-the-Go Packets'],
        ['Guinness', 'Sample Luxury Fudge'],
        ['Guinness', 'Sample Beef Burgers'],
        ['Guinness', 'Sample BBQ Rub'],
        ['Guinness', 'Sample Pretzel Pieces'],
        ['Guinness', 'Sample Chocolate Truffles'],
        ['Monster Energy', 'Sample Cookie Dough'],
        // only the explicit exclude keeps this one: `beverage` in the brand is a BEVERAGE_RE token, which carries no exclude list
        ['Monster Beverage', 'Sample Protein Bar'],
    ];
    it.each(KEPT)('%s | %s', (brand, name) => {
        // MUTATION: skip DRINK_NAME_EXCLUDE_RE on brand + name and these bill 1 g/ml.
        const r = resolveRecordVolumeGrams(brand, name);
        expect(r.volumeClass).toBe('solid');
        expect(r).toEqual(resolveVolumeGrams(name));
    });
});

describe('a brand that is not a drink maker changes nothing', () => {
    const OTHERS: Array<[string, string]> = [
        ['Harbor Ale House', 'Sample Pot Stickers'],
        ['Corner Coffee', 'Sample Bagel'],
        ['Sunrise Smoothie Cafe', 'Sample Turkey Sandwich'],
        ['Monster', 'Sample Cookie Dough'],
        ['Monster', 'Sample Flavor'],
        ['Porter Road', 'Sample Ground Beef'],
        ['Porter', 'Sample Flavor'],
        ['IPA', 'Sample Flavor'],
        ['Cerveza', 'Sample Flavor'],
        ['Malta', 'Sample Flavor'],
    ];
    it.each(OTHERS)('%s | %s', (brand, name) => {
        // MUTATION: test the brand with DRINK_NAME_RE (styles, `oj`) or BEVERAGE_RE (`ale`, `coffee`, `smoothie`) and these move.
        expect(resolveRecordVolumeGrams(brand, name)).toEqual(resolveVolumeGrams(name));
    });
});

describe('a name that already has a class keeps it', () => {
    it('a beverage name stays the same beverage', () => {
        expect(resolveRecordVolumeGrams('Guinness', 'Sample Extra Stout')).toEqual(resolveVolumeGrams('Sample Extra Stout'));
        expect(resolveVolumeGrams('Sample Extra Stout').volumeClass).toBe('beverage');
    });
    it('a liquid or paste name is never re-classed by the brand', () => {
        expect(resolveRecordVolumeGrams('Gatorade', 'Sample Fruit Juice').volumeClass).toBe('liquid');
        expect(resolveRecordVolumeGrams('Gatorade', 'Sample Peanut Butter')).toEqual(resolveVolumeGrams('Sample Peanut Butter'));
        expect(resolveVolumeGrams('Sample Peanut Butter').volumeClass).toBe('paste');
    });
    it('a light solid keeps its light density', () => {
        const r = resolveRecordVolumeGrams('Gatorade', 'Sample Popcorn');
        expect(r.lightClass).toBe('puffed');
        expect(r).toEqual(resolveVolumeGrams('Sample Popcorn'));
    });
    it('the query name stays a fallback for an EMPTY record name only', () => {
        expect(resolveRecordVolumeGrams(null, '', 'guinness').volumeClass).toBe('beverage');
        expect(resolveRecordVolumeGrams(null, NAME, 'guinness').volumeClass).toBe('solid');
    });
});
