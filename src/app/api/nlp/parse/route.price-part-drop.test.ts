/**
 * /api/nlp/parse - a price the segmenter cut off as its own item (`20 pesos`) never reaches the mapper (s490 PRICE-ITEM).
 *
 * The SHIPPED route layer with the mapper mocked: it records every rawText and normalizedForm it is called with. The
 * pass runs on the SegmentationCache-hit AND the fresh-LLM path, before the stream's `segments` frame, and the cache
 * upsert keeps the UNDROPPED answer. Items are invented; no record is read.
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

describe('/api/nlp/parse price part drop (s490 PRICE-ITEM)', () => {
  const { prisma } = require('@/lib/db');
  const { callStructuredLlm } = require('@/lib/ai/structured-client');
  const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
  const { logger } = require('@/lib/logger');
  let spies: jest.SpyInstance[] = [];
  let infoSpy: jest.SpyInstance;

  const mapped = (): Array<[string, string | undefined]> =>
    mapIngredientWithFallback.mock.calls.map((c: unknown[]) => [c[0] as string, (c[1] as { normalizedForm?: string }).normalizedForm]);
  const dropLogs = () => infoSpy.mock.calls.filter((c: unknown[]) => c[0] === 'nlp_parse.price_part_drop');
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

  test('fresh LLM: "una coca de 600 de 20 pesos" cut as coca + price reaches the mapper as the coca alone; the cache keeps both', async () => {
    const split = [seg('una coca de 600', 'coca de 600'), seg('20 pesos', '20 pesos')];
    llmReturns(split);
    const response = await POST(parseRequest({ text: 'una coca de 600 de 20 pesos' }));
    expect(response.status).toBe(200);
    expect(mapped()).toEqual([['una coca de 600', 'coca de 600']]);
    expect(prisma.segmentationCache.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { lineKey_parserVersion: { lineKey: 'una coca de 600 de 20 pesos', parserVersion: SEG_PARSER_VERSION } },
        create: expect.objectContaining({ segmentsJson: split }),
      }),
    );
    expect(dropLogs()).toEqual([['nlp_parse.price_part_drop', { count: 1 }]]);
  });

  test('SegmentationCache HIT: a cached price item is dropped too (no LLM call)', async () => {
    prisma.segmentationCache.findUnique.mockResolvedValue({
      lineKey: 'una coca de 2 litros de 35 pesos',
      parserVersion: SEG_PARSER_VERSION,
      segmentsJson: [seg('una coca de 2 litros', 'coca'), seg('35 pesos', 'grilled meat')],
      hitCount: 2,
    });
    const response = await POST(parseRequest({ text: 'una coca de 2 litros de 35 pesos' }));
    expect(response.status).toBe(200);
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapped()).toEqual([['una coca de 2 litros', 'coca']]);
  });

  test('?stream=1: the drop runs BEFORE the segments frame, so no card is dealt for the price', async () => {
    llmReturns([seg('una coca de 600', 'coca de 600'), seg('20 pesos', '20 pesos')]);
    const res = await POST(parseRequest({ text: 'una coca de 600 de 20 pesos', stream: true }));
    const frames: ParseStreamFrame[] = decodeSseFrames(await res.text()).frames;
    expect(frames.map(f => f.type)).toEqual(['segments', 'item', 'done']);
    const segments = frames[0] as Extract<ParseStreamFrame, { type: 'segments' }>;
    expect(segments.items.map(i => i.rawText)).toEqual(['una coca de 600']);
  });

  test('a food holding its price is mapped as the segmenter returned it; a line of prices alone reaches no mapper (s490 PRICES-ONLY)', async () => {
    llmReturns([seg('tacos de 20 pesos', 'tacos'), seg('una coca', 'coca')]);
    await POST(parseRequest({ text: 'tacos de 20 pesos y una coca' }));
    llmReturns([seg('20 pesos', '20 pesos'), seg('30 pesos', '30 pesos')]);
    await POST(parseRequest({ text: '20 pesos y 30 pesos' }));
    expect(mapped()).toEqual([['tacos de 20 pesos', 'tacos'], ['una coca', 'coca']]);
    expect(dropLogs()).toHaveLength(0);
  });

  // s490 PRICES-ONLY: an item that is only a price never reaches the mapper on any path; it comes back unresolved.
  const unresolved = (body: Array<Record<string, unknown>>) =>
    body.map(i => [i.rawText, i.foodId ?? null, i.grams, i.matchConfidence, i.funnelStage, i.dropReason]);

  test('a line of prices alone (fresh LLM): nothing is mapped, each price comes back unresolved, MEL says why', async () => {
    llmReturns([seg('20 pesos', 'grilled meat'), seg('30 pesos', '30 pesos')]);
    const response = await POST(parseRequest({ text: '20 pesos y 30 pesos' }));
    expect(response.status).toBe(200);
    expect(mapped()).toEqual([]);
    expect(unresolved(await response.json())).toEqual([
      ['20 pesos', null, 0, 0, 'no_match', 'no_match:price_only'],
      ['30 pesos', null, 0, 0, 'no_match', 'no_match:price_only'],
    ]);
    const rows = prisma.mappingEventLog.createMany.mock.calls[0][0].data;
    expect(rows.map((r: Record<string, unknown>) => [r.rawLine, r.foodId, r.funnelStage, r.dropReason])).toEqual([
      ['20 pesos', null, 'no_match', 'no_match:price_only'],
      ['30 pesos', null, 'no_match', 'no_match:price_only'],
    ]);
  });

  test('the short-line fast path: a price alone is never mapped; a food with a number or a price is', async () => {
    for (const text of ['35 pesos', 'de 20 pesos', '$35', 'son 40 pesos', '20 tacos', 'tacos de 20 pesos', '2 pesos de queso']) {
      await POST(parseRequest({ text }));
    }
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapped().map(m => m[0])).toEqual(['20 tacos', 'tacos de 20 pesos', '2 pesos de queso']);
  });

  test('a client items[] list: the price entry comes back unresolved, the food is mapped', async () => {
    const response = await POST(parseRequest({ items: ['una coca', '20 pesos'] }));
    expect(mapped()).toEqual([['una coca', undefined]]);
    expect(unresolved(await response.json())[1]).toEqual(['20 pesos', null, 0, 0, 'no_match', 'no_match:price_only']);
  });
});
