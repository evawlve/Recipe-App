import { scoreNlpCase } from '../assertions';

/**
 * s476 A3 (2026-12-01): six Spanish lines Diego said yes to promoting. Five land here:
 *   - n-s429-01 `dos huevos`, n-s429-02 `dos tortillas de harina`, n-s429-05 `pollo y arroz` leave knownIssue
 *     (warm PASS 12/12 nightlies 2026-11-20 -> 12-01, cold PASS 6/6 in deploy 62's two-arm gate);
 *   - n-s476-01 `media manzana` and n-s476-02 `cafe con leche` are new gating cases.
 * HELD: n-s429-06 `una manzana y un platano` stays knownIssue (Diego's hold; the platano call moves its second item).
 * n-s429-03 `dos tamales de pollo` was held here and is promoted by s477 A1 with a corrected band: its receipt is
 * golden-tamales-band.test.ts.
 *
 * CI does not run the golden (it hits a live API), and the pins==flags claims run only in the nightly doc-check.
 * These tests are the CI receipt: the flags and both baselines agree for the promoted and held ids, and each case
 * as written PASSES its measured reading and FAILS the defect it was added for.
 */
const golden = require('../golden-set.json');
const warmPins = require('../known-issue-baseline.json');
const coldPins = require('../known-issue-baseline-cold.json');

const byId = (id: string) => {
    const c = golden.nlp.find((x: { id: string }) => x.id === id);
    if (!c) throw new Error(`golden case ${id} is missing`);
    return c;
};

/** A served item on the wire, with the billed total and its per-100 g density. */
function served(foodName: string, grams: number, kcal: number) {
    return {
        foodName,
        brandName: null,
        foodId: 'fs_1',
        source: 'fatsecret',
        matchConfidence: 0.9,
        grams,
        nutrition: { calories: kcal },
        nutritionPer100g: { kcal100: Math.round((kcal * 1000) / grams) / 10 },
    };
}

describe('s476: the promoted and the held Spanish pins agree with both known-issue baselines', () => {
    it.each(['n-s429-01', 'n-s429-02', 'n-s429-05'])('%s gates (knownIssue false) and is pinned in neither baseline', id => {
        expect(byId(id).knownIssue).toBe(false);
        expect(Object.keys(warmPins.cases)).not.toContain(id);
        expect(Object.keys(coldPins.cases)).not.toContain(id);
    });

    it.each(['n-s429-06'])('%s stays a known issue, pinned in both baselines', id => {
        expect(byId(id).knownIssue).toBe(true);
        expect(Object.keys(warmPins.cases)).toContain(id);
        expect(Object.keys(coldPins.cases)).toContain(id);
    });

    it.each(['n-s476-01', 'n-s476-02'])('%s is a gating text case', id => {
        expect(byId(id).knownIssue).toBe(false);
        expect(typeof byId(id).text).toBe('string');
    });
});

describe('s476: each case passes its measured reading and fails the defect it was added for', () => {
    it('n-s429-01 dos huevos: two eggs pass on both records the arms serve; one egg fails', () => {
        const c = byId('n-s429-01');
        expect(scoreNlpCase(c, [served('Egg', 100, 148)])).toEqual([]);   // cold, fs_3092
        expect(scoreNlpCase(c, [served('Egg', 100, 140)])).toEqual([]);   // warm, off_4099100296150
        expect(scoreNlpCase(c, [served('Egg', 50, 70)]).join(' ')).toContain('grams=50 outside [90, 130]');
    });

    it('n-s429-02 dos tortillas de harina: 90 g passes; one 47 g tortilla fails', () => {
        const c = byId('n-s429-02');
        expect(scoreNlpCase(c, [served('Tortillas De Harina', 90, 225)])).toEqual([]);
        expect(scoreNlpCase(c, [served('Tortilla', 47, 140)]).join(' ')).toContain('grams=47 outside [70, 130]');
    });

    it('n-s429-05 pollo y arroz: chicken and rice pass; the rice vanishing fails', () => {
        const c = byId('n-s429-05');
        expect(scoreNlpCase(c, [served('Chicken', 113.4, 130), served('Rice', 150, 213)])).toEqual([]);
        expect(scoreNlpCase(c, [served('Pollo', 100, 98)])).toEqual(['expected >=2 items, got 1']);
    });

    it('n-s476-01 media manzana: half an apple passes on either apple record; a whole apple fails', () => {
        const c = byId('n-s476-01');
        expect(scoreNlpCase(c, [served('Apples', 69, 36)])).toEqual([]);                 // measured cold, fs_35718
        expect(scoreNlpCase(c, [served('Apples, raw, with skin', 91, 47)])).toEqual([]); // half of FoodMapping `apple`
        const whole = scoreNlpCase(c, [served('Apples', 138, 72)]).join(' ');
        expect(whole).toContain('grams=138 outside [59, 123]');
        expect(whole).toContain('total.calories=72.0 outside [31, 64]');
    });

    it('n-s476-02 cafe con leche: the drink passes; the powder, the 50 g record and a split each fail', () => {
        const c = byId('n-s476-02');
        expect(scoreNlpCase(c, [served('Cafe Con Leche (with Sugar)', 190, 103)])).toEqual([]);
        expect(scoreNlpCase(c, [served('cafe con leche', 100, 471)]).join(' ')).toContain('kcal100=471.0 outside [25, 65]');
        expect(scoreNlpCase(c, [served('Café Con Leche (PR)', 50, 100)]).join(' ')).toContain('grams=50 outside [156, 324]');
        expect(scoreNlpCase(c, [served('Coffee', 240, 2), served('Milk', 120, 73)])).toContain('expected <=1 items, got 2');
    });
});
