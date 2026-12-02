import { scoreNlpCase } from '../assertions';

/**
 * s477 A1 (2026-12-01): n-s429-03 `dos tamales de pollo` is re-banded and promoted (Diego's "Defaults ok", 2026-12-01).
 * The old grams band [160, 280] cited no published weight. The new bands are TRUTH from a published serving
 * (REASONING, not measured): FatSecret generic Tamale with Chicken fs_4844 = 70 g per tamale, 180 kcal/100 g, so two
 * tamales = 140 g / 252 kcal, +/-35% -> grams [91, 189], total.calories [164, 340].
 * Both arms served Tamales De Pollo fs_32829601 114 g / 230 kcal (its own label: "2 tamales" = 114 g): warm 14/14
 * nightlies 2026-11-18 -> 12-01, cold 6/6 in deploy 63's two-arm gate. The defect the case was nominated for, ONE
 * tamale (57 g, s429), fails both bands.
 *
 * CI does not run the golden (it hits a live API), and the pins==flags claims run only in the nightly doc-check.
 * These tests are the CI receipt.
 */
const golden = require('../golden-set.json');
const warmPins = require('../known-issue-baseline.json');
const coldPins = require('../known-issue-baseline-cold.json');

const tamales = () => {
    const c = golden.nlp.find((x: { id: string }) => x.id === 'n-s429-03');
    if (!c) throw new Error('golden case n-s429-03 is missing');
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

describe('s477: n-s429-03 dos tamales de pollo gates on a published band', () => {
    it('gates (knownIssue false) and is pinned in neither baseline', () => {
        expect(tamales().knownIssue).toBe(false);
        expect(Object.keys(warmPins.cases)).not.toContain('n-s429-03');
        expect(Object.keys(coldPins.cases)).not.toContain('n-s429-03');
    });

    it('carries the published bands: grams [91, 189] and total.calories [164, 340]', () => {
        expect(tamales().grams).toEqual([91, 189]);
        expect(tamales().total).toEqual({ calories: [164, 340] });
    });

    it('passes what both arms serve (the label 2 tamales = 114 g) and the generic two tamales (140 g)', () => {
        expect(scoreNlpCase(tamales(), [served('Tamales De Pollo', 114, 230)])).toEqual([]);    // fs_32829601, warm + cold
        expect(scoreNlpCase(tamales(), [served('Tamale with Chicken', 140, 252)])).toEqual([]); // fs_4844 x 2
    });

    it('fails ONE tamale (the s429 defect) on both bands', () => {
        const one = scoreNlpCase(tamales(), [served('Tamales De Pollo', 57, 115)]).join(' ');
        expect(one).toContain('grams=57 outside [91, 189]');
        expect(one).toContain('total.calories=115.0 outside [164, 340]');
    });

    it('fails 200 g, a portion the old unsourced band [160, 280] accepted, on both bands', () => {
        const big = scoreNlpCase(tamales(), [served('Tamales De Pollo', 200, 404)]).join(' ');
        expect(big).toContain('grams=200 outside [91, 189]');
        expect(big).toContain('total.calories=404.0 outside [164, 340]');
    });
});
