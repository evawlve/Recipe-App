import { readLeadingAmountHedge, AMOUNT_HEDGE_FRACTION } from '../amount-hedge';

// The 16 distinct all-time MEL lines the reader fires on (census, 2026-10-19).
const ORGANIC = [
    'a little bit of the cheesecake',
    'a bit of broccoli',
    'a little bit of zucchini',
    'a bit of cheddar',
    'a little bit of cheese',
    'a little bit of onion',
    'a bit of chopped bell peppers',
    'little bit of zucchini',
    'a little bit of spinach',
    'a bit of leftover curry',
    'a little bit of pepper jack',
    'a bit of bell peppers',
    'a bit of avocado oil',
    'a little bit of turkey',
    'little bit of cheese',
    'a little bit of rice',
];

describe('readLeadingAmountHedge', () => {
    it('is half', () => {
        expect(AMOUNT_HEDGE_FRACTION).toBe(0.5);
    });

    it.each(ORGANIC)('fires on organic line: %s', (line) => {
        expect(readLeadingAmountHedge(line)).toBe(0.5);
    });

    it.each([
        'a little bit of half and half',
        'a bit of an onion',
        'A LITTLE BIT OF CHEESE',
        'a bit of everything bagel',
        '  a bit  of   onion',
    ])('fires on %s', (line) => {
        expect(readLeadingAmountHedge(line)).toBe(0.5);
    });

    it.each([
        // digit, stacking, own quantity or unit
        'a bit of 2 eggs',
        'a bit of 2 cups of rice',
        'a bit of a cup of rice',
        'a bit of a dozen eggs',
        'a bit of half a bagel',
        'a bit of a little bit of rice',
        'a bit over 2 cups of popcorn',
        'with a bit of avocado oil',
        'scrambled with a bit of chopped bell peppers',
        // not a hedge at all
        'a dozen eggs',
        'half a bagel',
        'a cup of rice',
        'a slice of pizza',
        'two eggs',
        'one egg',
        'a bit',
        'a bit of',
        '',
        // C2: quantity words the parser leaves unread
        'a little bit of a lot of cheese',
        'a bit of lots of cheese',
        'a bit of a few almonds',
        'a bit of few almonds',
        'a bit of several grapes',
        'a bit of a couple grapes',
        'a bit of couple grapes',
        'a bit of a pair of eggs',
        'a bit of pair of eggs',
        'a bit of a third of a pie',
        'a bit of half of a pie',
        'a bit of more rice',
        'a bit of some rice',
        'a bit of each',
        'a bit of both',
        'a bit of all of it',
    ])('declines: %s', (line) => {
        expect(readLeadingAmountHedge(line)).toBeNull();
    });

    it.each([
        'bit o honey',
        'bits of bacon',
        'little caesars pizza',
        'little debbie oatmeal pie',
        'little gem lettuce',
        'a little bites muffin',
        'a little cheese',
    ])('stays quiet on name collision: %s', (line) => {
        expect(readLeadingAmountHedge(line)).toBeNull();
    });
});

// s483 VAGUE-ES: the Spanish hedge words (seat-es6 probes, 2026-12-08: each billed a full serving live).
const SPANISH = [
    'un poquito de arroz',
    'un poco de arroz',
    'tantito arroz',
    'un tantito de arroz',
    'un poquitito de arroz',
    'poquito de arroz',
    'tantita leche',
    'un poco de leche',
    'un poquito de pollo',
    'un poco de queso fresco',
    'una poquita de leche',
    'tantito de crema',
    'UN POQUITO DE ARROZ',
    '  un   poquito   de   arroz',
    'un poquito de caldo de pollo',
    'un poquito de arroz en la cena',
    'tantito de salsa verde',
    // with `de` the next word is the food, even when it could be a degree word
    'un poco de dulce de leche',
    'un poquito de dulce de leche',
    'un poquito de picante',
    // a food that starts like a quantity word: `masa` is not `mas`
    'un poquito de masa',
];

describe('readLeadingAmountHedge, Spanish (s483 VAGUE-ES)', () => {
    it.each(SPANISH)('fires on %s', (line) => {
        expect(readLeadingAmountHedge(line)).toBe(0.5);
    });

    it.each([
        // `poco` is a hedge only as `un poco de`: product names start with it
        'poco loco tortillas',
        'poco de gallo',
        'poco picante croutons',
        'un poco loco burrito',
        'un poco más de arroz',
        'pocos frijoles',
        'poquitos frijoles',
        'el poquito de arroz',
        // digit, stacking, own quantity or unit
        'un poco de 2 tazas de arroz',
        'un poquito de 1 tortilla',
        'un poquito de dos tortillas',
        'un poquito de una taza de arroz',
        'un poquito de media taza de arroz',
        'un poco de un poquito de arroz',
        'un poquito de a bit of rice',
        // Spanish quantity words the parser leaves unread
        'un poco de unas papas',
        'un poquito de unos frijoles',
        'un poquito de mucho arroz',
        'un poco de mas arroz',
        'un poquito más',
        'un poquito de todo',
        'un poquito de cada cosa',
        'un poquito de algo dulce',
        'un poquito de la mitad del pan',
        'un poquito de medio bolillo',
        'un poquito de bastante arroz',
        'un poco de poca sal',
        'un poquito de otro arroz',
        'un poquito de nada',
        'un poquito de bolsa de papas',
        // the remainder STATES an amount the parser leaves unread: the words win (refute-es6)
        'un poquito de arroz, una taza',
        'un poquito de arroz media taza',
        'un poco de leche, un vaso',
        'un poquito de pan, una pieza',
        'un poquito de pollo como cien gramos',
        'un poco de una tortilla',
        // no `de`, then a degree word: the hedge is on the adjective (refute-es6)
        'un poquito picante la salsa',
        'poquito a poquito',
        'tantito y ya',
        'un poquito tarde comí arroz',
        // nothing after the hedge
        'un poquito',
        'un poco de',
        'tantito',
        // not this reader's words
        'un chorrito de leche',
        'una pizca de sal',
        'un pedacito de pan',
        'a poquito of rice',
    ])('declines: %s', (line) => {
        expect(readLeadingAmountHedge(line)).toBeNull();
    });
});

describe('readLeadingAmountHedge, the English branch is untouched by the Spanish one (s483 VAGUE-ES)', () => {
    it.each([
        // the Spanish declines never run after an English hedge: these read exactly as before the row
        ['a bit of un poquito de arroz', 0.5],
        // `media crema` is a product, not `media` (half): the Spanish unread words stay off the English branch
        ['a little bit of media crema', 0.5],
        // KNOWN COST, English, unchanged here: a trailing stated amount does not decline the English hedge (a queued row)
        ['a bit of rice, a cup', 0.5],
    ])('%s -> %s', (line, f) => {
        expect(readLeadingAmountHedge(line)).toBe(f);
    });
});
