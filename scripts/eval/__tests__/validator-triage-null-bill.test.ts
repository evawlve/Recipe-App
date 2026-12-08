/**
 * validator-triage-null-bill.test.ts — the triage reader after FatSecret's bill
 * stopped being stored (s481 B1b-NULLABLE, Diego 2026-12-06).
 *
 * An fs_ verdict written after migration 20261206160000 holds billedGrams and
 * billedKcal = null. A null means "not stored": never 0, and never a second bill
 * that would read as "the bill moved". Old fs_ rows keep their numbers, so a pair
 * can mix the two. The stored bills that exist still decide; the nulls do not.
 *
 * Every record is INVENTED (fs_1009100001 "Zylo Crunch Bar" lives only in fixtures).
 * NO NETWORK, NO DATABASE: only the pure functions run.
 */

import {
    buildTriageQueue,
    fmtBill,
    fmtGrams,
    groupByPair,
    renderMarkdown,
    screenPair,
    majorityPair,
    type MappingPointer,
    type VerdictRecord,
} from '../validator-triage-queue';

const IDS_ONLY = '(fs_ ids only)';
let seq = 0;

function fsVerdict(over: Partial<VerdictRecord> = {}): VerdictRecord {
    seq++;
    return {
        normalizedForm: 'bar crunch zylo',
        foodId: 'fs_1009100001',
        phrase: '1 zylo crunch bar',
        verdict: 'SUSPECT',
        axis: 'serving',
        reason: IDS_ONLY,
        model: 'anthropic/claude-sonnet-5',
        billedGrams: null,
        billedKcal: null,
        servingTier: 'label_serving',
        createdAt: new Date(Date.UTC(2026, 11, 6 + seq, 11, 35)),
        reviewedAt: null,
        reviewedBy: null,
        ...over,
    };
}

function fsMapping(): MappingPointer {
    return {
        normalizedForm: 'bar crunch zylo',
        source: 'fatsecret',
        offBarcode: null,
        fdcId: null,
        fsId: '1009100001',
        foodName: null,
        brandName: null,
        validatedBy: 'ai',
        validatedAt: new Date('2026-12-01T00:00:00.000Z'),
        usedCount: 3,
    };
}

beforeEach(() => { seq = 0; });

describe('a null bill is not stored, never 0 and never drift', () => {
    it('three new fs_ verdicts with no stored bill still meet the rule', () => {
        const g = groupByPair([fsVerdict(), fsVerdict(), fsVerdict()])[0];
        expect(g.distinctBilledGrams).toEqual([]);
        expect(screenPair(g)).toEqual({ qualifies: true, failReasons: [] });
    });

    it('old fs_ rows that kept a bill plus a new null row: the null is not a second bill', () => {
        const g = groupByPair([fsVerdict({ billedGrams: 45, billedKcal: 216 }), fsVerdict({ billedGrams: 45, billedKcal: 216 }), fsVerdict()])[0];
        expect(g.distinctBilledGrams).toEqual([45]);
        expect(screenPair(g).qualifies).toBe(true);
    });

    it('two different STORED bills still refuse the pair, null or not', () => {
        const g = groupByPair([fsVerdict({ billedGrams: 45, billedKcal: 216 }), fsVerdict({ billedGrams: 90, billedKcal: 432 }), fsVerdict()])[0];
        expect(g.distinctBilledGrams).toEqual([45, 90]);
        expect(screenPair(g).failReasons.join(' ')).toMatch(/billedGrams varies/);
        expect(majorityPair(g)).toBe(true);
    });

    it('a null is never counted as 0', () => {
        const g = groupByPair([fsVerdict({ billedGrams: 0, billedKcal: 0 }), fsVerdict(), fsVerdict()])[0];
        expect(g.distinctBilledGrams).toEqual([0]);
        expect(screenPair(g).qualifies).toBe(true);
    });
});

describe('the candidate and its rendering', () => {
    it('an all-null pair is a candidate with no bill, printed as ids only', () => {
        const report = buildTriageQueue([fsVerdict(), fsVerdict(), fsVerdict()], [fsMapping()]);
        expect(report.candidates).toHaveLength(1);
        const c = report.candidates[0];
        expect(c.billedGrams).toBeNull();
        expect(c.billedKcal).toEqual([]);
        const md = renderMarkdown(report);
        expect(md).toContain(`billed **${IDS_ONLY}**`);
        expect(md).not.toMatch(/\bnull g\b|\bnull kcal\b|billed \*\*null/);
    });

    it('a mixed pair keeps the stored bill and drops the nulls from the kcal list', () => {
        const report = buildTriageQueue(
            [fsVerdict({ billedGrams: 45, billedKcal: 216 }), fsVerdict(), fsVerdict()], [fsMapping()]);
        const c = report.candidates[0];
        expect(c.billedGrams).toBe(45);
        expect(c.billedKcal).toEqual([216]);
        expect(renderMarkdown(report)).toContain('billed **45 g / 216 kcal**');
    });

    it('the formatters print ids only for a bill that was not stored', () => {
        expect(fmtBill(null, [])).toBe(IDS_ONLY);
        expect(fmtBill(250, [139])).toBe('250 g / 139 kcal');
        expect(fmtGrams([], ' | ', ' g')).toBe(IDS_ONLY);
        expect(fmtGrams([250, 414], ' | ', ' g')).toBe('250 | 414 g');
    });
});
