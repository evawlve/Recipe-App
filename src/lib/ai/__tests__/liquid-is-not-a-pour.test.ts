/**
 * s483 LIQUID-HEAD: the liquids rule of getBareQueryDefault() (`milk|juice|broth|stock|water` -> a
 * 240 g cup) answers NOTHING when the liquid word is not the thing being poured (liquidIsNotAPour()).
 * Measured over MappingEventLog, 365 days to 2026-12-07: `canned tuna in water` billed 240 g on 751
 * events (`bare_category_default`). Every other rule of the lexicon is untouched (first-match-wins).
 */
import { getBareQueryDefault } from '../ambiguous-serving-estimator';
import { applyOffBareQueryGuard, type BareQueryGuardInput } from '../../servings/bare-query-guard';
import type { ParsedIngredient } from '../../parse/ingredient-line';

const grams = (name: string) => getBareQueryDefault(name)?.grams ?? null;

describe('liquidIsNotAPour: the liquids rule DECLINES', () => {
    it.each([
        'canned tuna in water',
        'tuna in water',
        'chunk light tuna in water',
        'tuna packed in water',
        'solid white albacore tuna in spring water',
        'sardines in water',
        'peaches in juice',
        'pineapple in its own juice',
        'mandarin oranges in light juice',
    ])('1. a packing medium: %s', (name) => {
        expect(grams(name)).toBeNull();
    });

    it.each([
        'evaporated milk',
        'fat free evaporated milk',
        'sweetened condensed milk',
        'nonfat dry milk',
        'powdered milk',
        'milk powder',
        'chicken bone broth powder',
        'orange juice concentrate',
        'frozen orange juice',
        'mio water enhancer',
    ])('2. a form that is not poured: %s', (name) => {
        expect(grams(name)).toBeNull();
    });

    it.each([
        'milk chocolate',
        'milk chocolate pretzels',
        'water chestnuts',
        'milk bread',
        'milk duds',
        'water crackers',
        'coconut milk yogurt',
    ])('3. the liquid word modifies a solid food: %s', (name) => {
        expect(grams(name)).toBeNull();
    });

    it.each([
        'lemon juice',
        'fresh lemon juice',
        'lime juice',
        'clam juice',
        'pickle juice',
    ])('4. a squeezed or cooking juice: %s', (name) => {
        expect(grams(name)).toBeNull();
    });

    it('bills a declined line as its twin without the liquid phrase', () => {
        expect(getBareQueryDefault('canned tuna in water')).toEqual(getBareQueryDefault('canned tuna'));
        expect(getBareQueryDefault('peaches in juice')).toEqual(getBareQueryDefault('peaches'));
    });

    it('does not fall through to a later rule (almond milk yogurt is not 28 g of almonds)', () => {
        expect(grams('almond milk yogurt')).toBeNull();
        expect(grams('almond milk chocolate')).toBeNull();
    });
});

describe('liquidIsNotAPour: the liquids rule KEEPS the 240 g cup', () => {
    it.each([
        'milk',
        '2% milk',
        'whole milk',
        'chocolate milk',
        'almond milk',
        'unsweetened almond milk',
        'lactose free milk',
        'oat milk latte',
        'boba milk tea',
        'milk tea',
        'coffee with milk',
        'cereal with milk',
        'oats in milk',
        'oatmeal in water',
        'tea in hot water',
        'lemon in water',
        'lemon juice in water',
        'orange juice',
        'orange juice from concentrate',
        'apple juice',
        'a juice box',
        'tonic water',
        'canada dry tonic water',
        'coconut water',
        'sparkling water',
        'water',
        'chicken broth',
        'vegetable stock',
        'milk shake',
    ])('%s', (name) => {
        expect(grams(name)).toBe(240);
    });

    it('rules above the liquids rule are untouched', () => {
        expect(grams('muscle milk')).toBe(414);
        expect(grams('peanut butter')).toBe(32);
        expect(grams('cheese')).toBe(28);
    });
});

function bare(name: string): ParsedIngredient {
    return { qty: 1, multiplier: 1, unit: null, name } as ParsedIngredient;
}
function floor(line: string, foodName: string): BareQueryGuardInput {
    return { grams: 100, servingTier: 'count_unresolved_floor', parsed: bare(line), rawLine: line, queryName: line, foodName };
}

describe('applyOffBareQueryGuard on the fabricated floor (the REPLACE path)', () => {
    it('canned tuna in water on a serving-less tuna record keeps the floor, not a 240 g cup', () => {
        expect(applyOffBareQueryGuard(floor('canned tuna in water', 'Canned tuna'))).toBeNull();
        expect(applyOffBareQueryGuard(floor('tuna in water', 'Tuna'))).toBeNull();
    });

    it('a powder read off the RECORD name declines too', () => {
        expect(applyOffBareQueryGuard(floor('caldo de pollo en polvo', 'Chicken Bone Broth Powder'))).toBeNull();
        expect(applyOffBareQueryGuard(floor('evaporated milk', 'Evaporated Milk'))).toBeNull();
    });

    it('a drink keeps its 240 g cup', () => {
        expect(applyOffBareQueryGuard(floor('unsweetened almond milk', 'Unsweetened Almond Milk'))?.grams).toBe(240);
        expect(applyOffBareQueryGuard(floor('leche deslactosada', 'Lactose free milk'))?.grams).toBe(240);
    });
});
