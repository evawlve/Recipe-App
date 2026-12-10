/**
 * Unit tests for the OFF bare-query serving guard (PR D pt3, Lever A1).
 * Golden anchors: n-serv-36 (olive oil), n-serv-42 (doritos), n-serv-43
 * (ghost pre workout), n-serv-45 (bacon), n-serv-46 (coca cola),
 * n-serv-48/49/50 (ketchup/honey/peanut butter regression guards),
 * n-serv-27/28 (red bull/clif untouchable tiers).
 */

import {
    applyOffBareQueryGuard, BareQueryGuardInput,
    isBareUnitlessQty1, usableBareLabelServing, isDoseAnchoredBareQuery, spanishCartonCupDefault,
} from '../bare-query-guard';
import type { ParsedIngredient } from '../../parse/ingredient-line';
import { parseIngredientLine } from '../../parse/ingredient-line';
import { isDoorNameTheBareLexiconMisreads, rewriteSpanishStapleNames } from '../../mapping/spanish-staple-names';

function bare(name: string, over: Partial<ParsedIngredient> = {}): ParsedIngredient {
    return { qty: 1, multiplier: 1, unit: null, name, ...over };
}

function input(over: Partial<BareQueryGuardInput> = {}): BareQueryGuardInput {
    return {
        grams: 250,
        servingTier: 'package_quantity_own',
        parsed: bare('olive oil'),
        rawLine: 'olive oil',
        queryName: 'olive oil',
        foodName: 'Extra Virgin Olive Oil',
        ...over,
    };
}

const CAP_TIERS = [
    'package_count_own',
    'package_count_sibling',
    'package_quantity_own',
    'package_quantity_sibling',
    'label_serving_default',
    'seed_count_default',
];
const REPLACE_TIERS = ['flat_100g_default', 'count_unresolved_floor'];
const UNTOUCHED_TIERS = [
    'weight_unit',
    'volume_unit',
    'label_unit_match',
    'label_serving_package_unit',
    'discrete_unit_backfill',
    'count_unit_cached',
    'count_unit_ai',
    'label_count_derived',
];

describe('applyOffBareQueryGuard — CAP tiers (ratio-gated inflation)', () => {
    it.each(CAP_TIERS)('caps a 250g olive oil package on tier %s', (tier) => {
        const r = applyOffBareQueryGuard(input({ servingTier: tier }));
        expect(r).toEqual({
            grams: 14,
            servingTier: 'bare_category_default',
            servingDescription: '1 serving (~14g)',
        });
    });

    it("caps the bell-pepper seed hijack on bare 'black pepper' (164g seed vs 2.5g spice, n-serv-38)", () => {
        const r = applyOffBareQueryGuard(input({
            grams: 164,
            servingTier: 'seed_count_default',
            parsed: bare('black pepper'),
            rawLine: 'black pepper',
            queryName: 'black pepper',
            foodName: 'Black Pepper',
        }));
        expect(r).toEqual({
            grams: 2.5,
            servingTier: 'bare_category_default',
            servingDescription: '1 serving (~2.5g)',
        });
    });

    it("keeps a legit seed-count serving under the ratio gate ('almond' 1.2g seed vs 28g default)", () => {
        const r = applyOffBareQueryGuard(input({
            grams: 1.2,
            servingTier: 'seed_count_default',
            parsed: bare('almond'),
            rawLine: 'almond',
            queryName: 'almond',
            foodName: 'Almonds',
        }));
        expect(r).toBeNull();
    });

    it('leaves grams within 2x the default alone (ketchup 15g label, n-serv-48)', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 15,
            servingTier: 'label_serving_default',
            parsed: bare('ketchup'),
            rawLine: 'ketchup',
            queryName: 'ketchup',
            foodName: 'Tomato Ketchup',
        }));
        expect(r).toBeNull();
    });

    it('is inert on peanut butter: own 32g entry makes the cap threshold 64g (n-serv-50)', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 32,
            servingTier: 'label_serving_default',
            parsed: bare('peanut butter'),
            rawLine: 'peanut butter',
            queryName: 'peanut butter',
            foodName: 'Creamy Peanut Butter',
        }));
        expect(r).toBeNull();
    });

    it('caps a 130g doritos package to the salty-snack 28g (n-serv-42)', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 130,
            servingTier: 'package_count_own',
            parsed: bare('doritos'),
            rawLine: 'doritos',
            queryName: 'doritos',
            foodName: 'Doritos Nacho Cheese Tortilla Chips',
        }));
        expect(r!.grams).toBe(28);
        expect(r!.servingTier).toBe('bare_category_default');
    });

    it('never uses the foodName lexicon on CAP tiers (finding-3 amendment)', () => {
        // Query has no lexicon entry; the OFF foodName contains "Pretzels".
        // A foodName fallback would cap this genuine 200g label serving.
        const r = applyOffBareQueryGuard(input({
            grams: 200,
            servingTier: 'label_serving_default',
            parsed: bare('brandx puffs'),
            rawLine: 'brandx puffs',
            queryName: 'brandx puffs',
            foodName: 'BrandX Salted Pretzels',
        }));
        expect(r).toBeNull();
    });
});

describe('applyOffBareQueryGuard — REPLACE tiers (fabricated grams)', () => {
    it.each(REPLACE_TIERS)('replaces the 100g floor with the mayo 14g default on tier %s', (tier) => {
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: tier,
            parsed: bare('mayonnaise'),
            rawLine: 'mayonnaise',
            queryName: 'mayonnaise',
            foodName: 'Real Mayonnaise',
        }));
        expect(r).toEqual({
            grams: 14,
            servingTier: 'bare_category_default',
            servingDescription: '1 serving (~14g)',
        });
    });

    it('replaces in the inflation direction too (coca cola 100g -> 355g can, n-serv-46)', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: 'flat_100g_default',
            parsed: bare('coca cola'),
            rawLine: 'coca cola',
            queryName: 'coca cola',
            foodName: 'Coca-Cola Classic',
        }));
        expect(r!.grams).toBe(355);
    });

    it('falls back to the foodName lexicon on REPLACE tiers (finding-3 amendment)', () => {
        // Same no-entry query as the CAP counterexample — fabricated tier, so
        // the product name ("… Pretzels") may resolve the category.
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: 'flat_100g_default',
            parsed: bare('brandx puffs'),
            rawLine: 'brandx puffs',
            queryName: 'brandx puffs',
            foodName: 'BrandX Salted Pretzels',
        }));
        expect(r!.grams).toBe(28);
        expect(r!.servingTier).toBe('bare_category_default');
    });

    it('is a no-op when neither name has a lexicon entry (greek yogurt)', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: 'flat_100g_default',
            parsed: bare('greek yogurt'),
            rawLine: 'greek yogurt',
            queryName: 'greek yogurt',
            foodName: 'Chobani Greek Yogurt',
        }));
        expect(r).toBeNull();
    });

    it('honey replaces the flat floor since its 2026-07-21 condiment entry (n-serv-49 flap fix)', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: 'flat_100g_default',
            parsed: bare('honey'),
            rawLine: 'honey',
            queryName: 'honey',
            foodName: 'Raw Wildflower Honey',
        }));
        expect(r).toEqual({
            grams: 14,
            servingTier: 'bare_category_default',
            servingDescription: '1 serving (~14g)',
        });
    });
});

describe('applyOffBareQueryGuard — never-touched tiers', () => {
    it.each(UNTOUCHED_TIERS)('returns null on tier %s even with a lexicon hit and huge grams', (tier) => {
        const r = applyOffBareQueryGuard(input({ grams: 500, servingTier: tier }));
        expect(r).toBeNull();
    });

    it('never touches a label-unit tier without a query lexicon entry (red bull can, n-serv-27)', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 250,
            servingTier: 'label_serving_package_unit',
            parsed: bare('red bull'),
            rawLine: 'red bull',
            queryName: 'red bull',
            foodName: 'Red Bull Energy Drink',
        }));
        expect(r).toBeNull();
    });
});

describe('applyOffBareQueryGuard — eligibility gates', () => {
    it('rejects raw lines containing digits ("15 pretzels" keeps its count floor)', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: 'count_unresolved_floor',
            parsed: bare('pretzels', { qty: 1 }),
            rawLine: '15 pretzels',
            queryName: 'pretzels',
            foodName: 'Salted Pretzels',
        }));
        expect(r).toBeNull();
    });

    it('rejects when a unit is present', () => {
        const r = applyOffBareQueryGuard(input({
            parsed: bare('olive oil', { unit: 'cup' }),
        }));
        expect(r).toBeNull();
    });

    it('rejects qty !== 1', () => {
        const r = applyOffBareQueryGuard(input({
            parsed: bare('olive oil', { qty: 2 }),
            rawLine: 'two olive oils',
        }));
        expect(r).toBeNull();
    });

    it('rejects multiplier !== 1', () => {
        const r = applyOffBareQueryGuard(input({
            parsed: bare('olive oil', { multiplier: 2 }),
        }));
        expect(r).toBeNull();
    });

    it('rejects a null parse', () => {
        expect(applyOffBareQueryGuard(input({ parsed: null }))).toBeNull();
    });

    it('rejects an undefined serving tier', () => {
        expect(applyOffBareQueryGuard(input({ servingTier: undefined }))).toBeNull();
    });
});

describe('usableBareLabelServing — own-label usability band (Track 3)', () => {
    it('accepts a genuine in-band label serving (yoplait 170g)', () => {
        expect(usableBareLabelServing(170, null)).toBe(170);
    });

    it('rejects the flat-100g placeholder in all its spellings', () => {
        expect(usableBareLabelServing(100, null)).toBeNull();       // "100 g" / no description
        expect(usableBareLabelServing(100, 'g')).toBeNull();        // "100.0g"
        expect(usableBareLabelServing(100, 'portion')).toBeNull();  // "1 portion (100 g)"
    });

    it('accepts a genuine 100g serving carried by a household unit word ("1 cup (100 g)")', () => {
        expect(usableBareLabelServing(100, 'cup')).toBe(100);
    });

    it('rejects garbage sub-3g metadata (trout/hot-pocket "1.0g" rows)', () => {
        expect(usableBareLabelServing(1, 'g')).toBeNull();
        expect(usableBareLabelServing(1, null)).toBeNull();
    });

    it('rejects package-scale servings above 400g (turkey-leg 976g pack, miso 623g tub)', () => {
        expect(usableBareLabelServing(976, 'leg')).toBeNull();
        expect(usableBareLabelServing(623.7, 'container')).toBeNull();
    });

    it('accepts a single-serve RTD at 355g (pumpkin spice latte)', () => {
        expect(usableBareLabelServing(355, 'portion')).toBe(355);
    });

    /**
     * REFUTED DESIGN, pinned so it is not re-derived (investigated 2026-08-17).
     *
     * The proposal: make the ceiling UNIT-AWARE — a record whose label serving
     * names a single-serve container (bottle / can / container / pouch / carton)
     * is "declaring ONE serving regardless of grams", so let it past 400 g. It
     * was motivated by `core fairlife power`, which bills a 250 g same-brand
     * sibling median while its own record declares `1 bottle (414 ml)` — 414 g,
     * fourteen grams over this ceiling. The claimed principle was handoff item
     * #17's, "the record already declared it", carried over from the FDC lane.
     *
     * IT DOES NOT TRANSFER, and the counter-example is the row directly above:
     * the miso tub declares `container` at 623.7 g and is emphatically not one
     * serving. The container word names the PACKAGE SHAPE, not the serving
     * count, so it cannot be the discriminator [measured — the 623.7/'container'
     * pin predates this investigation and is a committed counter-example].
     *
     * The deeper reason the #17 analogy fails: `FdcServing` rows are curated
     * USDA reference portions, whereas OFF `servingGrams` is parsed by
     * `parseOffServingSize()` in `openfoodfacts/serving-resolver.ts` out of a
     * contributor-entered free-text `serving_size` / `serving_quantity`.
     * BARE_LABEL_MAX_GRAMS is a DATA-QUALITY filter on a crowd-sourced field,
     * not a portion-semantics rule — the same distrust `bareServingUsable()` in
     * `mapping/build-fatsecret-result.ts` documents for the FatSecret lane,
     * where the provider's own declared default for `Almonds` is the 1.2 g
     * "1 almond" row.
     *
     * Raising the ceiling outright is separately dead: `C6` in the mobile repo's
     * `reports/2026-08-12_cascade-serving-row-selection-design.md` measured it at
     * 10,404 `OffFood` records newly billable against two evidence rows, and
     * refused it as the `DNB-8` shape (a global size bound).
     */
    it('refuses a >400g label even when the unit word names a single-serve container', () => {
        // The refuted rule would have accepted all three of these.
        expect(usableBareLabelServing(414, 'bottle')).toBeNull();   // core fairlife power
        expect(usableBareLabelServing(425, 'can')).toBeNull();      // a standard multi-serve can
        expect(usableBareLabelServing(623.7, 'container')).toBeNull();
        // ...and the band is the ONLY thing refusing them: identical weights a
        // hair under the ceiling are accepted, so this is a magnitude rule, which
        // is precisely why a word-based exemption cannot express it.
        expect(usableBareLabelServing(399, 'bottle')).toBe(399);
        expect(usableBareLabelServing(399, 'can')).toBe(399);
    });

    it('rejects null/zero', () => {
        expect(usableBareLabelServing(null, null)).toBeNull();
        expect(usableBareLabelServing(0, null)).toBeNull();
    });
});

describe('applyOffBareQueryGuard — head-gated CAP on bare_label/bare_sibling tiers (Track 3)', () => {
    it("still caps a whole-bottle label when the category IS the query head ('olive oil' 250g → 14g)", () => {
        const r = applyOffBareQueryGuard(input({
            grams: 250,
            servingTier: 'bare_label_serving',
        }));
        expect(r).toEqual({
            grams: 14,
            servingTier: 'bare_category_default',
            servingDescription: '1 serving (~14g)',
        });
    });

    it("does NOT cap a genuine label on a contained-token hijack ('pepper jack' 28g vs spice 2.5g)", () => {
        const r = applyOffBareQueryGuard(input({
            grams: 28,
            servingTier: 'bare_label_serving',
            parsed: bare('pepper jack'),
            rawLine: 'pepper jack',
            queryName: 'pepper jack',
            foodName: 'Pepper Jack Cheese Slices',
        }));
        expect(r).toBeNull();
    });

    it("does NOT cap 'butter chicken' (condiment token, head 'chicken') — the 100g portion stands", () => {
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: 'bare_label_serving',
            parsed: bare('butter chicken'),
            rawLine: 'butter chicken',
            queryName: 'butter chicken',
            foodName: 'Butter Chicken',
        }));
        expect(r).toBeNull();
    });

    it("does NOT cap 'pumpkin spice latte' (spice token, head 'latte') — the 355ml RTD stands", () => {
        const r = applyOffBareQueryGuard(input({
            grams: 355,
            servingTier: 'bare_label_serving',
            parsed: bare('pumpkin spice latte'),
            rawLine: 'pumpkin spice latte',
            queryName: 'pumpkin spice latte',
            foodName: 'Pumpkin Spice Oat Latte',
        }));
        expect(r).toBeNull();
    });

    it('never touches the sibling-median tier (median of >=3 real labels beats a category default)', () => {
        // Even a head-anchored lexicon hit ("olive oil") leaves the sibling
        // median alone; and trailing-lexicon-noun dishes keep their median
        // ("hot pocket ham and cheese" 127g must not become a 28g cheese cap).
        expect(applyOffBareQueryGuard(input({
            grams: 250,
            servingTier: 'bare_sibling_serving',
        }))).toBeNull();

        expect(applyOffBareQueryGuard(input({
            grams: 127,
            servingTier: 'bare_sibling_serving',
            parsed: bare('hot pocket ham and cheese'),
            rawLine: 'hot pocket ham and cheese',
            queryName: 'hot pocket ham and cheese',
            foodName: 'Ham & Cheese Hot Pocket',
        }))).toBeNull();
    });

    it('peanut butter keeps its multi-word category on the head gate (head "butter" is lexicon-covered)', () => {
        // 300g package-scale "label" on a bare peanut butter query: head token
        // "butter" is itself lexicon-covered, so the CAP fires with the
        // full-query 32g default (300 > 64).
        const r = applyOffBareQueryGuard(input({
            grams: 300,
            servingTier: 'bare_label_serving',
            parsed: bare('peanut butter'),
            rawLine: 'peanut butter',
            queryName: 'peanut butter',
            foodName: 'Creamy Peanut Butter',
        }));
        expect(r!.grams).toBe(32);
    });
});

describe('applyOffBareQueryGuard — bounded discrete floor on REPLACE tiers (Track 3)', () => {
    it("bills one ~50g bar instead of the flat 100g ('quest protein bar birthday cake')", () => {
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: 'flat_100g_default',
            parsed: bare('quest protein bar birthday cake'),
            rawLine: 'quest protein bar birthday cake',
            queryName: 'quest protein bar birthday cake',
            foodName: 'Protein Bar Birthday Cake',
        }));
        expect(r).toEqual({
            grams: 50,
            servingTier: 'bare_discrete_floor',
            servingDescription: '1 bar (~50g)',
        });
    });

    it('lexicon categories still win over the floor (doritos stays 28g via salty snacks)', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: 'flat_100g_default',
            parsed: bare('doritos'),
            rawLine: 'doritos',
            queryName: 'doritos',
            foodName: 'Doritos Nacho Cheese Tortilla Chips',
        }));
        expect(r!.grams).toBe(28);
        expect(r!.servingTier).toBe('bare_category_default');
    });

    it('falls back to the foodName noun when the query names none', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: 'count_unresolved_floor',
            parsed: bare('barebells caramel'),
            rawLine: 'barebells caramel',
            queryName: 'barebells caramel',
            foodName: 'Barebells Caramel Protein Bar',
        }));
        expect(r!.servingTier).toBe('bare_discrete_floor');
        expect(r!.grams).toBe(50);
    });

    it('still a no-op when neither lexicon nor a discrete noun applies (greek yogurt)', () => {
        const r = applyOffBareQueryGuard(input({
            grams: 100,
            servingTier: 'flat_100g_default',
            parsed: bare('greek yogurt'),
            rawLine: 'greek yogurt',
            queryName: 'greek yogurt',
            foodName: 'Chobani Greek Yogurt',
        }));
        expect(r).toBeNull();
    });
});

describe('isDoseAnchoredBareQuery — scoop/spoon-dosed tier-order gate (eval regressions n-serv-37/43)', () => {
    it.each([
        ['sugar', 'single-token tsp category'],
        ['brown sugar', 'tail token anchors the tsp category'],
        ['ghost pre workout', 'two-token scoop phrase at the tail ("pre workout")'],
        ['pre workout', 'the scoop phrase itself'],
        ['peanut butter', 'tbsp phrase whose head is itself lexicon-covered'],
        ['olive oil', 'tbsp condiment anchored at the head'],
        ['ketchup', 'single-token tbsp condiment'],
        ['whey protein powder', 'scoop category with the phrase at the tail'],
    ])('anchored: "%s" (%s)', (q) => {
        expect(isDoseAnchoredBareQuery(q)).toBe(true);
    });

    it.each([
        ['pepper jack', 'spice token survives without the tail ("pepper" alone matches)'],
        ['butter chicken', 'condiment token is a leading modifier'],
        ['pumpkin spice latte', 'spice token is a middle modifier'],
        ['cinnamon raisin bagel', 'spice token is a leading modifier'],
        ['creatine gummies', 'scoop token is a leading modifier — gummies keep piece resolution'],
        ['yoplait original strawberry', 'no lexicon category at all'],
        ['snickers', 'no lexicon category at all'],
        ['combos cheddar pretzel', 'salty-snack category is oz-dosed, not tsp/tbsp/scoop'],
        ['muscle milk', 'can-dosed category'],
        ['milk', 'cup-dosed liquid category'],
    ])('NOT anchored: "%s" (%s)', (q) => {
        expect(isDoseAnchoredBareQuery(q)).toBe(false);
    });
});

describe('isBareUnitlessQty1', () => {
    it('accepts a digitless unitless qty-1 line', () => {
        expect(isBareUnitlessQty1(bare('protein bar'), 'protein bar')).toBe(true);
    });

    it.each([
        ['digit in raw line', bare('gatorade'), '1 gatorade'],
        ['explicit unit', bare('olive oil', { unit: 'cup' }), 'cup of olive oil'],
        ['qty !== 1', bare('almonds', { qty: 2 }), 'two almonds'],
        ['multiplier !== 1', bare('olive oil', { multiplier: 2 }), 'olive oil'],
    ])('rejects %s', (_label, parsed, rawLine) => {
        expect(isBareUnitlessQty1(parsed as ParsedIngredient, rawLine as string)).toBe(false);
    });

    it('rejects a null parse', () => {
        expect(isBareUnitlessQty1(null, 'olive oil')).toBe(false);
    });
});

describe('applyOffBareQueryGuard — kill-switch', () => {
    const original = process.env.OFF_BARE_SERVING_GUARD;

    afterEach(() => {
        if (original === undefined) delete process.env.OFF_BARE_SERVING_GUARD;
        else process.env.OFF_BARE_SERVING_GUARD = original;
    });

    it('OFF_BARE_SERVING_GUARD=0 disables the guard entirely', () => {
        process.env.OFF_BARE_SERVING_GUARD = '0';
        expect(applyOffBareQueryGuard(input())).toBeNull();
    });

    it('any other value keeps the guard active', () => {
        process.env.OFF_BARE_SERVING_GUARD = '1';
        expect(applyOffBareQueryGuard(input())).not.toBeNull();
    });
});

// s485 BARE-COUNT-DOOR: the parse -> staple door -> guard chain, as mapIngredientWithFallback() builds parsed.name
// (preflight rewrite) and hydration-lane / build-fatsecret-result pass it as queryName with the user's line as rawLine.
function doorInput(line: string, servingTier: string, grams: number): BareQueryGuardInput {
    const p = parseIngredientLine(line) as ParsedIngredient;
    const name = rewriteSpanishStapleNames(p.name);
    return { grams, servingTier, parsed: { ...p, name }, rawLine: line, queryName: name, foodName: '', servingDescription: '' };
}

describe('applyOffBareQueryGuard — s485 BARE-COUNT-DOOR: a door name the lexicon misreads keeps its record serving', () => {
    const SPANISH = [
        'una avena con leche', 'avena con leche', 'Una Avena con Leche', 'una avena con leche light', 'una avena con leche deslactosada',
        'un burrito de frijoles con queso', 'un burrito de frijol con queso', 'burrito de frijoles con queso',
        'un omelet de queso', 'una omelette de queso', 'un caldo de queso',
        'un caldito de queso', 'un burrito de frijolitos con queso', 'una avena con lechita',
    ];
    it.each(SPANISH)('%s declines on package_count_own (the cascade grams stand)', (line) => {
        expect(applyOffBareQueryGuard(doorInput(line, 'package_count_own', 226.8))).toBeNull();
    });
    it.each(SPANISH)('%s declines on flat_100g_default', (line) => {
        expect(applyOffBareQueryGuard(doorInput(line, 'flat_100g_default', 100))).toBeNull();
    });
    it('una avena con leche keeps a 240 g default serving (the fs alias label_serving_default)', () => {
        expect(applyOffBareQueryGuard(doorInput('una avena con leche', 'label_serving_default', 240))).toBeNull();
    });

    it.each([
        ['cooked oatmeal', 'label_serving_default', 240, 40],
        ['cooked oatmeal', 'package_count_own', 500, 40],
        ['a bean and cheese burrito', 'package_count_own', 226.8, 28],
        ['bean and cheese burrito', 'flat_100g_default', 100, 28],
        ['a cheese omelet', 'package_count_own', 500, 28],
        ['potato cheese soup', 'flat_100g_default', 100, 28],
    ] as Array<[string, string, number, number]>)('English %s on %s is unchanged: %s g -> %s g', (line, tier, grams, want) => {
        expect(applyOffBareQueryGuard(doorInput(line, tier, grams))?.grams).toBe(want);
    });

    it.each([
        ['sal', 2.5], ['una sal', 2.5], ['un jugo verde', 240], ['un licuado de platano', 240],
        ['licuado de chocolate', 240], ['un agua de sandia', 240],
    ] as Array<[string, number]>)('control: door name %s the lexicon reads right keeps the guard (%s g)', (line, want) => {
        expect(applyOffBareQueryGuard(doorInput(line, 'package_count_own', 500))?.grams).toBe(want);
    });

    it.each(['dos burritos de frijoles con queso', 'dos tazas de avena con leche', 'una taza de avena con leche'])(
        'control: %s is not a bare qty-1 line (its count / unit path is untouched)', (line) => {
            const inp = doorInput(line, 'package_count_own', 453.6);
            expect(isBareUnitlessQty1(inp.parsed, line)).toBe(false);
            expect(applyOffBareQueryGuard(inp)).toBeNull();
        });

    it.each([
        ['cooked oatmeal', 'una avena con leche', true],
        ['bean and cheese burrito', 'un burrito de frijol con queso', true],
        ['potato cheese soup', 'un caldito de queso', true],
        ['cooked oatmeal', 'cooked oatmeal', false],
        ['bean and cheese burrito', 'a bean and cheese burrito', false],
        ['cooked oatmeal', 'una taza de avena con leche', false],
        ['salt', 'sal', false],
        ['', 'una avena con leche', false],
        ['cooked oatmeal', '', false],
    ] as Array<[string, string, boolean]>)('isDoorNameTheBareLexiconMisreads(%s, %s) -> %s', (name, line, want) => {
        expect(isDoorNameTheBareLexiconMisreads(name, line)).toBe(want);
    });
});

describe('applyOffBareQueryGuard — s490 CARTON-CUP: a bare Spanish juice, milk or water on a whole package bills the English twin\'s cup', () => {
    function carton(line: string, servingTier: string, grams: number, foodName: string): BareQueryGuardInput {
        return { ...doorInput(line, servingTier, grams), foodName, servingDescription: `1 package (${grams}g each)` };
    }
    it.each([
        ['jugo de manzana', 'Apple juice'], ['un jugo de manzana', 'Apple juice'], ['un juguito de manzana', 'Apple juice'],
        ['Jugo de Manzana', 'Apple juice'], ['jugo de naranja sin azúcar', 'Orange juice'], ['zumo de naranja', 'Orange juice'],
        ['leche entera', 'Whole milk'], ['una lechita', 'Leche'], ['leche deslactosada', 'Leche deslactosada'],
        ['agua de jamaica', 'Agua de Jamaica'], ['un agua mineral', 'Mineral water'],
    ] as Array<[string, string]>)('%s on a 1,000 g package (%s) -> one 240 g cup, bare_category_default', (line, food) => {
        for (const tier of ['package_count_own', 'package_count_sibling', 'package_quantity_own', 'package_quantity_sibling']) {
            expect(applyOffBareQueryGuard(carton(line, tier, 1000, food))).toEqual({
                grams: 240, servingTier: 'bare_category_default', servingDescription: '1 serving (~240g)',
            });
        }
    });
    it('jugo de manzana gets exactly what its English twin apple juice gets on the same record', () => {
        expect(applyOffBareQueryGuard(carton('jugo de manzana', 'package_count_own', 1000, 'Apple juice')))
            .toEqual(applyOffBareQueryGuard(carton('apple juice', 'package_count_own', 1000, 'Apple juice')));
    });
    it.each([
        ['litro de leche', 'Milk'], ['un litro de leche', 'Milk'], ['una caja de jugo', 'Apple juice'], ['una cajita de jugo', 'Apple juice'],
        ['un carton de leche', 'Milk'], ['un galon de leche', 'Milk'], ['una botella de agua', 'Water'], ['taza de leche', 'Milk'],
        ['un vasito de agua', 'Water'], ['pan de leche', 'Milk bread'], ['dulce de leche', 'Dulce de leche'], ['gelatina de agua', 'Water'],
        ['tantita leche', 'Milk'], ['un poquito de leche', 'Milk'], ['leche para el cafe', 'Milk'], ['leche condensada', 'Sweetened condensed milk'],
        ['leche en polvo', 'Leche en polvo'], ['jugo de limon', 'Lime juice'], ['jugo concentrado de naranja', 'Orange juice'],
        ['jugo de manzana', 'Galletas'], ['cafe de olla', 'Cafe de olla'], ['horchata', 'Horchata'],
        ['jugo de manzana en caja', 'Apple juice'], ['leche en carton', 'Milk'], ['agua de garrafon', 'Water'], ['un jugo de lata', 'Apple juice'],
        ['leche de litro', 'Milk'], ['jugo de manzana de botella', 'Apple juice'],
    ] as Array<[string, string]>)('control: %s on %s keeps its package bill', (line, food) => {
        expect(applyOffBareQueryGuard(carton(line, 'package_count_own', 1000, food))).toBeNull();
    });
    it.each(['label_serving_default', 'bare_label_serving', 'seed_count_default'])(
        'control: jugo de manzana on %s (not a package tier) keeps its bill', (tier) => {
            expect(applyOffBareQueryGuard(carton('jugo de manzana', tier, 1000, 'Apple juice'))).toBeNull();
        });
    it('control: a package at or under two cups (480 g) keeps its bill', () => {
        expect(applyOffBareQueryGuard(carton('jugo de manzana', 'package_count_own', 480, 'Apple juice'))).toBeNull();
        expect(applyOffBareQueryGuard(carton('jugo de manzana', 'package_count_own', 481, 'Apple juice'))?.grams).toBe(240);
    });
    it.each(['2 jugos de manzana', 'dos jugos de manzana', 'un vaso de jugo de manzana', '240 ml de jugo de manzana', '1 jugo de manzana'])(
        'control: %s is not a bare qty-1 line', (line) => {
            expect(applyOffBareQueryGuard(carton(line, 'package_count_own', 2000, 'Apple juice'))).toBeNull();
        });
    it.each([
        ['package_count_own', 'jugo de manzana', 'jugo de manzana', 'Apple juice', 240],
        ['package_count_own', 'jugo de manzana', 'un jugo de manzana', 'Apple juice', 240],
        ['package_count_own', 'leche', 'leche', 'Milk', 240],
        ['package_count_own', 'agua', 'agua', 'Water', 240],
        ['label_serving_default', 'jugo de manzana', 'jugo de manzana', 'Apple juice', null],
        ['package_count_own', 'pan de leche', 'pan de leche', 'Milk', null],
        ['package_count_own', 'jugo de manzana', 'jugo de manzana', 'Galletas', null],
        ['package_count_own', 'jugo', 'jugo de limon', 'Lime juice', null],
    ] as Array<[string, string, string, string, number | null]>)('spanishCartonCupDefault(%s, %s, %s, %s) -> %s', (tier, name, line, food, want) => {
        expect(spanishCartonCupDefault(tier, name, line, food)?.grams ?? null).toBe(want);
    });
});
