/**
 * /api/nlp/parse - `<food> 250 g of <food>`: a merged or shifted segmenter answer reaches the mapper as two foods, each
 * with its own measure (s481 SPLIT-AMOUNT). The SHIPPED route layer with the mapper mocked; the pass runs on the fresh-LLM
 * AND the SegmentationCache-hit path, and the cache upsert keeps the segmenter's own answer.
 */

import { NextRequest } from 'next/server';
import { POST } from './route';
import { SEG_PARSER_VERSION } from '@/lib/nlp/ai-segmenter';

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ auth: { getUser: jest.fn() } })),
}));

jest.mock('@/lib/db', () => ({
  prisma: {
    nlpRequestLog: { count: jest.fn(), create: jest.fn(), deleteMany: jest.fn(async () => ({ count: 0 })) },
    mappingEventLog: { createMany: jest.fn() },
    segmentationCache: {
      findUnique: jest.fn(),
      update: jest.fn(),
      upsert: jest.fn(),
      deleteMany: jest.fn(),
    },
  },
}));

jest.mock('@/lib/ai/structured-client', () => ({
  callStructuredLlm: jest.fn(),
}));

jest.mock('@/lib/mapping/map-ingredient-with-fallback', () => ({
  mapIngredientWithFallback: jest.fn(async () => ({ status: 'no_match' })),
}));

jest.mock('@/lib/nlp/resolve-payload', () => ({
  resolveFoodDetails: jest.fn(),
}));

type Seg = { rawText: string; mealType: string; brand: string; normalizedForm: string };
const seg = (rawText: string, normalizedForm = rawText, brand = ''): Seg => ({ rawText, mealType: 'snacks', brand, normalizedForm });

const LINE = 'two caramel rice cakes three chocolate rice cakes one Oko 000 250 g of mixed berries';
const CAKES = [seg('two caramel rice cakes', 'caramel rice cakes'), seg('three chocolate rice cakes', 'chocolate rice cakes')];

function parseRequest(body: object): NextRequest {
  return new NextRequest('http://localhost:3000/api/nlp/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'adminAPI_dev_key_bypass' },
    body: JSON.stringify(body),
  });
}

describe('/api/nlp/parse amount-of split', () => {
  const { prisma } = require('@/lib/db');
  const { callStructuredLlm } = require('@/lib/ai/structured-client');
  const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
  const { logger } = require('@/lib/logger');
  let spies: jest.SpyInstance[] = [];
  let infoSpy: jest.SpyInstance;

  const mapped = (): Array<[string, string | undefined]> =>
    mapIngredientWithFallback.mock.calls.map((c: unknown[]) => [c[0] as string, (c[1] as { normalizedForm?: string }).normalizedForm]);
  const splitLogs = () => infoSpy.mock.calls.filter((c: unknown[]) => c[0] === 'nlp_parse.amount_of_split');
  const llmReturns = (items: Seg[]) =>
    callStructuredLlm.mockResolvedValue({
      status: 'success',
      content: { items },
      provider: 'openrouter',
      model: 'openai/gpt-4o-mini',
    });

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test';
    process.env.DEV_API_KEY = 'adminAPI_dev_key_bypass';
    delete process.env.MAPPING_EVENT_LOG_ENABLED;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    spies = [
      infoSpy,
      jest.spyOn(console, 'log').mockImplementation(() => undefined),
      jest.spyOn(console, 'warn').mockImplementation(() => undefined),
    ];
    prisma.segmentationCache.findUnique.mockResolvedValue(null);
    prisma.segmentationCache.update.mockResolvedValue({});
    prisma.segmentationCache.upsert.mockResolvedValue({});
    prisma.mappingEventLog.createMany.mockResolvedValue({ count: 0 });
  });

  afterEach(() => {
    for (const s of spies) s.mockRestore();
  });

  test('fresh LLM, merged draw: the mapper gets the Oikos and the berries apart, and the cache keeps the merged answer', async () => {
    const split = [...CAKES, seg('one Oko 000 250 g of mixed berries', 'mixed berries')];
    llmReturns(split);
    const response = await POST(parseRequest({ text: LINE }));
    expect(response.status).toBe(200);
    expect(mapped().slice(2)).toEqual([['one Oko 000', undefined], ['250 g of mixed berries', 'mixed berries']]);
    expect(mapIngredientWithFallback).toHaveBeenCalledTimes(4);
    expect(prisma.segmentationCache.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { lineKey_parserVersion: { lineKey: LINE.toLowerCase(), parserVersion: SEG_PARSER_VERSION } },
        create: expect.objectContaining({ segmentsJson: split }),
      }),
    );
    expect(splitLogs()).toEqual([['nlp_parse.amount_of_split', { count: 1, kinds: ['merge'] }]]);
  });

  test('SegmentationCache HIT, shifted draw: 250 g moves to the berries, with no LLM call', async () => {
    prisma.segmentationCache.findUnique.mockResolvedValue({
      lineKey: LINE.toLowerCase(),
      parserVersion: SEG_PARSER_VERSION,
      segmentsJson: [...CAKES, seg('one Oko 000 250 g', 'Oko 000', 'Oko'), seg('mixed berries')],
      hitCount: 1,
    });
    const response = await POST(parseRequest({ text: LINE }));
    expect(response.status).toBe(200);
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapped().slice(2)).toEqual([['one Oko 000', 'Oko 000'], ['250 g of mixed berries', 'mixed berries']]);
    expect(splitLogs()).toEqual([['nlp_parse.amount_of_split', { count: 1, kinds: ['shift'] }]]);
  });

  test('a right split reaches the mapper unchanged and logs nothing', async () => {
    llmReturns([...CAKES, seg('one Oko 000', 'Oko 000', 'Oko'), seg('250 g of mixed berries', 'mixed berries')]);
    await POST(parseRequest({ text: LINE }));
    expect(mapped().slice(2)).toEqual([['one Oko 000', 'Oko 000'], ['250 g of mixed berries', 'mixed berries']]);
    expect(splitLogs()).toHaveLength(0);
  });

  test('a short line never reaches the segmenter or this pass (fast path unchanged)', async () => {
    await POST(parseRequest({ text: 'oko 000 250 g of berries' }));
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapped()).toEqual([['oko 000 250 g of berries', undefined]]);
    expect(splitLogs()).toHaveLength(0);
  });
});
