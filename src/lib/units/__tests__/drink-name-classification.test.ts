import { resolveVolumeGrams, volumeToGrams } from '../volume-density';

/**
 * s481 DENSITY-DRINKS — the ninth slice: drinks named without a drink word.
 *
 * A record named only for its beer style, tea, sports-drink brand or `OJ` had
 * no token in any vocabulary, so it was a `solid` at the dry 0.5 g/ml: `a pint
 * of porter` billed 236.6 g on FatSecret `Porter`, `1 c. oj` 120 g on OFF `oj`,
 * `a cup of earl grey` 120 g on OFF `Earl Grey`, `2 pints of guinness` 473 g on
 * OFF `Guinness 0`. The names in "the defect" are record names read from
 * MappingEventLog, OffFood and FatSecretFood on 2026-12-05.
 *
 * Split like beverage-classification.test.ts: "the defect" is red on the base
 * tree; "the collisions" and "the control" are green on both trees.
 */

describe('s481 DENSITY-DRINKS — drinks named without a drink word (the defect)', () => {
    it.each([
        // Beer styles and brands.
        'Porter', 'Hazelnut Porter', 'Hefeweizen', "BJ's Harvest Hefeweizen (16 oz)", 'German Weissbier',
        'Guinness 0', 'Guinness Draught 0.0', 'Malta Guinness', 'IPA', 'Hazy IPA', 'Non-alcoholic IPA',
        'Cerveza', 'Mexican Cerveza', 'Michelada con Cerveza',
        // Juice and tea named without the word.
        'oj', 'OJ', 'Smooth OJ from Concentrate', 'Earl Grey', 'Thé Earl Grey',
        // Sports and energy drinks.
        'Gatorade', 'Gatorade Zero', 'Gatorade Frost Glacier Freeze', 'Gatorlyte', 'Powerade', 'POWERade',
        'Bodyarmor', 'Body Armor Orange Mango 12 Fl Oz', 'Celsius', 'Sparkling Orange Celsius',
        'Monster energy', 'Monster Energy Zero Ultra',
        // Chain menu names whose chain word is also an exclusion word.
        "Chili's, Lagunitas IPA, 12 Fl Oz", "Church's Chicken, Mt Blast Powerade, Large",
    ])('%s is a beverage, not a 0.5 g/ml solid', (name) => {
        expect(resolveVolumeGrams(name).volumeClass).toBe('beverage');
    });

    it('the live half-bills now bill at 1 g/ml', () => {
        expect(volumeToGrams(1, 'pint', 'Porter')!.grams).toBeCloseTo(473.176, 3);
        expect(volumeToGrams(1, 'pint', 'Hefeweizen')!.grams).toBeCloseTo(473.176, 3);
        expect(volumeToGrams(2, 'pints', 'Guinness 0')!.grams).toBeCloseTo(946.352, 3);
        expect(volumeToGrams(1, 'cup', 'oj')!.grams).toBe(240);
        expect(volumeToGrams(1, 'cup', 'Earl Grey')!.grams).toBe(240);
        expect(volumeToGrams(1, 'cup', 'Gatorade')!.grams).toBe(240);
        // The number this replaces, spelled out so a re-tune has to argue with it:
        expect(240 * 0.5).toBe(120);
    });

    it('one number: the slice bills the liquid cell, not a new density', () => {
        const liq = resolveVolumeGrams('Whole Milk');
        for (const name of ['Porter', 'oj', 'Earl Grey', 'Gatorade']) {
            expect(resolveVolumeGrams(name).perUnit).toEqual(liq.perUnit);
        }
    });
});

describe('s481 DENSITY-DRINKS — the collisions the tokens must NOT sweep in', () => {
    it.each([
        // `weizen` alone is German for wheat.
        'Weizen', 'Weizen Vollkornmehl', 'Weizen-Tortilla',
        // `monster` alone names snacks; only `monster energy` is in.
        'Monster Munch', 'Monster Protein Bites',
        // Powders, mixes, bars and chews of a drink brand.
        'Gatorade Protein Bar', 'Gatorade Thirst Quencher Powder', 'Gatorade Energy Chews',
        'Gatorlyte Hydration Packet', 'celsius on-the-go', 'Powerade Popsicles',
        // Dishes, sweets and snacks named with the drink.
        'Porter Cake', 'Porter Road Ground Beef', 'Irish Porter Cheddar Cheese', 'Porterhouse Steak',
        'Steak And Guinness Pie', 'Guinness Chocolate Truffles', 'Guinness Crinkle Cut Potato Chips',
        'Earl Grey Shortbread Rounds', 'Earl Grey Ice Cream', 'Fig And Earl Grey Preserves',
        'Citrus Cerveza Chickpeas', 'Cerveza Xx Dos Equis Bratwurst', 'Organic IPA Seasoning',
        'Tomato Tortilla (OJ\'s)', 'Lagunitas IPA Chili',
        // Dishes no census record holds yet (a live FatSecret or AI-minted name can): refuter adversary set.
        'Pollo a la Cerveza', 'Pescado a la Cerveza', 'Camarones a la Cerveza', 'Guinness Braised Short Ribs',
        'Guinness Onion Rings', 'IPA Wings', 'Porters Jerky', 'Porter House', 'Earl Grey Madeleines', 'Earl Grey Panna Cotta',
        'Weißbier-Senf', 'Flour, bake at 180 celsius',
        // `matcha` lands on a powder record; it stays out, with or without a token beside it.
        'Matcha', 'Sweet Earl Grey Matcha',
        // Tokens deliberately left out: flavour words, powders, and the convergence pin's witness.
        'Fruit Punch', 'Hibiscus', 'Decaf', 'Red Bull',
    ])('%s stays a solid', (name) => {
        expect(resolveVolumeGrams(name).volumeClass).toBe('solid');
    });
});

describe('s481 DENSITY-DRINKS — control: the slice is checked last', () => {
    it('a token on a name that is liquid or paste today keeps that class and its grams', () => {
        expect(resolveVolumeGrams('Ipa Sriracha BBQ Sauce').volumeClass).toBe('liquid');
        expect(resolveVolumeGrams('Earl Grey Honey').volumeClass).toBe('paste');
        expect(resolveVolumeGrams('Earl Grey Honey').perUnit['cup']).toBe(250);
        expect(resolveVolumeGrams('Earl Grey Tea').volumeClass).toBe('beverage');
    });

    it('a light-solid name is still claimed first', () => {
        expect(resolveVolumeGrams('Celsius Popcorn').lightClass).toBe('puffed');
    });
});
