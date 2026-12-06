/**
 * /api/nlp/parse - the chain lane (s481 CHAIN-READER R2), behind CHAIN_LANE_ENABLED.
 *
 * OFF unless the variable is exactly 'true': the line goes to the mapper as it always has. ON: a typed chain dish
 * is answered from the chain's own row in chains/menus (the REAL snapshots, read from the repo), the mapper and the
 * resolver are never called, and one MappingEventLog row says `cacheHit: 'chain'`. Falls through (mapper) on a solo
 * removal clause, an item removal clause, a brand field alone, a chain the free text never spelled, and a row the
 * reader refuses (Taco Bell kcal-only). The streamed item frame is the one-shot item.
 *
 * Mocks: the db / segmenter / mapper / resolver mocks of route.restaurant-fill.test.ts. Fixtures are invented.
 */

import { NextRequest } from 'next/server';
import { POST } from './route';
import { decodeSseFrames } from '@/lib/nlp/parse-stream';

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ auth: { getUser: jest.fn() } })),
}));

jest.mock('@/lib/db', () => ({
  prisma: {
    nlpRequestLog: { count: jest.fn(), create: jest.fn(), deleteMany: jest.fn(async () => ({ count: 0 })) },
    mappingEventLog: { createMany: jest.fn() },
    segmentationCache: { findUnique: jest.fn(), update: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
  },
}));

jest.mock('@/lib/ai/structured-client', () => ({
  callStructuredLlm: jest.fn(),
}));

jest.mock('@/lib/mapping/map-ingredient-with-fallback', () => ({
  mapIngredientWithFallback: jest.fn(),
}));

jest.mock('@/lib/nlp/resolve-payload', () => ({
  ...jest.requireActual('@/lib/nlp/resolve-payload'),
  resolveFoodDetails: jest.fn(),
}));

const { prisma } = require('@/lib/db');
const { callStructuredLlm } = require('@/lib/ai/structured-client');
const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
const { resolveFoodDetails } = require('@/lib/nlp/resolve-payload');

const BIG_MAC_ID = 'chain_mcdonalds-us_200463';
const MAPPED = {
  foodId: 'off_100', foodName: 'Test Sandwich', brandName: null, source: 'openfoodfacts', confidence: 0.9,
  servingDescription: '1 sandwich', grams: 200, kcal: 500, protein: 25, carbs: 45, fat: 24,
};
const DETAILS = {
  name: 'Test Sandwich', brandName: null, source: 'openfoodfacts',
  nutritionPer100g: { kcal100: 250, protein100: 12.5, carbs100: 22.5, fat100: 12, fiber100: 1, sugar100: 4, sodium100: 0.5 },
  servingOptions: [{ label: '1 sandwich', grams: 200, type: 'count', isDefault: true }],
};

type Seg = { rawText: string; mealType: string; brand: string; normalizedForm: string };
const seg = (rawText: string, normalizedForm = '', brand = ''): Seg => ({ rawText, mealType: 'lunch', brand, normalizedForm });

function parseRequest(body: object, query = ''): NextRequest {
  return new NextRequest(`http://localhost:3000/api/nlp/parse${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'adminAPI_dev_key_bypass' },
    body: JSON.stringify(body),
  });
}

async function parse(body: object, query = '') {
  const response = await POST(parseRequest(body, query));
  expect(response.status).toBe(200);
  return response.json();
}

const mapperLines = (): string[] => mapIngredientWithFallback.mock.calls.map((c: unknown[]) => c[0] as string);
const melRows = (): Array<Record<string, unknown>> =>
  prisma.mappingEventLog.createMany.mock.calls.flatMap((c: Array<{ data: Array<Record<string, unknown>> }>) => c[0].data);

describe('/api/nlp/parse chain lane', () => {
  let spies: jest.SpyInstance[] = [];

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test';
    process.env.DEV_API_KEY = 'adminAPI_dev_key_bypass';
    delete process.env.MAPPING_EVENT_LOG_ENABLED;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.CHAIN_LANE_ENABLED;
    const { logger } = require('@/lib/logger');
    spies = [
      jest.spyOn(logger, 'info').mockImplementation(() => undefined),
      jest.spyOn(logger, 'audit').mockImplementation(() => undefined),
      jest.spyOn(console, 'log').mockImplementation(() => undefined),
      jest.spyOn(console, 'warn').mockImplementation(() => undefined),
    ];
    prisma.segmentationCache.findUnique.mockResolvedValue(null);
    prisma.segmentationCache.update.mockResolvedValue({});
    prisma.segmentationCache.upsert.mockResolvedValue({});
    prisma.mappingEventLog.createMany.mockResolvedValue({ count: 0 });
    mapIngredientWithFallback.mockResolvedValue(MAPPED);
    resolveFoodDetails.mockResolvedValue(DETAILS);
  });

  afterEach(() => {
    for (const s of spies) s.mockRestore();
    delete process.env.CHAIN_LANE_ENABLED;
  });

  test('flag unset: a typed chain dish goes to the mapper, as today', async () => {
    const [item] = await parse({ text: 'mcdonalds big mac' });
    expect(mapperLines()).toEqual(['mcdonalds big mac']);
    expect(item.foodId).toBe('off_100');
    expect(melRows()[0].cacheHit).toBeNull();
  });

  test('flag set to anything but exactly true is off', async () => {
    for (const v of ['1', 'TRUE', 'yes', '']) {
      process.env.CHAIN_LANE_ENABLED = v;
      const [item] = await parse({ text: 'mcdonalds big mac' });
      expect(item.foodId).toBe('off_100');
    }
    expect(mapIngredientWithFallback).toHaveBeenCalledTimes(4);
  });

  test('flag on: mcdonalds big mac is the chain row, mapper and resolver never run', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const [item] = await parse({ text: 'mcdonalds big mac' });
    expect(mapIngredientWithFallback).not.toHaveBeenCalled();
    expect(resolveFoodDetails).not.toHaveBeenCalled();
    expect(item.foodId).toBe(BIG_MAC_ID);
    expect(item.source).toBe('chain');
    expect(item.brandName).toBe("McDonald's");
    expect(item.nutrition.calories).toBe(580);
    expect(item.nutrition.sodium).toBe(1.06);
    expect(item.quantity).toBe(1);
    expect(item.mealType).toBe('snacks');
    expect(item.funnelStage).toBe('chain_hit');
    expect('servingTier' in item).toBe(false);
    expect('cacheHit' in item).toBe(false);
  });

  test('flag on: one MappingEventLog row, cacheHit chain, no normalizedForm, no servingTier', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    await parse({ text: 'mcdonalds big mac' });
    const rows = melRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(expect.objectContaining({
      rawLine: 'mcdonalds big mac', normalizedForm: null, cacheHit: 'chain', cacheEscape: null,
      foodId: BIG_MAC_ID, source: 'chain', confidence: 1, totalKcal: 580,
      funnelStage: 'chain_hit', dropReason: null, userHash: 'dev',
    }));
    expect('servingTier' in rows[0]).toBe(false);
  });

  test('flag on: Half a mcdonalds big mac bills qty x multiplier (half)', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const [item] = await parse({ text: 'Half a mcdonalds big mac' });
    expect(item.foodId).toBe(BIG_MAC_ID);
    expect(item.quantity).toBe(0.5);
    expect(item.nutrition.calories).toBe(290);
  });

  test('flag on: a solo removal clause falls through to the mapper with its subtraction', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const [item] = await parse({ text: 'mcdonalds big mac without pickles' });
    expect(mapperLines()).toEqual(['mcdonalds big mac']);
    expect(item.foodId).toBe('off_100');
  });

  test('flag on: an item removal clause falls through', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const [item] = await parse({ text: 'mcdonalds mcdouble no cheese' });
    expect(mapperLines()).toEqual(['mcdonalds mcdouble no cheese']);
    expect(item.foodId).toBe('off_100');
  });

  test('flag on: a Taco Bell kcal-only row falls through', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const [item] = await parse({ text: 'taco bell bean burrito' });
    expect(item.foodId).toBe('off_100');
  });

  test('flag on: a brand field alone never fires (items form)', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const data = await parse({ items: [{ rawText: 'big mac', mealType: 'lunch', brand: 'mcdonalds', normalizedForm: 'big mac' }] });
    expect(mapperLines()).toEqual(['big mac']);
    expect(data[0].foodId).toBe('off_100');
  });

  test('flag on: the items form fires on the item text the client sent', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const data = await parse({ items: ['mcdonalds big mac'] });
    expect(data[0].foodId).toBe(BIG_MAC_ID);
  });

  test('flag on, free text: a segmenter item naming a chain the user never typed does not fire', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    callStructuredLlm.mockResolvedValue({
      status: 'success', content: { items: [seg('mcdonalds big mac', 'big mac', 'mcdonalds'), seg('apple', 'apple')] },
      provider: 'openrouter', model: 'openai/gpt-4o-mini',
    });
    const data = await parse({ text: 'a big mac and an apple' });
    expect(mapperLines()).toEqual(['mcdonalds big mac', 'apple']);
    expect(data.map((d: { foodId: string }) => d.foodId)).toEqual(['off_100', 'off_100']);
  });

  test('flag on, free text: the typed chain item fires, the filled item 2 does not', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    callStructuredLlm.mockResolvedValue({
      status: 'success', content: { items: [seg('mcdonalds big mac', 'big mac', 'mcdonalds'), seg('fries', 'fries')] },
      provider: 'openrouter', model: 'openai/gpt-4o-mini',
    });
    const data = await parse({ text: 'mcdonalds big mac and fries' });
    expect(data.map((d: { foodId: string }) => d.foodId)).toEqual([BIG_MAC_ID, 'off_100']);
    expect(mapperLines()).toEqual(['fries']);
    expect(mapIngredientWithFallback.mock.calls[0][1].brand).toBe('mcdonalds');
  });

  test('flag on: a leading size word is the row of that size (s481 CHAIN-SIZE)', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const [item] = await parse({ text: 'large popeyes cajun fries' });
    expect(mapIngredientWithFallback).not.toHaveBeenCalled();
    expect([item.foodId, item.nutrition.calories, item.quantity, item.unit]).toEqual(['chain_popeyes-us_popeyes-cajun-fries-large', 740, 1, '']);
  });

  test('flag on: a size the menu does not have falls through to the mapper', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const [item] = await parse({ text: 'large panda express chow mein' });
    expect(mapIngredientWithFallback).toHaveBeenCalledTimes(1);
    expect(item.foodId).toBe('off_100');
  });

  test('flag on: the streamed item frame is the one-shot item', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const [oneShot] = await parse({ text: 'mcdonalds big mac' });
    expect(oneShot.foodId).toBe(BIG_MAC_ID);
    const response = await POST(parseRequest({ text: 'mcdonalds big mac' }, '?stream=1'));
    expect(response.status).toBe(200);
    const { frames } = decodeSseFrames(await response.text());
    const items = frames.filter(f => f.type === 'item') as Array<{ item: unknown }>;
    expect(items).toHaveLength(1);
    expect(items[0].item).toEqual(oneShot);
  });

  test('flag on + debug=1: the echo says cacheHit chain', async () => {
    process.env.CHAIN_LANE_ENABLED = 'true';
    const [item] = await parse({ text: 'mcdonalds big mac' }, '?debug=1');
    expect(item.cacheHit).toBe('chain');
  });
});
