/**
 * /api/nlp/parse - a Spanish amount said after the food folds into it (s483 SEG-ES-AMOUNT), on the SHIPPED route layer with
 * the mapper mocked. The fold runs BEFORE the stream's `segments` frame, so the app never deals a card for `un vaso` that
 * is then withdrawn; the SegmentationCache keeps the unfolded split. Items are invented; no record is read.
 */

import { NextRequest } from 'next/server';
import { POST } from './route';
import { SEG_PARSER_VERSION } from '@/lib/nlp/ai-segmenter';
import { decodeSseFrames, type ParseStreamFrame } from '@/lib/nlp/parse-stream';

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
const seg = (rawText: string, normalizedForm = rawText): Seg => ({ rawText, mealType: 'breakfast', brand: '', normalizedForm });

function parseRequest(body: object): NextRequest {
  return new NextRequest('http://localhost:3000/api/nlp/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'adminAPI_dev_key_bypass' },
    body: JSON.stringify(body),
  });
}

describe('/api/nlp/parse Spanish trailing amount fold', () => {
  const { prisma } = require('@/lib/db');
  const { callStructuredLlm } = require('@/lib/ai/structured-client');
  const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
  const { logger } = require('@/lib/logger');
  let spies: jest.SpyInstance[] = [];
  let infoSpy: jest.SpyInstance;

  const mapped = (): Array<[string, string | undefined]> =>
    mapIngredientWithFallback.mock.calls.map((c: unknown[]) => [c[0] as string, (c[1] as { normalizedForm?: string }).normalizedForm]);
  const foldLogs = () => infoSpy.mock.calls.filter((c: unknown[]) => c[0] === 'nlp_parse.trailing_quantity_fold');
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

  test('fresh LLM, shape A: "leche, un vaso" maps ONE item, the cache keeps the split', async () => {
    const split = [seg('leche', 'milk'), seg('un vaso', 'glass')];
    llmReturns(split);
    const response = await POST(parseRequest({ text: 'leche, un vaso' }));
    expect(response.status).toBe(200);
    expect(mapped()).toEqual([['1 vaso de leche', 'milk']]);
    expect(prisma.segmentationCache.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { lineKey_parserVersion: { lineKey: 'leche, un vaso', parserVersion: SEG_PARSER_VERSION } },
        create: expect.objectContaining({ segmentsJson: split }),
      }),
    );
    expect(foldLogs()).toEqual([['nlp_parse.trailing_quantity_fold', { count: 1, kinds: ['segment'] }]]);
  });

  test('?stream=1: the fold runs BEFORE the segments frame - one dealt card, one item frame', async () => {
    llmReturns([seg('leche', 'milk'), seg('un vaso', 'glass')]);
    const res = await POST(parseRequest({ text: 'leche, un vaso', stream: true }));
    const frames: ParseStreamFrame[] = decodeSseFrames(await res.text()).frames;
    expect(frames.map(f => f.type)).toEqual(['segments', 'item', 'done']);
    const segments = frames[0] as Extract<ParseStreamFrame, { type: 'segments' }>;
    expect(segments.items.map(i => i.rawText)).toEqual(['1 vaso de leche']);
  });

  test('SegmentationCache HIT, shape C: "arroz, como una taza" maps the rice with its cup (no LLM call)', async () => {
    prisma.segmentationCache.findUnique.mockResolvedValue({
      lineKey: 'arroz, como una taza', parserVersion: SEG_PARSER_VERSION, segmentsJson: [seg('arroz', 'rice')], hitCount: 2,
    });
    await POST(parseRequest({ text: 'arroz, como una taza' }));
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapped()).toEqual([['1 taza de arroz', 'rice']]);
  });

  test('an English clause on a Spanish line still folds: "pollo, 200 g, y arroz, una taza"', async () => {
    llmReturns([seg('pollo', 'chicken'), seg('200 g', 'grams'), seg('arroz', 'rice'), seg('una taza', 'cup')]);
    await POST(parseRequest({ text: 'pollo, 200 g, y arroz, una taza' }));
    expect(mapped()).toEqual([['200 g of pollo', 'chicken'], ['1 taza de arroz', 'rice']]);
  });

  test('a second food keeps its amount, and English reads as before', async () => {
    llmReturns([seg('leche', 'milk'), seg('un vaso', 'glass')]);
    await POST(parseRequest({ text: 'leche, un vaso de jugo' }));
    llmReturns([seg('milk', 'milk'), seg('a glass', 'glass')]);
    await POST(parseRequest({ text: 'milk, a glass' }));
    expect(mapped()).toEqual([['leche', 'milk'], ['un vaso', 'glass'], ['1 glass of milk', 'milk']]);
  });
});
