/**
 * FatSecret ids only (Diego 2026-12-03) — what the drop-triage tools WRITE about an
 * `fs_` record: triage-drops' report (served pick, probe candidates, better candidate,
 * verdict notes, markdown) and classify-drops' examples keep the id, never the name,
 * brand, grams or calories. What triage-drops DECIDES is unchanged: every verdict reads
 * the whole in-memory dossier before anything is redacted.
 *
 * Every record here is INVENTED (fs_1000900001 "Zesty Test Bar" / "Zest Co"). Never put a
 * real FatSecret name or number in this file.
 */
import { makeFunnelRow, type FunnelRowInput } from '../failure-classes';
import {
    buildReport,
    redactTriageReport,
    renderMarkdown,
    runProbes,
    selectDrops,
    type ProbeSet,
    type TriageReport,
    type VerdictRow,
} from '../triage-drops';
import { aggregate } from '../classify-drops';
import type { RetrievalProbe } from '../../debug-retrieval-probe';
import type { FilterTrace } from '../../filter-trace-probe';

const NAME = 'Zesty Test Bar';
const BRAND = 'Zest Co';
const GRAMS = 41.03125;
const KCAL100 = 712.0625;
const KCAL = 292.15625;
const LEAKS = [NAME, BRAND, String(GRAMS), String(KCAL100), String(KCAL)];
const leaks = (text: string) => LEAKS.filter(s => text.includes(s));

const FS_ROW: FunnelRowInput = {
    rawLine: 'crunchy zesty test bar',
    normalizedForm: 'crunchy zesty test bar',
    funnelStage: 'under_gate',
    dropReason: 'under_gate:simple_rerank',
    source: 'fatsecret',
    foodId: 'fs_1000900001',
    foodName: NAME,
    brandName: BRAND,
    grams: GRAMS,
    totalKcal: KCAL,
    kcalPer100g: KCAL100,
    proteinPer100g: 11.0625,
    carbsPer100g: 22.0625,
    fatPer100g: 3.0625,
    confidence: 0.73,
};
const OFF_ROW: FunnelRowInput = {
    rawLine: 'toasted plain test oat',
    normalizedForm: 'toasted plain test oat',
    funnelStage: 'under_gate',
    dropReason: 'under_gate:simple_rerank',
    source: 'openfoodfacts',
    foodId: 'off_800001',
    foodName: 'Plain Test Oat',
    grams: 100,
    totalKcal: 380,
    kcalPer100g: 380,
    proteinPer100g: 13,
    carbsPer100g: 60,
    fatPer100g: 7,
    confidence: 0.71,
};

function report(inputs: FunnelRowInput[]): TriageReport {
    const sel = selectDrops(inputs.map(makeFunnelRow), { perClassCap: 25 });
    return buildReport(sel, { inputLabel: 'fixture', mode: 'no-probes', concurrency: 1, perClassCap: 25 });
}
const rowsOf = (r: TriageReport): VerdictRow[] => [...r.confirmed, ...r.dismissed];
const rowFor = (r: TriageReport, seed: string): VerdictRow => rowsOf(r).find(x => x.seed === seed)!;

const FS_CANDIDATE = { id: 'fs_1000900002', source: 'fatsecret', name: `Crunchy ${NAME}`, brand: BRAND, score: 7 };
const OFF_CANDIDATE = { id: 'off_800009', source: 'openfoodfacts', name: 'Test Bar', brand: null, score: 3 };
const PROBES: ProbeSet = {
    retrieval: async (q: string): Promise<RetrievalProbe> => ({
        query: q,
        fatsecret: { count: 1, top: [FS_CANDIDATE] },
        gather: { total: 2, bySource: { fatsecret: 1, openfoodfacts: 1 }, top: [OFF_CANDIDATE, FS_CANDIDATE] },
    }),
    filterTrace: async (q: string): Promise<FilterTrace> => ({
        query: q, gathered: 2, mustHaveTokens: ['bar'], keptAfterTokenFilter: 2, removedByTokenFilter: 0,
        tokenFilterReason: null, droppedByCoreToken: 0, survivors: 2,
        candidates: [{ ...FS_CANDIDATE, fate: 'KEPT' }, { ...OFF_CANDIDATE, fate: 'KEPT' }],
    }),
};

describe('triage-drops writes FatSecret records as ids only', () => {
    it('writes an fs_ served pick by its id: no name, brand, grams or calories', () => {
        const written = redactTriageReport(report([FS_ROW]));
        const served = rowFor(written, FS_ROW.rawLine).dossier.served;
        expect(served).toMatchObject({
            foodId: 'fs_1000900001', source: 'fatsecret', confidence: 0.73,
            foodName: null, brandName: null, grams: null, totalKcal: null, kcalPer100g: null,
        });
        expect(written.fatSecretIdsOnly).toBe(true);
        expect(leaks(JSON.stringify(written))).toEqual([]);
    });

    it('leaves the in-memory report whole and every verdict exactly as it was', () => {
        const r = report([FS_ROW, OFF_ROW]);
        const before = JSON.stringify(rowsOf(r).map(x => [x.seed, x.classId, x.action, x.confirmed, x.cls, x.targetId]));
        const written = redactTriageReport(r);
        expect(rowFor(r, FS_ROW.rawLine).dossier.served.foodName).toBe(NAME);
        expect(r.fatSecretIdsOnly).toBeUndefined();
        expect(JSON.stringify(rowsOf(written).map(x => [x.seed, x.classId, x.action, x.confirmed, x.cls, x.targetId]))).toBe(before);
    });

    it('writes a record that is not fs_ exactly as before', () => {
        const r = report([FS_ROW, OFF_ROW]);
        const written = redactTriageReport(r);
        expect(JSON.stringify(rowFor(written, OFF_ROW.rawLine))).toBe(JSON.stringify(rowFor(r, OFF_ROW.rawLine)));
        expect(rowFor(r, OFF_ROW.rawLine).note).toContain('served "Plain Test Oat" 100g conf=0.71');
    });

    it('names an fs_ served pick by its id in the verdict note', () => {
        const note = rowFor(report([FS_ROW]), FS_ROW.rawLine).note;
        expect(note).toContain('served fs_1000900001 (fs_ ids only) conf=0.73');
        expect(leaks(note)).toEqual([]);
    });

    it('chooses an fs_ candidate on its name in memory and writes it by its id', async () => {
        const sel = selectDrops([makeFunnelRow(FS_ROW)], { perClassCap: 25 });
        await runProbes(sel.selected, PROBES, { concurrency: 1 });
        const r = buildReport(sel, { inputLabel: 'fixture', mode: 'probes', concurrency: 1, perClassCap: 25 });
        const row = rowFor(r, FS_ROW.rawLine);
        expect(row).toMatchObject({ action: 'repoint', targetId: 'fs_1000900002' });
        expect(row.note).toContain('fs_1000900002 (fatsecret, score 7, survived the filters)');
        expect(row.note).toContain('the served pick (fs_1000900001 (fs_ ids only)) misses');
        expect(leaks(row.note)).toEqual([]);

        const written = redactTriageReport(r);
        const d = rowFor(written, FS_ROW.rawLine).dossier;
        expect(d.evidence.betterCandidate).toMatchObject({ id: 'fs_1000900002', name: null, brand: null, score: 7 });
        const ret = d.probes!.retrieval as RetrievalProbe;
        const trace = d.probes!.filterTrace as FilterTrace;
        for (const list of [(ret.gather as { top: unknown[] }).top, (ret.fatsecret as { top: unknown[] }).top, trace.candidates]) {
            for (const c of list as { id: string; name: string | null; brand: string | null }[]) {
                if (c.id.startsWith('fs_')) expect([c.name, c.brand]).toEqual([null, null]);
                else expect(c.name).toBe('Test Bar');
            }
        }
        expect(leaks(JSON.stringify(written))).toEqual([]);
    });

    it('writes the markdown by id and says so; the in-memory markdown carries no such line', () => {
        const r = report([FS_ROW, OFF_ROW]);
        const md = renderMarkdown(redactTriageReport(r));
        expect(md).toContain('FatSecret records are written by id only');
        expect(leaks(md)).toEqual([]);
        expect(md).toContain('Plain Test Oat');
        expect(renderMarkdown(r)).not.toContain('FatSecret records are written by id only');
    });
});

describe('classify-drops writes FatSecret examples as ids only', () => {
    it('keeps an fs_ example id and drops its name, brand, grams and calories; other examples unchanged', () => {
        const rep = aggregate([FS_ROW, OFF_ROW].map(makeFunnelRow), { inputLabel: 'fixture' });
        const examples = [...rep.defects, ...rep.healthy, ...rep.frontier, ...(rep.unclassified ? [rep.unclassified] : [])]
            .flatMap(c => c.examples);
        expect(examples.find(e => e.foodId === 'fs_1000900001')).toMatchObject({ foodName: null, brandName: null, grams: null, totalKcal: null });
        expect(examples.find(e => e.foodId === 'off_800001')).toMatchObject({ foodName: 'Plain Test Oat', grams: 100, totalKcal: 380 });
        expect(leaks(JSON.stringify(rep))).toEqual([]);
    });
});
