/**
 * FatSecret ids only (Diego 2026-12-03): a new MappingEventLog row for an fs_ winner keeps its
 * foodId and stores no foodName, brandName, grams or totalKcal. These tests pin that every
 * telemetry reader which judged a row by its name or its bill now SAYS it could not, instead of
 * reading the row as clean: it counts the rows, and prints the id where it printed a name.
 * Fixtures are invented (`Zesty Soup`, `fs_1000900001`): a fixture is stored content.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { foodLabel, fsIdsOnlyNotice, isFatSecretIdsOnlyRow } from '../../../src/lib/ops/fatsecret-ids-only';
import { formatStuckKeysSection, type StuckKeysReport } from '../../../src/lib/ops/stuck-keys';
import { splitFatSecretIdsOnly, type MelEvent } from '../adversary/filters';
import { tierD } from '../adversary/tier-d';
import { runBulkReview, type BulkDeps, type BulkOpts } from '../validator-bulk-review';
import type { MappingPointer } from '../validator-triage-queue';
import type { CacheValidationOutcome } from '../../../src/lib/mapping/cache-validator';
import { aggregate, measureInputFidelity } from '../classify-drops';
import { makeFunnelRow } from '../failure-classes';

const NOTICE_3 = '3 fs_ rows not judged: no name/bill stored (FatSecret ids only)';

/** The same fs_ event as written before the ruling (whole) and after it (ids only). */
const WHOLE = { foodId: 'fs_1000900001', foodName: 'Zesty Soup', brandName: 'Acme', grams: 10, totalKcal: 200 };
const IDS_ONLY = { foodId: 'fs_1000900001', foodName: null, brandName: null, grams: null, totalKcal: null };

describe('the ids-only predicate, notice and label', () => {
    it('an fs_ row with no name and no calories is ids only', () => {
        expect(isFatSecretIdsOnlyRow(IDS_ONLY)).toBe(true);
        expect(isFatSecretIdsOnlyRow({ ...IDS_ONLY, foodName: '' })).toBe(true);
    });
    it('an fs_ row stored with its name and calories (before the ruling) is not ids only', () => {
        expect(isFatSecretIdsOnlyRow(WHOLE)).toBe(false);
        expect(isFatSecretIdsOnlyRow({ ...IDS_ONLY, totalKcal: 200 })).toBe(false);
        expect(isFatSecretIdsOnlyRow({ ...IDS_ONLY, foodName: 'Zesty Soup' })).toBe(false);
    });
    it('a row from another source with no name is not ids only', () => {
        expect(isFatSecretIdsOnlyRow({ ...IDS_ONLY, foodId: 'off_0671635706546' })).toBe(false);
        expect(isFatSecretIdsOnlyRow({ ...IDS_ONLY, foodId: 'fdc_173944' })).toBe(false);
        expect(isFatSecretIdsOnlyRow({ ...IDS_ONLY, foodId: null })).toBe(false);
    });
    it('a gram weight alone does not make an fs_ row whole', () => {
        expect(isFatSecretIdsOnlyRow({ ...IDS_ONLY, grams: 120 })).toBe(true);
    });
    it('the notice is one fixed sentence', () => {
        expect(fsIdsOnlyNotice(3)).toBe(NOTICE_3);
        expect(fsIdsOnlyNotice(0)).toBe('0 fs_ rows not judged: no name/bill stored (FatSecret ids only)');
    });
    it('a food label is its name, else its fs_ id, else the placeholder', () => {
        expect(foodLabel('Zesty Soup', 'fs_1000900001')).toBe('Zesty Soup');
        expect(foodLabel(null, 'fs_1000900001')).toBe('fs_1000900001');
        expect(foodLabel(null, 'off_1')).toBe('?');
        expect(foodLabel(null, null, '(none)')).toBe('(none)');
    });
});

describe('stuck keys (nightly sweep)', () => {
    const report = (foods: StuckKeysReport['rows'][number]['foods']): StuckKeysReport => ({
        ok: true, windowDays: 7, confidenceGate: 0.85, count: 1,
        rows: [{ key: 'zesty soup', events: 3, maxConfidence: 0.5, avgLatencyMs: 900, sampleRawLine: 'zesty soup', foods }],
    });
    const firstRun = { previous: null, previousCount: null, delta: null };

    it('an ids-only fs_ record prints its id, never "?", and the section counts it', () => {
        const md = formatStuckKeysSection(report([{ foodId: 'fs_1000900001', foodName: null, n: 3 }]), firstRun).join('\n');
        expect(md).toContain('| fs_1000900001 (ids only) ×3 |');
        expect(md).not.toContain('"?"');
        expect(md).toContain('1 fs_ records shown by id only: no name/bill stored (FatSecret ids only)');
    });
    it('a record from another source with no name still prints "?" and adds no count line', () => {
        const md = formatStuckKeysSection(report([{ foodId: 'off_1', foodName: null, n: 2 }]), firstRun).join('\n');
        expect(md).toContain('off_1 "?" ×2');
        expect(md).not.toContain('FatSecret ids only');
    });
});

describe('Mode O (adversary observe)', () => {
    const ev = (id: string, over: Partial<MelEvent>): MelEvent => ({
        id, utc: '2026-12-05 17:00:00', pt: '2026-12-05 09:00:00', rawLine: '2 cups of zesty soup', normalizedForm: 'zesty soup',
        foodId: 'fs_1000900001', foodName: 'Zesty Soup', brandName: 'Acme', source: 'fatsecret', servingTier: 'volume_cup',
        grams: 10, totalKcal: 200, funnelStage: 'cache_hit', cacheHit: 'exact', ...over,
    });

    it('Tier D reads an ids-only fs_ event as clean: that is why it must be set aside, not screened', () => {
        expect(tierD({ rawLine: '2 cups of zesty soup', parsed: null, foodName: 'Zesty Soup', grams: 10, kcal: 200, tier: 'volume_cup' }).map(h => h.rule))
            .toEqual(['D-kcal-per-g']);
        expect(tierD({ rawLine: '2 cups of zesty soup', parsed: null, foodName: '', grams: null, kcal: null, tier: 'volume_cup' })).toEqual([]);
    });
    it('splitFatSecretIdsOnly sets aside ids-only fs_ events and keeps every other event', () => {
        const events = [
            ev('whole', {}),
            ev('ids1', { ...IDS_ONLY }),
            ev('ids2', { ...IDS_ONLY, foodId: 'fs_1000900002' }),
            ev('off', { foodId: 'off_1', foodName: null, totalKcal: null, source: 'openfoodfacts' }),
            ev('none', { foodId: null, foodName: null, grams: null, totalKcal: null }),
        ];
        const { judgeable, idsOnly } = splitFatSecretIdsOnly(events);
        expect(idsOnly.map(e => e.id)).toEqual(['ids1', 'ids2']);
        expect(judgeable.map(e => e.id)).toEqual(['whole', 'off', 'none']);
    });
});

describe('validator bulk review', () => {
    const NOON = new Date('2026-11-14T20:00:00Z'); // 12:00 PST, outside the blackout
    let tmp: string;
    beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbr-fs-')); });
    afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

    const FS_ROW: MappingPointer = {
        normalizedForm: 'soup zesty', source: 'fatsecret', offBarcode: null, fdcId: null, fsId: '1000900001',
        foodName: 'f', brandName: null, validatedBy: 'ai', validatedAt: new Date('2026-01-01'), usedCount: 9,
    };
    const deps = (over: Partial<BulkDeps>, log: string[]): BulkDeps => ({
        readMappings: async () => [FS_ROW],
        readEvents: async () => [],
        countVerdicts: async () => 0,
        validate: jest.fn(async (): Promise<CacheValidationOutcome> => ({ outcome: 'dry_run' })),
        usage: () => ({ promptTokens: 0, completionTokens: 0 }),
        now: () => NOON,
        sleep: async () => undefined,
        log: (l: string) => { log.push(l); },
        ...over,
    });
    const opts: BulkOpts = { outDir: '', dryRun: true, concurrency: 1, paceMs: 0, printPrompts: 0 };

    it('an fs_ target whose events are all ids only is untupled as fs_ids_only, counted and printed', async () => {
        const log: string[] = [];
        const r = await runBulkReview(deps({ readFsIdsOnlyEvents: async () => [{ foodId: 'fs_1000900001', events: 3 }] }, log), { ...opts, outDir: tmp });
        expect(r.summary).toMatchObject({ tupled: 0, untupled: 1, fsIdsOnlyEvents: 3, fsIdsOnlyRows: 1 });
        expect(log).toContain(NOTICE_3);
        expect(fs.readFileSync(path.join(tmp, 'untupled.tsv'), 'utf8')).toContain('soup zesty\tfs_1000900001\t9\tfs_ids_only');
    });
    it('without the ids-only read the row stays no_event_for_target and the count reads 0', async () => {
        const log: string[] = [];
        const r = await runBulkReview(deps({}, log), { ...opts, outDir: tmp });
        expect(r.summary).toMatchObject({ untupled: 1, fsIdsOnlyEvents: 0, fsIdsOnlyRows: 0 });
        expect(fs.readFileSync(path.join(tmp, 'untupled.tsv'), 'utf8')).toContain('\tno_event_for_target');
    });
});

describe('classify-drops --from-db (failure classes)', () => {
    const idsOnlyRow = () => makeFunnelRow({
        rawLine: '2 cups of zesty soup', normalizedForm: 'zesty soup', funnelStage: 'cache_hit', source: 'fatsecret', ...IDS_ONLY,
    });
    const wholeRow = () => makeFunnelRow({
        rawLine: '2 cups of zesty soup', normalizedForm: 'zesty soup', funnelStage: 'cache_hit', source: 'fatsecret', ...WHOLE,
    });

    it('input fidelity counts ids-only fs_ rows and warns that a healthy class on them is not a finding', () => {
        const fid = measureInputFidelity([idsOnlyRow(), idsOnlyRow(), idsOnlyRow(), wholeRow()]);
        expect(fid.fsIdsOnlyRows).toBe(3);
        expect(fid.warnings.some(w => w.startsWith(NOTICE_3))).toBe(true);
    });
    it('rows stored with a name and calories are not counted and add no warning', () => {
        const fid = measureInputFidelity([wholeRow()]);
        expect(fid.fsIdsOnlyRows).toBe(0);
        expect(fid.warnings.join(' ')).not.toContain('FatSecret ids only');
    });
    it('each class example keeps the foodId, so a nameless fs_ example can be printed by id', () => {
        const report = aggregate([idsOnlyRow()], { inputLabel: 't' });
        const examples = [...report.defects, ...report.healthy, ...report.frontier, ...(report.unclassified ? [report.unclassified] : [])]
            .flatMap(c => c.examples);
        expect(examples.map(e => e.foodId)).toEqual(['fs_1000900001']);
    });
});
