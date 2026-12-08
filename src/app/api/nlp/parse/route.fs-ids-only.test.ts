/**
 * /api/nlp/parse: FatSecret is ids only in MappingEventLog (s481 B1 LOG-IDS).
 *
 * An `fs_` row keeps its id, source, line, confidence, tier and funnel fields; its name,
 * brand, grams and kcal are written as null. The RESPONSE is unchanged: the phone still
 * gets the food's name and numbers for this request. Other rows are written whole.
 *
 * Harness: route.user-hash.test.ts's (itself route.stream.test.ts's).
 */

import { NextRequest } from 'next/server';
import { POST } from './route';
import { decodeSseFrames, type ParseStreamFrame } from '@/lib/nlp/parse-stream';

const mockGetUser = jest.fn();
jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ auth: { getUser: (...a: unknown[]) => mockGetUser(...a) } })),
}));

// `$transaction` (the reservation's interactive form) hands the callback a `tx` that shares
// `nlpRequestLog`'s mocks, so the count/create assertions below read the same functions.
jest.mock('@/lib/db', () => {
  const nlpRequestLog = { count: jest.fn(), create: jest.fn(), delete: jest.fn(), deleteMany: jest.fn(async () => ({ count: 0 })) };
  return {
    prisma: {
      nlpRequestLog,
      $transaction: jest.fn(async (fn: (tx: unknown) => unknown) =>
        fn({ nlpRequestLog, $executeRaw: jest.fn(async () => 0) })),
      mappingEventLog: { createMany: jest.fn() },
      segmentationCache: {
        findUnique: jest.fn(),
        update: jest.fn(),
        upsert: jest.fn(),
        deleteMany: jest.fn(),
      },
    },
  };
});

jest.mock('@/lib/ai/structured-client', () => ({
  callStructuredLlm: jest.fn(),
}));

// The segmenter seams, so the `segmenter` pins can drive each branch; the item-form and
// short-line tests above them never reach either module.
jest.mock('@/lib/nlp/segmentation-cache', () => ({
  lookupSegmentationCache: jest.fn(),
  writeSegmentationCache: jest.fn(),
}));

jest.mock('@/lib/nlp/ai-segmenter', () => ({
  segmentTextWithAi: jest.fn(),
}));

jest.mock('@/lib/mapping/map-ingredient-with-fallback', () => ({
  mapIngredientWithFallback: jest.fn(),
}));

jest.mock('@/lib/nlp/resolve-payload', () => ({
  resolveFoodDetails: jest.fn(),
  isDegenerateNutrition: jest.fn(() => false),
  per100gFromBilledMacros: jest.fn(() => null),
  isPer100gInconsistentWithBilled: jest.fn(() => false),
}));

// INVENTED record: a test fixture is stored content too, so it never copies a real FatSecret food.
const FS_MAPPED = {
  foodId: 'fs_9000001301',
  foodName: 'Zesty Test Bar',
  brandName: 'Acme Test Foods',
  source: 'fatsecret',
  confidence: 0.91,
  grams: 41,
  kcal: 187,
  protein: 9,
  carbs: 23,
  fat: 7,
  servingDescription: '1 bar (41g)',
  servingTier: 'label_count_derived',
};

const OFF_MAPPED = {
  foodId: 'off_0042400265177',
  foodName: 'Cereal',
  brandName: 'Test Mills',
  source: 'early_cache',
  confidence: 0.92,
  grams: 26,
  kcal: 100.1,
  protein: 2,
  carbs: 22,
  fat: 1,
  servingDescription: '1 serving',
  servingTier: 'bare_label_serving',
};

function details(m: typeof FS_MAPPED | typeof OFF_MAPPED) {
  return {
    name: m.foodName,
    brandName: m.brandName,
    source: m.foodId.startsWith('fs_') ? 'fatsecret' : 'openfoodfacts',
    nutritionPer100g: { kcal100: (m.kcal / m.grams) * 100, protein100: 1, carbs100: 1, fat100: 1, fiber100: 0, sugar100: 0, sodium100: 0 },
    servingOptions: [{ label: m.servingDescription, grams: m.grams, isDefault: true }],
  };
}

const DEV_KEY = 'adminAPI_dev_key_bypass';
const LINES = ['one zesty bar', 'a bowl of cereal'];

function devRequest(body: object, query = ''): NextRequest {
  return new NextRequest(`http://localhost:3000/api/nlp/parse${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': DEV_KEY },
    body: JSON.stringify(body),
  });
}

/** Drain a streamed Response into frames, feeding the decoder chunk by chunk as a client would. */
async function readFrames(response: Response): Promise<ParseStreamFrame[]> {
  const body = response.body;
  if (!body) throw new Error('no body');
  const decoder = new TextDecoder();
  const frames: ParseStreamFrame[] = [];
  let buffer = '';
  const reader = body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const decoded = decodeSseFrames(buffer);
    frames.push(...decoded.frames);
    buffer = decoded.rest;
  }
  expect(buffer).toBe('');
  return frames;
}

describe('/api/nlp/parse MappingEventLog: FatSecret ids only', () => {
  const { prisma } = require('@/lib/db');
  const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
  const { resolveFoodDetails } = require('@/lib/nlp/resolve-payload');

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test';
    process.env.DEV_API_KEY = 'adminAPI_dev_key_bypass';
    process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://unit.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'service-role-test';
    delete process.env.MAPPING_EVENT_LOG_ENABLED;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    prisma.mappingEventLog.createMany.mockResolvedValue({ count: 0 });
    prisma.nlpRequestLog.count.mockResolvedValue(0);
    prisma.nlpRequestLog.create.mockResolvedValue({});
    resolveFoodDetails.mockImplementation(async (foodId: string) => details(foodId.startsWith('fs_') ? FS_MAPPED : OFF_MAPPED));
    mapIngredientWithFallback.mockImplementation(async (line: string, opts: { telemetry?: { cacheHit?: string; funnelStage?: string } }) => {
      if (opts?.telemetry) { opts.telemetry.cacheHit = 'early'; opts.telemetry.funnelStage = 'cache_hit'; }
      return line === 'one zesty bar' ? { ...FS_MAPPED } : { ...OFF_MAPPED };
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const rows = () => prisma.mappingEventLog.createMany.mock.calls.flatMap((c: any[]) => c[0].data);
  const rowFor = (line: string) => rows().find((r: any) => r.rawLine === line);

  test('f1: the fs_ row keeps its id and our fields, and writes no name, brand, grams or kcal', async () => {
    const res = await POST(devRequest({ items: LINES }));
    expect(res.status).toBe(200);
    await res.json();
    expect(rows()).toHaveLength(2);
    expect(rowFor('one zesty bar')).toMatchObject({
      rawLine: 'one zesty bar',
      foodId: 'fs_9000001301',
      source: 'fatsecret',
      confidence: 0.91,
      servingTier: 'label_count_derived',
      cacheHit: 'early',
      funnelStage: 'cache_hit',
      userHash: 'dev',
      foodName: null,
      brandName: null,
      grams: null,
      totalKcal: null,
    });
    const payload = JSON.stringify(prisma.mappingEventLog.createMany.mock.calls);
    for (const content of ['Zesty Test Bar', 'Acme Test Foods', '1 bar (41g)', '187']) {
      expect(payload).not.toContain(content);
    }
  });

  test('f2: a non-FatSecret row in the same request is written whole', async () => {
    await (await POST(devRequest({ items: LINES }))).json();
    expect(rowFor('a bowl of cereal')).toMatchObject({
      foodId: 'off_0042400265177', foodName: 'Cereal', brandName: 'Test Mills', grams: 26, totalKcal: 100.1,
    });
  });

  test('f3: the response still carries the FatSecret food whole (the phone needs it now)', async () => {
    const body = await (await POST(devRequest({ items: LINES }))).json();
    const fsItem = body.find((i: any) => i.foodId === 'fs_9000001301');
    expect(fsItem.foodName).toBe('Zesty Test Bar');
    expect(fsItem.brandName).toBe('Acme Test Foods');
    expect(fsItem.grams).toBe(41);
    expect(fsItem.nutrition.calories).toBe(187);
    expect(fsItem.source).toBe('fatsecret');
  });

  test('f4: the streamed wire writes the same redacted row', async () => {
    const res = await POST(devRequest({ items: LINES }, '?stream=1'));
    expect(res.status).toBe(200);
    await readFrames(res);
    expect(rows()).toHaveLength(2);
    expect(rowFor('one zesty bar')).toMatchObject({ foodId: 'fs_9000001301', foodName: null, brandName: null, grams: null, totalKcal: null });
    expect(rowFor('a bowl of cereal')).toMatchObject({ foodName: 'Cereal', grams: 26, totalKcal: 100.1 });
  });
});
