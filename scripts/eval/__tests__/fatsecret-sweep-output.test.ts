/**
 * FatSecret ids only (Diego 2026-12-03) — what the warm runner and the nightly sweep
 * WRITE about an `fs_` record: its id, never its name, brand, grams or calories.
 * And what they DECIDE (which seeds flip, drift, flap or error; the summary; the
 * stuck-key count) is unchanged.
 *
 * Every record here is INVENTED (fs_1000900001 "Zesty Test Bar" / "Zest Co"). Never put a
 * real FatSecret name or number in this file.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { redactWarmResult, runWarm, warmFoodLabel, WarmResult } from '../warm-cache';
import { diffWarmRuns, redactStuckKeysReport, runStuckKeysReport } from '../flywheel-sweep';
import * as stuckKeys from '../../../src/lib/ops/stuck-keys';
import { formatStuckKeysSection, StuckKeysReport } from '../../../src/lib/ops/stuck-keys';

const NAME = 'Zesty Test Bar';
const BRAND = 'Zest Co';
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fs-sweep-out-'));

const fsWhole = (over: Partial<WarmResult> = {}): WarmResult => ({
    seed: 'zesty bar', ok: true, ms: 5, foodId: 'fs_1000900001', foodName: NAME, brandName: BRAND,
    source: 'fatsecret', grams: 41.03125, matchConfidence: 0.93,
    per100g: { kcal: 712.0625, protein: 11.0625, carbs: 22.0625, fat: 3.0625 },
    funnelStage: 'saved', ...over,
});
const offWhole = (over: Partial<WarmResult> = {}): WarmResult => ({
    seed: 'plain oats', ok: true, ms: 5, foodId: 'off_800001', foodName: 'Plain Test Oat',
    source: 'openfoodfacts', grams: 100, matchConfidence: 0.93,
    per100g: { kcal: 300, protein: 10, carbs: 50, fat: 5 }, funnelStage: 'cache_hit', ...over,
});
const leaks = (text: string) =>
    [NAME, BRAND, '41.03125', '712.0625', '11.0625', '22.0625', '3.0625'].filter(s => text.includes(s));

function writeWarmFile(dir: string, results: WarmResult[]): string {
    const p = path.join(dir, 'warm-prev.json');
    fs.writeFileSync(p, JSON.stringify({ results }));
    return p;
}

describe('warm-cache: an fs_ result is written by its id only', () => {
    it('redactWarmResult drops name, brand, grams and panel of an fs_ result and keeps our own fields', () => {
        const out = redactWarmResult(fsWhole());
        expect(out).toEqual({
            seed: 'zesty bar', ok: true, ms: 5, foodId: 'fs_1000900001', foodName: null, brandName: null,
            source: 'fatsecret', grams: null, matchConfidence: 0.93, per100g: null, funnelStage: 'saved',
        });
        expect(leaks(JSON.stringify(out))).toEqual([]);
    });

    it('a non-fs_ result and an error result are returned unchanged', () => {
        const off = offWhole();
        expect(redactWarmResult(off)).toBe(off);
        const err: WarmResult = { seed: 'x', ok: false, ms: 1, error: 'http 500' };
        expect(redactWarmResult(err)).toBe(err);
    });

    it('warmFoodLabel names an fs_ record by its id and any other by its quoted name', () => {
        expect(warmFoodLabel(fsWhole())).toBe('fs_1000900001');
        expect(warmFoodLabel(offWhole())).toBe('"Plain Test Oat"');
    });

    it('runWarm writes the file ids-only, returns the whole results, and its console names fs_ by id', async () => {
        const answer = (seed: string) => (seed === 'zesty bar'
            ? { foodId: 'fs_1000900001', foodName: NAME, brandName: BRAND, source: 'fatsecret', grams: 41.03125, matchConfidence: 0.8,
                nutritionPer100g: { kcal100: 712.0625, protein100: 11.0625, carbs100: 22.0625, fat100: 3.0625 }, funnelStage: 'under_gate' }
            : { foodId: 'off_800001', foodName: 'Plain Test Oat', source: 'openfoodfacts', grams: 100, matchConfidence: 0.8,
                nutritionPer100g: { kcal100: 300, protein100: 10, carbs100: 50, fat100: 5 }, funnelStage: 'under_gate' });
        const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
            const seed = JSON.parse(String((init as RequestInit).body)).items[0].name as string;
            return { ok: true, json: async () => [answer(seed)] } as unknown as Response;
        });
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
        try {
            const out = tmpDir();
            const report = await runWarm(['zesty bar', 'plain oats'], { base: 'http://stub.invalid', concurrency: 1, timeoutMs: 1000, outDir: out });
            const printed = logSpy.mock.calls.map(c => c.join(' ')).join('\n');
            const written = fs.readFileSync(report.outPath, 'utf8');
            const file = JSON.parse(written);
            expect(file.fatSecretIdsOnly).toBe(true);
            expect(leaks(written)).toEqual([]);
            const fsRow = file.results.find((r: WarmResult) => r.foodId === 'fs_1000900001');
            expect([fsRow.foodName, fsRow.brandName, fsRow.grams, fsRow.per100g]).toEqual([null, null, null, null]);
            expect(file.results.find((r: WarmResult) => r.foodId === 'off_800001').per100g.kcal).toBe(300);
            // In memory the run stays whole: this night's diff and summary decide as before.
            expect(report.results.find(r => r.foodId === 'fs_1000900001')?.per100g?.kcal).toBe(712.0625);
            expect(file.summary).toEqual(report.summary);
            expect(leaks(printed)).toEqual([]);
            expect(printed).toContain('zesty bar → fs_1000900001 conf=0.80');
            expect(printed).toContain('plain oats → "Plain Test Oat" conf=0.80');
        } finally { fetchSpy.mockRestore(); logSpy.mockRestore(); }
    }, 20000);
});

describe('flywheel-sweep diffWarmRuns: same decisions, fs_ written by id', () => {
    it('against an old-format previous file every flip, drift and flap is still found; fs_ values are not written', () => {
        const dir = tmpDir();
        const prev = writeWarmFile(dir, [
            fsWhole(), fsWhole({ seed: 'zesty flip' }), offWhole(), offWhole({ seed: 'oat flip' }),
        ]);
        const diff = diffWarmRuns(prev, [
            fsWhole({ per100g: { kcal: 812.0625 }, grams: 91.03125 }),
            offWhole({ seed: 'zesty flip' }),
            offWhole({ per100g: { kcal: 400 }, grams: 200 }),
            fsWhole({ seed: 'oat flip', foodId: 'fs_1000900002' }),
        ]);
        expect(diff.identityFlips).toEqual([
            { seed: 'zesty flip', was: 'fs_1000900001', now: 'off_800001 "Plain Test Oat"' },
            { seed: 'oat flip', was: 'off_800001 "Plain Test Oat"', now: 'fs_1000900002' },
        ]);
        expect(diff.kcalDrift).toEqual([
            { seed: 'zesty bar', foodId: 'fs_1000900001', was: null, now: null },
            { seed: 'plain oats', foodId: 'off_800001', was: 300, now: 400 },
        ]);
        expect(diff.gramsFlap).toEqual([
            { seed: 'zesty bar', was: null, now: null },
            { seed: 'plain oats', was: 100, now: 200 },
        ]);
        expect(diff.fsNotCompared).toBe(0);
        expect(leaks(JSON.stringify(diff))).toEqual([]);
    });

    it('against an ids-only previous file an fs_ seed is not compared and is counted; nothing else moves', () => {
        const dir = tmpDir();
        const prev = writeWarmFile(dir, [redactWarmResult(fsWhole()), offWhole()]);
        const diff = diffWarmRuns(prev, [
            fsWhole({ per100g: { kcal: 812.0625 }, grams: 91.03125 }),
            offWhole({ per100g: { kcal: 400 }, grams: 200 }),
        ]);
        expect(diff.kcalDrift.map(d => d.seed)).toEqual(['plain oats']);
        expect(diff.gramsFlap.map(d => d.seed)).toEqual(['plain oats']);
        expect(diff.fsNotCompared).toBe(1);
        expect(diff.identityFlips).toEqual([]);
    });

    it('errors are diffed by seed exactly as before', () => {
        const dir = tmpDir();
        const prev = writeWarmFile(dir, [fsWhole(), { seed: 'plain oats', ok: false, ms: 1, error: 'http 500' }]);
        const diff = diffWarmRuns(prev, [{ seed: 'zesty bar', ok: false, ms: 1, error: 'http 500' }, offWhole()]);
        expect(diff.newErrors).toEqual(['zesty bar']);
        expect(diff.resolvedErrors).toEqual(['plain oats']);
    });
});

describe('flywheel-sweep stuck keys: an fs_ record is written and printed by its id', () => {
    const report: StuckKeysReport = {
        ok: true, windowDays: 7, confidenceGate: 0.85, count: 1,
        rows: [{
            key: 'zesty bar', events: 4, maxConfidence: 0.7, avgLatencyMs: 900, sampleRawLine: '1 zesty bar',
            foods: [{ foodId: 'fs_1000900001', foodName: NAME, n: 3 }, { foodId: 'off_800001', foodName: 'Plain Test Oat', n: 1 }],
        }],
    };

    it('redactStuckKeysReport drops the fs_ name only; the section prints the id and the ids-only notice', () => {
        const out = redactStuckKeysReport(report);
        expect(out.rows[0].foods).toEqual([
            { foodId: 'fs_1000900001', foodName: null, n: 3 }, { foodId: 'off_800001', foodName: 'Plain Test Oat', n: 1 },
        ]);
        expect({ ...out, rows: [] }).toEqual({ ...report, rows: [] });
        const md = formatStuckKeysSection(out, { previous: null, previousCount: null, delta: null }).join('\n');
        expect(leaks(md)).toEqual([]);
        expect(md).toContain('fs_1000900001 (ids only) ×3');
        expect(md).toContain('off_800001 "Plain Test Oat" ×1');
    });

    it('runStuckKeysReport writes the redacted report (wiring)', async () => {
        const spy = jest.spyOn(stuckKeys, 'collectStuckKeys').mockResolvedValue(report);
        try {
            const dir = tmpDir();
            const run = await runStuckKeysReport('2026-12-05T00:00:00Z', 'stamp', dir);
            const written = fs.readFileSync(run.outPath as string, 'utf8');
            expect(leaks(written)).toEqual([]);
            expect(JSON.parse(written).count).toBe(1);
            expect(run.report.rows[0].foods[0]).toEqual({ foodId: 'fs_1000900001', foodName: null, n: 3 });
        } finally { spy.mockRestore(); }
    });
});
