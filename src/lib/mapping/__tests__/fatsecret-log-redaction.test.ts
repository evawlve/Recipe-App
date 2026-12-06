/**
 * s481 B1 LOG-IDS: FatSecret is ids only in the telemetry sinks.
 *
 * The record below is INVENTED (name, brand, serving and numbers): a test fixture is
 * stored content too, so it never copies a real FatSecret record.
 */

import fs from 'fs';
import {
    isFatSecretId,
    redactFatSecretEventRow,
} from '../fatsecret-log-redaction';
import type { MappingAnalysisLog } from '../mapping-logger';

const FS_ID = 'fs_900001';
const FS_NAME = 'Zesty Test Bar';
const FS_BRAND = 'Acme Test Foods';
const FS_SERVING = '1 bar (41g)';

const OFF_ID = 'off_0000000000017';
const OFF_NAME = 'Plain Test Oats';

function analysisLog(selectedId: string, overrides: Partial<MappingAnalysisLog> = {}): MappingAnalysisLog {
    const fsSelected = selectedId === FS_ID;
    return {
        rawIngredient: 'one zesty bar',
        parsed: { amount: 1, unit: 'bar', ingredient: 'zesty bar' },
        topCandidates: [
            {
                rank: 1, foodId: FS_ID, foodName: FS_NAME, brandName: FS_BRAND, score: 0.91, source: 'fatsecret',
                semanticSimilarity: null,
                serving: { description: FS_SERVING, grams: 41, metricAmount: 41, metricUnit: 'g' },
                nutrition: { calories: 187, protein: 9, fat: 7, carbs: 23 },
            },
            {
                rank: 2, foodId: OFF_ID, foodName: OFF_NAME, brandName: 'Oat Co', score: 0.62, source: 'openfoodfacts',
                nutrition: { calories: 379, protein: 13, fat: 7, carbs: 68 },
            },
        ],
        rerankOutcome: null,
        rerankPool: [{ foodId: FS_ID, score: 0.91, baseScore: 0.8, nutritionScore: 0.11, plausibilityFloorHit: false }],
        rerankStage: 'primary',
        selectedCandidate: {
            foodId: selectedId,
            foodName: fsSelected ? FS_NAME : OFF_NAME,
            brandName: fsSelected ? FS_BRAND : 'Oat Co',
            confidence: 0.91,
            selectionReason: 'rerank_winner',
        },
        selectedNutrition: { calories: 187, protein: 9, carbs: 23, fat: 7, perGrams: 41 },
        servingSelection: { servingDescription: FS_SERVING, grams: 41, backfillUsed: false },
        finalResult: 'success',
        source: 'full_pipeline',
        aiCalls: { normalize: { called: false, skipped: true } },
        ...overrides,
    };
}

describe('isFatSecretId', () => {
    test.each([
        ['fs_900001', true],
        ['fs_', true],
        ['off_0000000000017', false],
        ['fdc_171287', false],
        ['FS_900001', false],
        ['xfs_900001', false],
        [null, false],
        [undefined, false],
        [900001, false],
    ])('%p -> %p', (id, expected) => {
        expect(isFatSecretId(id)).toBe(expected);
    });
});

describe('redactFatSecretEventRow (MappingEventLog)', () => {
    const base = {
        rawLine: 'one zesty bar', normalizedForm: 'zesty bar', source: 'fatsecret', confidence: 0.91,
        servingTier: 'label_count_derived', funnelStage: 'saved',
    };

    test('an fs_ row keeps its id, source and our fields; name, brand, grams and kcal are null', () => {
        const row = { ...base, foodId: FS_ID, foodName: FS_NAME, brandName: FS_BRAND, grams: 41, totalKcal: 187 };
        expect(redactFatSecretEventRow(row)).toEqual({
            ...base, foodId: FS_ID, foodName: null, brandName: null, grams: null, totalKcal: null,
        });
        // the input row is not mutated
        expect(row.foodName).toBe(FS_NAME);
    });

    test('any other row is returned as the same object', () => {
        const off = { ...base, source: 'openfoodfacts', foodId: OFF_ID, foodName: OFF_NAME, brandName: null, grams: 40, totalKcal: 151.6 };
        expect(redactFatSecretEventRow(off)).toBe(off);
        const unmapped = { ...base, foodId: null, foodName: null, brandName: null, grams: null, totalKcal: null };
        expect(redactFatSecretEventRow(unmapped)).toBe(unmapped);
    });
});

describe('redactFatSecretAnalysisLog (mapping-analysis / mapping-summary)', () => {
    const { redactFatSecretAnalysisLog } = require('../mapping-logger') as typeof import('../mapping-logger');

    test('an fs_ winner: no name, brand, serving or numbers of the record survive', () => {
        const out = redactFatSecretAnalysisLog(analysisLog(FS_ID, {
            failureReason: 'sanity_check_failed: grams=41, kcal=187',
            aiValidation: { approved: false, confidence: 0.4, category: 'identity', reason: `${FS_NAME} is a bar`, detectedIssues: [FS_BRAND] },
        }));
        const text = JSON.stringify(out);
        for (const content of [FS_NAME, FS_BRAND, FS_SERVING, '187', '"perGrams"']) {
            expect(text).not.toContain(content);
        }
        expect(out.selectedCandidate).toEqual({
            foodId: FS_ID, foodName: FS_ID, brandName: null, confidence: 0.91, selectionReason: 'rerank_winner',
        });
        expect(out.selectedNutrition).toBeUndefined();
        expect(out.servingSelection).toBeUndefined();
        expect(out.failureReason).toBe('sanity_check_failed');
        expect(out.aiValidation).toEqual({ approved: false, confidence: 0.4, category: 'identity', reason: '', detectedIssues: [] });
        expect(out.topCandidates[0]).toEqual({
            rank: 1, foodId: FS_ID, foodName: FS_ID, brandName: null, score: 0.91, source: 'fatsecret', semanticSimilarity: null,
        });
        // our own fields pass through untouched
        expect(out.rerankPool).toEqual(analysisLog(FS_ID).rerankPool);
        expect(out.rerankStage).toBe('primary');
        expect(out.aiCalls).toEqual({ normalize: { called: false, skipped: true } });
        expect(out.rawIngredient).toBe('one zesty bar');
    });

    test('an off_ winner keeps everything except the fs_ candidate in its pool', () => {
        const input = analysisLog(OFF_ID);
        const out = redactFatSecretAnalysisLog(input);
        expect(out.selectedCandidate).toBe(input.selectedCandidate);
        expect(out.selectedNutrition).toBe(input.selectedNutrition);
        expect(out.servingSelection).toBe(input.servingSelection);
        expect(out.topCandidates[1]).toBe(input.topCandidates[1]);
        expect(out.topCandidates[0].foodName).toBe(FS_ID);
        expect(out.topCandidates[0]).not.toHaveProperty('nutrition');
        expect(out.topCandidates[0]).not.toHaveProperty('serving');
    });

    test('a log with no fs_ record anywhere is returned as the same object', () => {
        const input = analysisLog(OFF_ID, { topCandidates: [analysisLog(OFF_ID).topCandidates[1]] });
        expect(redactFatSecretAnalysisLog(input)).toBe(input);
    });

    test('a confidence failure keeps its class only', () => {
        const out = redactFatSecretAnalysisLog(analysisLog(FS_ID, { failureReason: 'confidence_too_low (0.210 < 0.3)', finalResult: 'failed' }));
        expect(out.failureReason).toBe('confidence_too_low');
    });
});

describe('logMappingAnalysis writes the redacted entry to both files', () => {
    let written: string[];

    beforeEach(() => {
        written = [];
        jest.spyOn(fs, 'existsSync').mockReturnValue(true);
        jest.spyOn(fs, 'mkdirSync').mockImplementation(() => undefined);
        jest.spyOn(fs, 'writeFileSync').mockImplementation((_p: unknown, data: unknown) => { written.push(String(data)); });
        jest.spyOn(fs, 'appendFileSync').mockImplementation((_p: unknown, data: unknown) => { written.push(String(data)); });
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    /** The one entry line appended for the decision (the file header also holds arrows). */
    const summaryLine = () => written.find((w) => /^[✓✗⏭] /.test(w));

    function freshLogger(): typeof import('../mapping-logger') {
        let mod: typeof import('../mapping-logger') | undefined;
        jest.isolateModules(() => { mod = require('../mapping-logger'); });
        return mod!;
    }

    test('an fs_ winner: the JSON corpus and the summary line carry the id, never the content', () => {
        const { logMappingAnalysis } = freshLogger();
        logMappingAnalysis(analysisLog(FS_ID, { aiCalls: { normalize: { called: true, skipped: false } } }));
        const all = written.join('\n');
        expect(all).toContain(FS_ID);
        for (const content of [FS_NAME, FS_BRAND, FS_SERVING, '187kcal', '187,']) {
            expect(all).not.toContain(content);
        }
        const summary = summaryLine();
        expect(summary).toBe(`✓ {full_pipeline} [0.91] "one zesty bar" → "${FS_ID}" [AI:NORM]\n`);
        // the console channel (live under a script, stripped in the Next bundle) gets the same entry
        const consoleText = (console.log as jest.Mock).mock.calls.flat().join('\n');
        expect(consoleText).not.toContain(FS_NAME);
        expect(consoleText).not.toContain(FS_BRAND);
    });

    test('an fs_ winner on a fat-modified line raises no name flag', () => {
        const { logMappingAnalysis } = freshLogger();
        logMappingAnalysis(analysisLog(FS_ID, { rawIngredient: 'one low fat zesty bar' }));
        const summary = summaryLine();
        expect(summary).not.toContain('MISSING_FAT_MOD');
    });

    test('an off_ winner is written whole, as before', () => {
        const { logMappingAnalysis } = freshLogger();
        logMappingAnalysis(analysisLog(OFF_ID, { rawIngredient: 'one low fat oat bowl' }));
        const summary = summaryLine();
        expect(summary).toBe(`✓ {full_pipeline} [0.91] "one low fat oat bowl" → "${OFF_NAME} (Oat Co)" | (187kcal/41g) = 187kcal P:9.0 C:23.0 F:7.0 [AI:GATE] [MISSING_FAT_MOD, KCAL_CHECK]\n`);
        expect(written.join('\n')).not.toContain(FS_NAME);
    });
});
