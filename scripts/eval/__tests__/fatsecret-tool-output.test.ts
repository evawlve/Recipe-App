/**
 * FatSecret ids only (Diego 2026-12-03) — what three more tools WRITE about an `fs_`
 * record: correctness-screen's --out verdicts, validator-bulk-review's outcomes.jsonl,
 * suspects.tsv and --print-prompts, and apply-repoints' plan printout and outcome
 * sidecar keep the id, never the name, brand, panel, serving, grams, calories or a
 * model's reason about the record. What each tool DECIDES is unchanged: in every
 * fixture below a FatSecret NAME (or serving) decides an outcome in memory, and the
 * written copy keeps that outcome without the content that decided it.
 *
 * Every record here is INVENTED (fs_1000900001.. "Zesty Test Bar" / "Zest Co"). Never put a
 * real FatSecret name or number in this file.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    RECORD_CONTENT_RULES,
    redactScreenVerdicts,
    screenBatch,
    type LlmVerdict,
    type ScreenRow,
} from '../correctness-screen';
import { idsOnlyOutcome, runBulkReview, type BulkDeps, type BulkEvent } from '../validator-bulk-review';
import type { MappingPointer } from '../validator-triage-queue';
import type { CacheValidationOutcome, CacheValidatorInput } from '../../../src/lib/mapping/cache-validator';
import { formatNutritionBasis, fsServingKcalBasis, outcomeWrittenEntry, planLines, type Plan } from '../apply-repoints';
import { IDS_ONLY_VALUE } from '../fatsecret-eval-output';

const NAME = 'Zesty Test Bar';
const WAFER = 'Zesty Test Wafer';
const BRAND = 'Zest Co';
const SERVING = '1 zesty test packet';
const GRAMS = 41.03125;
const KCAL = 292.15625;
const K100 = 712.0625;
const LEAKS = [NAME, WAFER, BRAND, SERVING, String(GRAMS), String(KCAL), String(K100)];
const leaks = (text: string) => LEAKS.filter(s => text.includes(s));

// ---------------------------------------------------------------------------
// correctness-screen --out
// ---------------------------------------------------------------------------

function screenRow(over: Partial<ScreenRow>): ScreenRow {
    return {
        key: 'bar co test zest zesty', src: 'fatsecret', conf: 0.9, validatedby: 'ai',
        mapfoodname: NAME, mapbrand: BRAND, recname: NAME, recbrand: BRAND,
        per100g: { calories: K100, protein: 21.0625, carbs: 22.0625, fat: 60.0625 },
        off_serving_grams: null, off_serving_size: '', pkg_qty: null, pkg_unit: '', corruptreason: '', dupof: '',
        fs_serving_desc: SERVING, fs_serving_grams: GRAMS, fs_serving_nutrients: { calories: KCAL, protein: 4, carbohydrate: 9, fat: 1 },
        recid: '1000900001', n_off_servings: 0, off_serv_min_g: null, off_serv_max_g: null,
        seed: 'zest co zesty test bar',
        ...over,
    };
}
// Same row, same seed: only the record's NAME differs. The wafer has no `bar`, so D3 decides EVICT on the name.
const FS_KEEP = screenRow({});
const FS_EVICT = screenRow({ key: 'co test wafer zest zesty', recid: '1000900002', recname: WAFER, mapfoodname: WAFER });
const OFF_ROW = screenRow({
    key: 'oat plain test toasted', src: 'openfoodfacts', recid: '0000000800001', recname: 'Plain Test Oat', mapfoodname: 'Plain Test Oat',
    recbrand: 'Oat Test Co', mapbrand: 'Oat Test Co', seed: 'oat test co plain test oat',
    per100g: { calories: 380, protein: 13, carbs: 60, fat: 7 }, fs_serving_desc: '', fs_serving_grams: null, fs_serving_nutrients: null,
    off_serving_grams: 40, off_serving_size: '40 g', n_off_servings: 1,
});
const LLM = new Map<string, LlmVerdict>([
    [FS_KEEP.key, { verdict: 'ACCEPT', axis: 'none', confidence: 0.9, reason: `"${NAME}" [${BRAND}] is the food asked for` }],
]);
const decisions = (vs: { key: string; decision: string }[]) => vs.map(v => [v.key, v.decision]);

describe('correctness-screen writes FatSecret verdicts as ids only', () => {
    it('a FatSecret name decides the verdict in memory; the written verdict keeps it and carries no name', () => {
        const v = screenBatch([FS_KEEP, FS_EVICT], 'balanced', LLM);
        expect(decisions(v)).toEqual([[FS_KEEP.key, 'KEEP'], [FS_EVICT.key, 'EVICT']]);
        expect(v[1].tierD.find(h => h.rule === 'D3')!.detail).toContain(WAFER);
        const written = redactScreenVerdicts(v);
        expect(decisions(written)).toEqual(decisions(v));
        expect(written.map(x => x.tierD.map(h => [h.rule, h.severity]))).toEqual(v.map(x => x.tierD.map(h => [h.rule, h.severity])));
        expect(written[1]).toMatchObject({ record: IDS_ONLY_VALUE, brand: IDS_ONLY_VALUE, recid: '1000900002', source: 'fatsecret' });
        expect(written[0].tierL).toMatchObject({ verdict: 'ACCEPT', axis: 'none', confidence: 0.9, reason: IDS_ONLY_VALUE });
        expect(leaks(JSON.stringify(written))).toEqual([]);
    });

    it('blanks the detail of every rule that reads the record, and only those', () => {
        const v = screenBatch([FS_EVICT], 'balanced');
        const written = redactScreenVerdicts(v);
        for (const [i, h] of written[0].tierD.entries()) {
            expect(h.detail).toBe(RECORD_CONTENT_RULES.has(h.rule) ? IDS_ONLY_VALUE : v[0].tierD[i].detail);
        }
        expect(v[0].record).toBe(WAFER);
    });

    it('writes a verdict that is not fatsecret exactly as before', () => {
        const v = screenBatch([OFF_ROW, FS_EVICT], 'balanced');
        expect(JSON.stringify(redactScreenVerdicts(v)[0])).toBe(JSON.stringify(v[0]));
    });
});

// ---------------------------------------------------------------------------
// validator-bulk-review --out-dir
// ---------------------------------------------------------------------------

const pointer = (normalizedForm: string, t: { fs?: string; off?: string }): MappingPointer => ({
    normalizedForm, source: t.fs ? 'fatsecret' : 'openfoodfacts', offBarcode: t.off ?? null, fdcId: null, fsId: t.fs ?? null,
    foodName: 'f', brandName: null, validatedBy: 'ai', validatedAt: new Date('2026-01-01'), usedCount: 5,
});
const event = (nf: string, foodId: string, foodName: string, grams: number, kcal: number): BulkEvent => ({
    nf, foodId, rawLine: nf, foodName, brandName: BRAND, grams, totalKcal: kcal, servingTier: null, noCache: false,
    lastSeen: new Date('2026-11-01'),
});
const VB_ROWS = [pointer('bar test zesty', { fs: '1000900001' }), pointer('test wafer zesty', { fs: '1000900002' }), pointer('oat plain test', { off: '800001' })];
const VB_EVENTS = [
    event('bar test zesty', 'fs_1000900001', NAME, GRAMS, KCAL),
    event('test wafer zesty', 'fs_1000900002', WAFER, GRAMS, KCAL),
    event('oat plain test', 'off_800001', 'Plain Test Oat', 40, 152),
];
const NOON = new Date('2026-11-14T20:00:00Z');
let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fstool-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

function vbDeps(validate: BulkDeps['validate'], over: Partial<BulkDeps> = {}): BulkDeps {
    return {
        readMappings: async () => VB_ROWS, readEvents: async () => VB_EVENTS, countVerdicts: async () => 0,
        validate, usage: () => ({ promptTokens: 0, completionTokens: 0 }), now: () => NOON, sleep: async () => undefined, ...over,
    };
}
// The verdict is decided on the record's NAME: a wafer is SUSPECT, everything else OK.
const byName = jest.fn(async (input: CacheValidatorInput): Promise<CacheValidationOutcome> => (
    input.foodName.includes('Wafer')
        ? { outcome: 'written', verdict: 'SUSPECT', axis: 'identity', reason: `"${input.foodName}" [${BRAND}] bills ${input.billedKcal} kcal`, model: 'm' }
        : { outcome: 'written', verdict: 'OK', axis: 'none', reason: `"${input.foodName}" is fine at ${input.billedGrams} g`, model: 'm' }));
const read = (f: string) => fs.readFileSync(path.join(tmp, f), 'utf8');

describe('validator-bulk-review writes FatSecret rows as ids only', () => {
    it('judges the whole fs_ event in memory; outcomes.jsonl and suspects.tsv keep the verdict and the id only', async () => {
        byName.mockClear();
        await runBulkReview(vbDeps(byName), { outDir: tmp, dryRun: false, concurrency: 1, paceMs: 0, printPrompts: 0 });
        expect(byName.mock.calls.map(c => c[0].foodName).sort()).toEqual(['Plain Test Oat', NAME, WAFER]);
        const outcomes = read('outcomes.jsonl').trim().split('\n').map(l => JSON.parse(l));
        const fsOut = outcomes.find(o => o.foodId === 'fs_1000900002');
        expect(fsOut).toMatchObject({ billedGrams: null, billedKcal: null, outcome: 'written' });
        expect(fsOut.detail).toMatchObject({ verdict: 'SUSPECT', axis: 'identity', reason: IDS_ONLY_VALUE });
        const suspects = read('suspects.tsv').split('\n').filter(l => l && !l.startsWith('#')).slice(1).map(l => l.split('\t'));
        expect(suspects.map(s => [s[1], s[2], s[6], s[7], s[12]])).toEqual([['test wafer zesty', 'fs_1000900002', '', '', IDS_ONLY_VALUE]]);
        expect(leaks(read('outcomes.jsonl') + read('suspects.tsv'))).toEqual([]);
    });

    it('writes a row that is not fs_ exactly as before', async () => {
        await runBulkReview(vbDeps(byName), { outDir: tmp, dryRun: false, concurrency: 1, paceMs: 0, printPrompts: 0 });
        const off = read('outcomes.jsonl').trim().split('\n').map(l => JSON.parse(l)).find(o => o.foodId === 'off_800001');
        expect(off).toMatchObject({ billedGrams: 40, billedKcal: 152, detail: { reason: '"Plain Test Oat" is fine at 40 g' } });
    });

    it('prints an fs_ record by its id in --print-prompts, and redacts a prior reason', async () => {
        const lines: string[] = [];
        await runBulkReview(vbDeps(async () => ({ outcome: 'dry_run' }), {
            prompts: (i) => ({ systemPrompt: 'SYS', userPrompt: `phrase ${i.phrase} record "${i.foodName}" ${i.billedKcal} kcal` }),
            log: (l) => lines.push(l),
        }), { outDir: tmp, dryRun: true, concurrency: 1, paceMs: 0, printPrompts: 3 });
        const printed = lines.join('\n');
        expect(printed).toContain(`fs_1000900001 ${IDS_ONLY_VALUE}`);
        expect(printed).toContain('record "Plain Test Oat" 152 kcal');
        expect(leaks(printed)).toEqual([]);
        const prior: CacheValidationOutcome = { outcome: 'suppressed', priorVerdict: 'SUSPECT', priorId: 'v1', priorAxis: 'panel', priorReason: `"${NAME}" ${KCAL}` };
        expect(idsOnlyOutcome('fs_1000900001', prior)).toMatchObject({ priorVerdict: 'SUSPECT', priorAxis: 'panel', priorReason: IDS_ONLY_VALUE });
        expect(idsOnlyOutcome('off_800001', prior)).toBe(prior);
    });
});

// ---------------------------------------------------------------------------
// apply-repoints: plan printout and outcome sidecar
// ---------------------------------------------------------------------------

// An empty per-100g panel: the plan is an UPDATE only because a FatSecret SERVING carries macros.
const basis = fsServingKcalBasis({
    defaultServingId: '700001',
    servings: [{ servingId: '700001', description: SERVING, nutrients: { calories: KCAL, protein: 4, carbohydrate: 9, fat: 1 } }],
});
const FS_PLAN: Plan = {
    seed: 'zesty test bar', key: 'bar test zesty', action: 'UPDATE', target: 'fs_1000900001',
    oldFood: `${WAFER} [${BRAND}]`, oldFsId: '1000900002', newFood: NAME, newBrand: BRAND, kcal100: null,
    servingBasis: basis ?? undefined, source: 'fatsecret', offBarcode: null, fdcId: null, fsId: '1000900001',
};
const OFF_PLAN: Plan = {
    seed: 'plain test oat', key: 'oat plain test', action: 'CREATE', target: 'off_0000000800001',
    oldFood: 'Plain Old Oat', newFood: 'Plain Test Oat', newBrand: 'Oat Test Co', kcal100: 380,
    source: 'openfoodfacts', offBarcode: '0000000800001', fdcId: null, fsId: null,
};

describe('apply-repoints names a FatSecret record by its id', () => {
    it('a FatSecret serving decides the plan; the printout and the sidecar keep the ids and the serving id only', () => {
        expect(basis).toEqual({ kcal: KCAL, servingId: '700001', description: SERVING });
        const lines = planLines(FS_PLAN);
        expect(lines[1]).toBe(`         was: fs_1000900002 ${IDS_ONLY_VALUE}`);
        expect(lines[2]).toBe(`         now: fs_1000900001 ${IDS_ONLY_VALUE} (nutrition from a serving row)`);
        const entry = outcomeWrittenEntry(FS_PLAN);
        expect(entry).toMatchObject({ target: 'fs_1000900001', fsId: '1000900001', wasFood: null, nowFood: null, servingBasis: { servingId: '700001' } });
        expect(Object.keys(entry.servingBasis!)).toEqual(['servingId']);
        expect(leaks(lines.join('\n') + JSON.stringify(entry))).toEqual([]);
    });

    it('prints and writes a plan that is not fs_ exactly as before', () => {
        expect(planLines(OFF_PLAN)).toEqual([
            `  CREATE ${'plain test oat'.padEnd(32)} key="oat plain test"`,
            '         was: Plain Old Oat',
            `         now: Plain Test Oat [Oat Test Co] (off_0000000800001, ${formatNutritionBasis(OFF_PLAN)})`,
        ]);
        expect(outcomeWrittenEntry(OFF_PLAN)).toEqual({
            seed: 'plain test oat', key: 'oat plain test', action: 'CREATE', target: 'off_0000000800001',
            source: 'openfoodfacts', offBarcode: '0000000800001', fdcId: null, fsId: null,
            wasFood: 'Plain Old Oat', nowFood: 'Plain Test Oat',
        });
    });
});
