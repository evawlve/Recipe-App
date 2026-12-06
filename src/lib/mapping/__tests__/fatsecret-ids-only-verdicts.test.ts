/**
 * FatSecret is ids only in the two NEW-ROW writers that kept a model's text or a
 * reference name about an `fs_` record (s481 B1a-VERDICTS, Diego 2026-12-03):
 *   - runCacheValidation() → MappingValidationVerdict.reason
 *   - requestAiNutrition() → AiGeneratedFood.baseFoodName and aiNotes
 *
 * Every fixture below is built so the FatSecret NAME DECIDES the outcome (the model
 * stub answers differently when the name is in its prompt). So a change that hid the
 * name from the decision, instead of only from the stored row, flips a verdict or a
 * calorie figure here and fails, and the rows written stay ids only.
 *
 * callStructuredLlm is stubbed at its single chokepoint and prisma is mocked: nothing
 * here can dial out or touch a database.
 */

const mockCall = jest.fn();
const mockVerdictCreate = jest.fn();
const mockVerdictFindFirst = jest.fn();
const mockQueryRaw = jest.fn();
const mockFoodFindUnique = jest.fn();
const mockFoodCreate = jest.fn();
const mockServingUpsert = jest.fn();

jest.mock('@/lib/ai/structured-client', () => ({
    callStructuredLlm: (...args: unknown[]) => mockCall(...args),
}));
jest.mock('@/lib/db', () => ({
    prisma: {
        $queryRaw: (...args: unknown[]) => mockQueryRaw(...args),
        mappingValidationVerdict: {
            create: (...args: unknown[]) => mockVerdictCreate(...args),
            findFirst: (...args: unknown[]) => mockVerdictFindFirst(...args),
        },
        aiGeneratedFood: {
            findUnique: (...args: unknown[]) => mockFoodFindUnique(...args),
            create: (...args: unknown[]) => mockFoodCreate(...args),
            update: jest.fn().mockResolvedValue({}),
        },
        aiGeneratedServing: { upsert: (...args: unknown[]) => mockServingUpsert(...args) },
    },
}));

const MODEL = 'anthropic/claude-sonnet-5';
process.env.VALIDATOR_AI_MODEL = MODEL;

const cv = require('../cache-validator') as typeof import('../cache-validator');
const ain = require('../ai-nutrition-backfill') as typeof import('../ai-nutrition-backfill');
const red = require('../fatsecret-log-redaction') as typeof import('../fatsecret-log-redaction');

const FS_NAME = 'Zylo Crunch Bar';
const MARK = '(fs_ ids only)';

const FS_INPUT = {
    phrase: '1 zylo crunch bar',
    foodName: FS_NAME,
    brandName: 'Zylo',
    source: 'fatsecret',
    recordId: 'fs_9100001',
    billedGrams: 45,
    billedKcal: 216,
    servingTier: 'label_serving',
};
const OFF_INPUT = { ...FS_INPUT, source: 'openfoodfacts', recordId: 'off_0009100001' };

/** The judge: SUSPECT/identity iff the FatSecret name is in its prompt. */
function judgeOnName(): void {
    mockCall.mockImplementation(async (opts: { userPrompt: string }) => ({
        status: 'success',
        model: MODEL,
        content: opts.userPrompt.includes(FS_NAME)
            ? { verdict: 'SUSPECT', axis: 'identity', reason: `${FS_NAME} at 216 kcal is a candy bar, not the bar the phrase means` }
            : { verdict: 'OK', axis: 'none', reason: 'record matches the phrase' },
    }));
}

beforeEach(() => {
    jest.clearAllMocks();
    mockVerdictFindFirst.mockResolvedValue(null);
    mockVerdictCreate.mockResolvedValue({});
    mockQueryRaw.mockResolvedValue([]);
    mockFoodFindUnique.mockResolvedValue(null);
    mockFoodCreate.mockResolvedValue({ id: 'ai-new' });
    mockServingUpsert.mockResolvedValue({});
});

describe('the shared marker', () => {
    it('is the words the scripts already write', () => {
        expect(red.FS_IDS_ONLY_TEXT).toBe(MARK);
    });
});

describe('runCacheValidation: MappingValidationVerdict for an fs_ record', () => {
    it('the name still decides the verdict; the row stores the marker, not the reason', async () => {
        judgeOnName();
        const out = await cv.runCacheValidation(FS_INPUT, '1 zylo crunch bar');

        expect(mockCall.mock.calls[0][0].userPrompt).toContain(FS_NAME);
        expect(out).toMatchObject({ outcome: 'written', verdict: 'SUSPECT', axis: 'identity' });
        // the returned outcome is in memory only and is unchanged
        expect((out as { reason: string }).reason).toContain(FS_NAME);

        const data = mockVerdictCreate.mock.calls[0][0].data;
        expect(data.verdict).toBe('SUSPECT');
        expect(data.axis).toBe('identity');
        expect(data.foodId).toBe('fs_9100001');
        expect(data.reason).toBe(MARK);
        expect(JSON.stringify(data)).not.toContain(FS_NAME);
        expect(JSON.stringify(data)).not.toContain('Zylo');
    });

    it('an off_ record keeps the reason word for word', async () => {
        judgeOnName();
        await cv.runCacheValidation(OFF_INPUT, '1 zylo crunch bar');
        const data = mockVerdictCreate.mock.calls[0][0].data;
        expect(data.verdict).toBe('SUSPECT');
        expect(data.reason).toBe(`${FS_NAME} at 216 kcal is a candy bar, not the bar the phrase means`);
    });

    it('a row written with the marker suppresses the same food again, even at a changed bill (s481 B1b: the bill is not stored)', async () => {
        judgeOnName();
        await cv.runCacheValidation(FS_INPUT, '1 zylo crunch bar');
        const written = { id: 'v1', reviewedBy: null, ...mockVerdictCreate.mock.calls[0][0].data };
        mockVerdictFindFirst.mockImplementation(async (args: { where: Record<string, unknown> }) =>
            Object.entries(args.where).every(([k, v]) => (written as Record<string, unknown>)[k] === v)
                ? { id: written.id, verdict: written.verdict, axis: written.axis, reason: written.reason, reviewedBy: null }
                : null);
        mockCall.mockClear();

        const again = await cv.runCacheValidation(FS_INPUT, '1 zylo crunch bar');
        expect(again).toEqual({ outcome: 'suppressed', priorVerdict: 'SUSPECT', priorId: 'v1', priorAxis: 'identity', priorReason: MARK });
        expect(mockCall).not.toHaveBeenCalled();

        const moved = await cv.runCacheValidation({ ...FS_INPUT, billedKcal: 300 }, '1 zylo crunch bar');
        expect(moved).toMatchObject({ outcome: 'suppressed', priorId: 'v1' });
        expect(mockCall).not.toHaveBeenCalled();
    });
});

describe('runCacheValidation: the bill of an fs_ record is not stored (s481 B1b-NULLABLE)', () => {
    /** The judge: SUSPECT/serving iff the BILL is in its prompt, so hiding the bill from it flips the verdict. */
    function judgeOnBill(): void {
        mockCall.mockImplementation(async (opts: { userPrompt: string }) => ({
            status: 'success',
            model: MODEL,
            content: opts.userPrompt.includes('216 kcal')
                ? { verdict: 'SUSPECT', axis: 'serving', reason: 'the bill is a whole box' }
                : { verdict: 'OK', axis: 'none', reason: 'fine' },
        }));
    }
    /** An in-memory table: a row is returned only when every keyed column matches. */
    function table(rows: Array<Record<string, unknown>>): void {
        mockVerdictFindFirst.mockImplementation(async (args: { where: Record<string, unknown> }) => {
            const hit = rows.find((r) => Object.entries(args.where).every(([k, v]) => r[k] === v));
            return hit ? { id: hit.id, verdict: hit.verdict, axis: hit.axis, reason: hit.reason, reviewedBy: hit.reviewedBy ?? null } : null;
        });
    }
    const { canonicalizeCacheKey } = require('../normalization-rules') as typeof import('../normalization-rules');
    const KEY = { normalizedForm: canonicalizeCacheKey('1 zylo crunch bar'), foodId: 'fs_9100001', servingTier: 'label_serving', model: MODEL };

    it('the judge still sees the bill and its verdict stands; the row stores null for both', async () => {
        judgeOnBill();
        const out = await cv.runCacheValidation(FS_INPUT, '1 zylo crunch bar');
        expect(mockCall.mock.calls[0][0].userPrompt).toContain('Billed: 45 g, 216 kcal');
        expect(out).toMatchObject({ outcome: 'written', verdict: 'SUSPECT', axis: 'serving' });
        const data = mockVerdictCreate.mock.calls[0][0].data;
        expect(data.billedGrams).toBeNull();
        expect(data.billedKcal).toBeNull();
        expect(data.verdict).toBe('SUSPECT');
        expect(JSON.stringify(data)).not.toMatch(/\b(45|216)\b/);
    });

    it('an off_ record keeps its bill', async () => {
        judgeOnBill();
        await cv.runCacheValidation(OFF_INPUT, '1 zylo crunch bar');
        const data = mockVerdictCreate.mock.calls[0][0].data;
        expect(data.billedGrams).toBe(45);
        expect(data.billedKcal).toBe(216);
    });

    it('the fs_ lookup keys on the food, tier and model, never the bill', async () => {
        judgeOnBill();
        await cv.runCacheValidation(FS_INPUT, '1 zylo crunch bar');
        expect(mockVerdictFindFirst.mock.calls[0][0].where).toEqual(KEY);
    });

    it('the off_ lookup still keys on the whole bill', async () => {
        judgeOnBill();
        await cv.runCacheValidation(OFF_INPUT, '1 zylo crunch bar');
        expect(mockVerdictFindFirst.mock.calls[0][0].where).toEqual({
            ...KEY, foodId: 'off_0009100001', billedGrams: 45, billedKcal: 216,
        });
    });

    it('an OLD fs_ row that kept its bill suppresses a new check: no re-judge burst after the migration', async () => {
        judgeOnBill();
        table([{ id: 'old', verdict: 'OK', axis: 'none', reason: 'old words', ...KEY, billedGrams: 45, billedKcal: 216 }]);
        const same = await cv.runCacheValidation(FS_INPUT, '1 zylo crunch bar');
        const moved = await cv.runCacheValidation({ ...FS_INPUT, billedGrams: 90, billedKcal: 432 }, '1 zylo crunch bar');
        expect(same).toMatchObject({ outcome: 'suppressed', priorId: 'old' });
        expect(moved).toMatchObject({ outcome: 'suppressed', priorId: 'old' });
        expect(mockCall).not.toHaveBeenCalled();
        expect(mockVerdictCreate).not.toHaveBeenCalled();
    });

    it('a :watch stamp on an fs_ prior still re-issues, and the new row stores no bill', async () => {
        judgeOnBill();
        table([{ id: 'w', verdict: 'SUSPECT', axis: 'serving', reason: MARK, ...KEY, billedGrams: null, billedKcal: null, reviewedBy: 'lane-a-2026-12-01:watch' }]);
        const out = await cv.runCacheValidation(FS_INPUT, '1 zylo crunch bar');
        expect(out).toMatchObject({ outcome: 'written', verdict: 'SUSPECT' });
        expect(mockVerdictCreate.mock.calls[0][0].data.billedGrams).toBeNull();
    });
});

describe('requestAiNutrition: AiGeneratedFood for a FatSecret reference food', () => {
    /** The estimator: a higher panel iff the FatSecret reference name is in its prompt. */
    function estimateOnName(): void {
        mockCall.mockImplementation(async (opts: { userPrompt: string }) => {
            const sawName = opts.userPrompt.includes(FS_NAME);
            return {
                status: 'success',
                model: 'openai/gpt-4o-mini',
                content: {
                    displayName: 'Crunch Bar',
                    caloriesPer100g: sawName ? 480 : 250,
                    proteinPer100g: sawName ? 6 : 10,
                    carbsPer100g: sawName ? 64 : 40,
                    fatPer100g: sawName ? 22 : 5,
                    fiberPer100g: 2, sugarPer100g: 30, sodiumMgPer100g: 100,
                    saturatedFatPer100g: 4, cholesterolMgPer100g: 0,
                    confidence: 0.8,
                    notes: `Based on ${FS_NAME}; candy bars run about 480 kcal/100g.`,
                    gramsPerCup: null, gramsPerTbsp: null, gramsPerTsp: null, gramsPerPiece: 45,
                },
            };
        });
    }
    const FS_BASE = {
        id: 'fs_9100001', name: FS_NAME, source: 'fatsecret' as const,
        kcalPer100g: 480, proteinPer100g: 6, carbsPer100g: 64, fatPer100g: 22,
    };

    it('the name still decides the estimate; the row keeps the id and the marker', async () => {
        estimateOnName();
        const out = await ain.requestAiNutrition('zylo crunch bar', {
            budget: ain.createAiNutritionBudget(1), baseFoodContext: FS_BASE,
        });

        expect(mockCall.mock.calls[0][0].userPrompt).toContain(FS_NAME);
        expect(out).toMatchObject({ status: 'success', caloriesPer100g: 480, fatPer100g: 22 });

        const data = mockFoodCreate.mock.calls[0][0].data;
        expect(data.caloriesPer100g).toBe(480);
        expect(data.displayName).toBe('Crunch Bar');
        expect(data.baseFoodSource).toBe('fatsecret');
        expect(data.baseFoodName).toBe('fs_9100001');
        expect(data.aiNotes).toBe(MARK);
        expect(JSON.stringify(data)).not.toContain(FS_NAME);
    });

    it('an fs_ id under another source label is still ids only', async () => {
        estimateOnName();
        await ain.requestAiNutrition('zylo crunch bar', {
            budget: ain.createAiNutritionBudget(1), baseFoodContext: { ...FS_BASE, source: 'cache' },
        });
        const data = mockFoodCreate.mock.calls[0][0].data;
        expect(data.baseFoodSource).toBe('cache');
        expect(data.baseFoodName).toBe('fs_9100001');
        expect(data.aiNotes).toBe(MARK);
    });

    it('a FatSecret reference without an id stores no name at all', async () => {
        estimateOnName();
        const { id: _drop, ...noId } = FS_BASE;
        void _drop;
        await ain.requestAiNutrition('zylo crunch bar', {
            budget: ain.createAiNutritionBudget(1), baseFoodContext: noId,
        });
        const data = mockFoodCreate.mock.calls[0][0].data;
        expect(data.baseFoodName).toBeNull();
        expect(data.aiNotes).toBe(MARK);
    });

    it('an Open Food Facts reference keeps its name and the notes', async () => {
        estimateOnName();
        await ain.requestAiNutrition('zylo crunch bar', {
            budget: ain.createAiNutritionBudget(1),
            baseFoodContext: { ...FS_BASE, id: 'off_0009100001', source: 'openfoodfacts' },
        });
        const data = mockFoodCreate.mock.calls[0][0].data;
        expect(data.baseFoodName).toBe(FS_NAME);
        expect(data.aiNotes).toBe(`Based on ${FS_NAME}; candy bars run about 480 kcal/100g.`);
    });

    it('extractBaseFoodContext carries the top candidate id', () => {
        const ctx = ain.extractBaseFoodContext([
            { id: 'fs_1', source: 'fatsecret', name: 'Low', score: 0.2, nutrition: { kcal: 1, protein: 0, carbs: 0, fat: 0, per100g: true } },
            { id: 'fs_9100001', source: 'fatsecret', name: FS_NAME, score: 0.9, nutrition: { kcal: 480, protein: 6, carbs: 64, fat: 22, per100g: true } },
        ]);
        expect(ctx).toMatchObject({ id: 'fs_9100001', name: FS_NAME, source: 'fatsecret', kcalPer100g: 480 });
    });
});
