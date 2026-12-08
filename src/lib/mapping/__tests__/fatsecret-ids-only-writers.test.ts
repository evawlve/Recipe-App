/**
 * FatSecret is IDS ONLY (Diego 2026-12-03): the two dormant writers (s481 B1a-DORMANT).
 *
 * 1. `insertAiServing()` in ai-backfill.ts. An `fs_` id reaches it as an `ai_generated`
 *    candidate (the AI-simplify fallback's partial winner), and its AiGeneratedFood branch
 *    would SEED a row keyed `fs_<id>` carrying the FatSecret food's name. It now refuses an
 *    `fs_` id before the model call; every other id takes the same path as before.
 * 2. `ensureFoodCached()` in cache.ts. Its `options.client` door fetched a FatSecret food
 *    live and wrote name, panel and servings into AiGeneratedFood. The door is deleted;
 *    what is left is a read by id.
 *
 * Every fixture is INVENTED (an invented id and an invented name): no real FatSecret name or
 * number belongs in a test. Nothing here can reach a model, FatSecret or a database.
 */

import { insertAiServing } from '../ai-backfill';
import { ensureFoodCached, upsertFoodFromApi } from '../cache';
import { requestAiServing } from '../../ai/serving-estimator';
import { prisma } from '../../db';
import { runWithWritePolicy, currentWriteReceipt } from '../../write-policy';

jest.mock('../../ai/serving-estimator', () => {
    const actual = jest.requireActual('../../ai/serving-estimator');
    return { ...actual, requestAiServing: jest.fn() };
});

const tx = {
    fdcServing: { upsert: jest.fn().mockResolvedValue({}) },
    offServing: { upsert: jest.fn().mockResolvedValue({}) },
    aiGeneratedFood: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
    },
    aiGeneratedServing: { upsert: jest.fn().mockResolvedValue({}) },
};

jest.mock('../../db', () => ({
    prisma: {
        $transaction: jest.fn(),
        fdcFood: { findUnique: jest.fn().mockResolvedValue(null) },
        offFood: { findUnique: jest.fn().mockResolvedValue(null) },
        aiGeneratedFood: {
            findUnique: jest.fn().mockResolvedValue(null),
            upsert: jest.fn().mockResolvedValue({}),
        },
        aiGeneratedServing: { upsert: jest.fn().mockResolvedValue({}) },
    },
}));

const mockedRequest = requestAiServing as jest.Mock;
const transaction = prisma.$transaction as jest.Mock;
const dbFoodFind = prisma.aiGeneratedFood.findUnique as jest.Mock;

const FS_ID = 'fs_9100002';
const FS_NAME = 'Quorvel Oat Bites';

// The partial winner of the AI-simplify fallback, as map-ingredient-with-fallback.ts builds
// it: an `fs_` id labelled `ai_generated`, the FatSecret name, no panel.
const FS_AS_AI_CANDIDATE = {
    id: FS_ID,
    name: FS_NAME,
    source: 'ai_generated' as const,
    servings: [],
};

const AI_CANDIDATE = {
    id: 'ai_quorvel_oat_bites',
    name: 'quorvel oat bites',
    source: 'ai_generated' as const,
    nutrition: { kcal: 380, protein: 9, carbs: 66, fat: 8, per100g: true },
    servings: [],
};

const FDC_CANDIDATE = {
    id: 'fdc_9100003',
    name: 'Oats, rolled, invented',
    source: 'fdc' as const,
    nutrition: { kcal: 379, protein: 13, carbs: 68, fat: 6.5, per100g: true },
    servings: [{ description: 'cup', grams: 81 }],
};

function answerOneCup(grams = 81) {
    mockedRequest.mockResolvedValue({
        status: 'success',
        prompt: 'mock',
        suggestion: { servingLabel: '1 cup', grams, volumeUnit: 'cup', volumeAmount: 1, confidence: 0.9 },
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    transaction.mockImplementation(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx));
    tx.aiGeneratedFood.findUnique.mockResolvedValue(null);
    dbFoodFind.mockResolvedValue(null);
});

// ============================================================================
describe('insertAiServing: an fs_ id is refused before the model call', () => {
    it('the simplify partial winner (fs_ id labelled ai_generated) seeds NO row and spends no model call', async () => {
        answerOneCup();

        const r = await insertAiServing(FS_ID, 'volume', {
            targetServingUnit: 'cup',
            candidateData: FS_AS_AI_CANDIDATE,
        });

        expect(r).toEqual({ success: false, reason: 'fatsecret_ids_only' });
        expect(mockedRequest).not.toHaveBeenCalled();
        expect(transaction).not.toHaveBeenCalled();
        expect(tx.aiGeneratedFood.create).not.toHaveBeenCalled();
        expect(tx.aiGeneratedServing.upsert).not.toHaveBeenCalled();
    });

    it('an fs_ id with no candidate data (the on-demand serving route) is refused the same way', async () => {
        answerOneCup();

        const r = await insertAiServing(FS_ID, 'weight', { targetServingUnit: 'g', isOnDemandBackfill: true });

        expect(r).toEqual({ success: false, reason: 'fatsecret_ids_only' });
        expect(mockedRequest).not.toHaveBeenCalled();
        expect(dbFoodFind).not.toHaveBeenCalled();
        expect(transaction).not.toHaveBeenCalled();
    });

    it('write suppression still answers first for an fs_ id (order unchanged)', async () => {
        const receipt = await runWithWritePolicy({ suppress: ['aiServing'], line: '1 cup oat bites' }, async () => {
            const r = await insertAiServing(FS_ID, 'volume', { candidateData: FS_AS_AI_CANDIDATE });
            expect(r).toEqual({ success: false, reason: 'write_suppressed' });
            return currentWriteReceipt();
        });

        expect(receipt?.refused.map(e => e.table)).toEqual(['AiGeneratedServing']);
        expect(mockedRequest).not.toHaveBeenCalled();
    });
});

// ============================================================================
describe('insertAiServing: every other id is unchanged', () => {
    it('an ai_ candidate missing from the cache is still seeded with its own name, then gets the serving', async () => {
        answerOneCup(85);

        const r = await insertAiServing(AI_CANDIDATE.id, 'volume', {
            targetServingUnit: 'cup',
            candidateData: AI_CANDIDATE,
        });

        expect(r).toEqual({ success: true });
        expect(mockedRequest).toHaveBeenCalledTimes(1);
        expect(tx.aiGeneratedFood.create).toHaveBeenCalledTimes(1);
        expect(tx.aiGeneratedFood.create.mock.calls[0][0].data).toMatchObject({
            id: AI_CANDIDATE.id,
            ingredientName: AI_CANDIDATE.name,
            displayName: AI_CANDIDATE.name,
            caloriesPer100g: 380,
        });
        expect(tx.aiGeneratedServing.upsert.mock.calls[0][0].create).toMatchObject({
            foodId: AI_CANDIDATE.id,
            label: '1 cup',
            grams: 85,
            volumeMl: 240,
        });
    });

    it('an fdc_ candidate still writes its FdcServing row', async () => {
        answerOneCup(81);

        const r = await insertAiServing(FDC_CANDIDATE.id, 'volume', {
            targetServingUnit: 'cup',
            candidateData: FDC_CANDIDATE,
        });

        expect(r).toEqual({ success: true });
        expect(tx.fdcServing.upsert).toHaveBeenCalledTimes(1);
        expect(tx.fdcServing.upsert.mock.calls[0][0].create).toMatchObject({
            fdcId: 9100003,
            description: '1 cup',
            grams: 81,
        });
    });
});

// ============================================================================
describe('ensureFoodCached: a read by id, with no live door', () => {
    it('a cached row is returned as before', async () => {
        const row = { id: 'ai_quorvel_oat_bites', servings: [] };
        dbFoodFind.mockResolvedValue(row);

        await expect(ensureFoodCached('ai_quorvel_oat_bites')).resolves.toEqual({ food: row, refreshed: false });
    });

    it('a miss returns null and writes nothing, even when a FatSecret client is handed in', async () => {
        const client = {
            getFoodDetails: jest.fn().mockResolvedValue({
                id: '9100002',
                name: FS_NAME,
                servings: [{ measurementDescription: 'cup', servingWeightGrams: 40, calories: 150 }],
            }),
        };

        const r = await ensureFoodCached('9100002', { client } as never);

        expect(r).toBeNull();
        expect(client.getFoodDetails).not.toHaveBeenCalled();
        expect(transaction).not.toHaveBeenCalled();
        expect(prisma.aiGeneratedFood.upsert).not.toHaveBeenCalled();
    });

    it('upsertFoodFromApi on a miss is null with no write', async () => {
        const client = { getFoodDetails: jest.fn().mockResolvedValue({ id: '9100002', name: FS_NAME, servings: [] }) };

        await expect(upsertFoodFromApi('9100002', { client } as never)).resolves.toBeNull();
        expect(client.getFoodDetails).not.toHaveBeenCalled();
        expect(transaction).not.toHaveBeenCalled();
    });
});
