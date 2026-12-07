/**
 * The golden eval writes FatSecret records as ids only (fatsecret-eval-output.ts).
 * Fixtures are INVENTED (fs_1000900001 "Zesty Test Bar" by "Zest Co"): a real FatSecret
 * name in a test file would itself be stored content.
 */
import {
    fatSecretLabels,
    fsNotComparedNotice,
    fsValueComparable,
    IDS_ONLY_VALUE,
    isFatSecretId,
    redactFatSecretDetail,
    redactFatSecretObserved,
} from '../fatsecret-eval-output';
import { describeDrift, scoreNlpCase, scoreSearchCase } from '../assertions';

const FS_ITEM = {
    foodId: 'fs_1000900001', foodName: 'Zesty Test Bar', brandName: 'Zest Co', source: 'fatsecret',
    grams: 40, matchConfidence: 0.91,
    nutrition: { calories: 180, protein: 8 }, nutritionPer100g: { kcal100: 450, protein100: 20 },
};
const OFF_ITEM = {
    foodId: 'off_1', foodName: 'Oat Thing', brandName: 'Oaty', source: 'openfoodfacts',
    grams: 30, matchConfidence: 0.8, nutrition: { calories: 110 }, nutritionPer100g: { kcal100: 370 },
};
const FS_HIT = { id: 'fs_1000900001', name: 'Zesty Test Bar', brand: 'Zest Co', kcal100: 450 };
const OFF_HIT = { id: 'off_1', name: 'Oat Thing', brand: 'Oaty', kcal100: 370 };

const leaks = (s: string) => /Zesty Test Bar|Zest Co|450|180|\b40\b/.test(s);

describe('isFatSecretId', () => {
    it('is true for an fs_ id only', () => {
        expect(isFatSecretId('fs_1000900001')).toBe(true);
        expect(isFatSecretId('off_1')).toBe(false);
        expect(isFatSecretId(null)).toBe(false);
        expect(isFatSecretId(42)).toBe(false);
    });
});

describe('fatSecretLabels', () => {
    it('collects names and brands of fs_ parse items and search hits, longest first, nothing else', () => {
        expect(fatSecretLabels([OFF_ITEM, FS_ITEM])).toEqual([['Zesty Test Bar', 'fs_1000900001'], ['Zest Co', 'fs_1000900001']]);
        expect(fatSecretLabels([OFF_HIT, FS_HIT])).toEqual([['Zesty Test Bar', 'fs_1000900001'], ['Zest Co', 'fs_1000900001']]);
        expect(fatSecretLabels([OFF_ITEM, OFF_HIT])).toEqual([]);
        expect(fatSecretLabels({ not: 'a list' })).toEqual([]);
    });
});

describe('redactFatSecretDetail', () => {
    const labels = fatSecretLabels([FS_ITEM]);

    it('writes the passing nlp line with the id and no FatSecret number, keeping confidence and tier', () => {
        const out = redactFatSecretDetail('mapped: "Zesty Test Bar" grams=40 conf=0.91 tier=fs_default_serving', labels);
        expect(out).toBe(`mapped: "fs_1000900001" grams=${IDS_ONLY_VALUE} conf=0.91 tier=fs_default_serving`);
    });

    it('returns a line about a response with no fs_ record byte-for-byte', () => {
        const line = 'mapped: "Oat Thing" grams=30 conf=0.80';
        expect(redactFatSecretDetail(line, fatSecretLabels([OFF_ITEM]))).toBe(line);
    });

    it('replaces only the fs_ name in a mixed search list', () => {
        const out = redactFatSecretDetail('top3: ["Oat Thing", "Zesty Test Bar"]', fatSecretLabels([OFF_HIT, FS_HIT]));
        expect(out).toBe('top3: ["Oat Thing", "fs_1000900001"]');
    });

    it('covers every scoreNlpCase failure format', () => {
        const failures = scoreNlpCase({
            id: 'n-x', category: 'x', item: { name: 'zesty bar', unit: 'bar', qty: 1 },
            expectName: [['granola']], forbidName: [['zesty']], expectAbstain: true, maxConfidence: 0.5,
            macros: { kcal100: [100, 200] }, grams: [60, 80], total: { calories: [300, 400] },
        } as any, [FS_ITEM]);
        expect(failures.length).toBeGreaterThanOrEqual(7);
        const out = redactFatSecretDetail(failures.join('; '), labels);
        expect(leaks(out)).toBe(false);
        expect(out).toContain('"fs_1000900001"');
        expect(out).toContain('[fs_1000900001]');
        expect(out).toContain('confidence=0.91');
    });

    it('covers every scoreSearchCase name format', () => {
        const { detail } = scoreSearchCase({
            id: 's-x', category: 'x', query: 'zesty', match: [['granola']], minItems: 5,
            requireEnergy: [['zesty']],
        } as any, [{ ...FS_HIT, kcal100: 0 }, OFF_HIT]);
        const out = redactFatSecretDetail(detail, fatSecretLabels([FS_HIT, OFF_HIT]));
        expect(out).not.toMatch(/Zesty Test Bar/);
        expect(out).toContain('"fs_1000900001"');
        expect(out).toContain('"Oat Thing"');
    });
});

describe('redactFatSecretObserved', () => {
    it('keeps the fs_ id, source and confidence and drops name, grams and calories', () => {
        const o = { foodId: 'fs_1000900001', foodName: 'Zesty Test Bar', source: 'fatsecret', grams: 40, kcal: 180, kcal100: 450, confidence: 0.91, itemCount: 1 };
        expect(redactFatSecretObserved(o)).toEqual({ ...o, foodName: null, grams: null, kcal: null, kcal100: null });
    });

    it('adds no key a search observation did not have', () => {
        const o = { foodId: 'fs_1000900001', foodName: 'Zesty Test Bar', kcal100: 450, itemCount: 3 };
        expect(redactFatSecretObserved(o)).toEqual({ foodId: 'fs_1000900001', foodName: null, kcal100: null, itemCount: 3 });
    });

    it('returns a non-fs_ observation and undefined unchanged', () => {
        const o = { foodId: 'off_1', foodName: 'Oat Thing', grams: 30 };
        expect(redactFatSecretObserved(o)).toBe(o);
        expect(redactFatSecretObserved(undefined)).toBeUndefined();
    });
});

describe('fsValueComparable and the notice', () => {
    it('is false only when an fs_ side lacks the value', () => {
        expect(fsValueComparable({ foodId: 'fs_9', grams: null }, { foodId: 'fs_9', grams: 40 }, 'grams')).toBe(false);
        expect(fsValueComparable({ foodId: 'fs_9', grams: 40 }, { foodId: 'fs_9', grams: 41 }, 'grams')).toBe(true);
        expect(fsValueComparable({ foodId: 'off_1', grams: null }, { foodId: 'off_1', grams: 40 }, 'grams')).toBe(true);
    });
    it('says what was not compared and why', () => {
        expect(fsNotComparedNotice(3, 'grams and kcal100')).toBe(
            '3 fs_ case(s): grams and kcal100 not compared: FatSecret ids only (no name, grams or calories written)');
    });
});

describe('describeDrift on fs_ pins', () => {
    it('does not report an ids-only baseline against a live value as drift', () => {
        const was = { foodId: 'fs_1000900001', foodName: null, grams: null, kcal100: null, itemCount: 1 };
        const now = { foodId: 'fs_1000900001', foodName: 'Zesty Test Bar', grams: 40, kcal100: 450, itemCount: 1 };
        expect(describeDrift(was, now)).toEqual([]);
    });

    it('shows an fs_ record by its id and never prints its values', () => {
        const was = { foodId: 'off_1', foodName: 'Oat Thing', grams: 30, kcal100: 370, itemCount: 1 };
        const now = { foodId: 'fs_1000900001', foodName: 'Zesty Test Bar', grams: 40, kcal100: 450, itemCount: 1 };
        const out = describeDrift(was, now).join('; ');
        expect(out).toBe('record off_1 -> fs_1000900001 ("Oat Thing" -> "fs_1000900001"); grams moved (fs_ values not written); kcal100 moved (fs_ values not written)');
    });

    it('still reports a non-fs_ move with its values', () => {
        const was = { foodId: 'off_1', foodName: 'Oat Thing', grams: 30, itemCount: 1 };
        expect(describeDrift(was, { ...was, grams: 60 })).toEqual(['grams 30 -> 60']);
    });
});
