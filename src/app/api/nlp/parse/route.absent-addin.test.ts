/**
 * /api/nlp/parse - s483 WITHOUT-ADDIN: an add-in absent from a brewed drink or oats (`a latte without sugar`) is cut from
 * the MAPPER's line and from the segmenter's normalizedForm; the response keeps the typed line. Controls reach the mapper as typed.
 */

import { NextRequest } from 'next/server';
import { POST } from './route';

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

function parseRequest(body: object): NextRequest {
  return new NextRequest('http://localhost:3000/api/nlp/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'adminAPI_dev_key_bypass' },
    body: JSON.stringify(body),
  });
}

describe('/api/nlp/parse absent add-in: the mapper reads the head, the wire keeps the line', () => {
  const { prisma } = require('@/lib/db');
  const { callStructuredLlm } = require('@/lib/ai/structured-client');
  const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
  const { logger } = require('@/lib/logger');
  let spies: jest.SpyInstance[] = [];
  let audit: jest.SpyInstance;

  const mapperCalls = (): string[] => mapIngredientWithFallback.mock.calls.map((c: unknown[]) => c[0] as string);
  const mapperForms = (): Array<string | undefined> => mapIngredientWithFallback.mock.calls.map((c: unknown[]) => (c[1] as { normalizedForm?: string }).normalizedForm);

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test';
    process.env.DEV_API_KEY = 'adminAPI_dev_key_bypass';
    delete process.env.MAPPING_EVENT_LOG_ENABLED;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    audit = jest.spyOn(logger, 'audit').mockImplementation(() => undefined);
    spies = [
      audit,
      jest.spyOn(logger, 'info').mockImplementation(() => undefined),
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

  test.each([
    ['a latte without sugar', 'a latte'],
    ['black coffee no sugar', 'black coffee'],
    ['coffee no cream', 'coffee'],
    ['oatmeal without sugar', 'oatmeal'],
  ])('%s -> mapper reads %s; the wire keeps the typed line', async (text, head) => {
    const response = await POST(parseRequest({ text }));
    expect(response.status).toBe(200);
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapperCalls()).toEqual([head]);
    const body = await response.json();
    expect(body.map((i: { rawText: string }) => i.rawText)).toEqual([text]);
  });

  test('a segmented item: the line and the segmenter form both lose the clause', async () => {
    const response = await POST(parseRequest({ items: [{ rawText: 'coffee no sugar', normalizedForm: 'coffee no sugar' }] }));
    expect(response.status).toBe(200);
    expect(mapperCalls()).toEqual(['coffee']);
    expect(mapperForms()).toEqual(['coffee']);
    const body = await response.json();
    expect(body[0].rawText).toBe('coffee no sugar');
  });

  test.each([
    ['product claim', 'a coke without sugar'],
    ['iced head', 'iced coffee no sugar'],
    ['spanish line', 'café sin azúcar'],
    ['product name', 'coffee mate no sugar'],
  ])('%s: %s reaches the mapper as typed', async (_name, text) => {
    const response = await POST(parseRequest({ text }));
    expect(response.status).toBe(200);
    expect(mapperCalls()).toEqual([text]);
  });

  test('a segmented item with no clause keeps its form', async () => {
    const response = await POST(parseRequest({ items: [{ rawText: 'a latte', normalizedForm: 'latte' }] }));
    expect(response.status).toBe(200);
    expect(mapperCalls()).toEqual(['a latte']);
    expect(mapperForms()).toEqual(['latte']);
  });
});
