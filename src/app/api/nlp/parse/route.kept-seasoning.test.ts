/**
 * /api/nlp/parse - s490 CON-SEASONING-KEPT: `mango con chile` reaches the MAPPER as `mango` with no segmenter form; the wire
 * keeps the typed line. Dishes, branded items and other con lines reach the mapper as before. Owner: src/lib/nlp/kept-seasoning.ts.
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

type Seg = { rawText: string; mealType: string; brand: string; normalizedForm: string };
const seg = (rawText: string, normalizedForm = rawText, brand = ''): Seg => ({ rawText, mealType: 'snack', brand, normalizedForm });

function parseRequest(body: object): NextRequest {
  return new NextRequest('http://localhost:3000/api/nlp/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'adminAPI_dev_key_bypass' },
    body: JSON.stringify(body),
  });
}

describe('/api/nlp/parse kept seasoning: the mapper reads the fruit, the wire keeps the line', () => {
  const { prisma } = require('@/lib/db');
  const { callStructuredLlm } = require('@/lib/ai/structured-client');
  const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
  const { logger } = require('@/lib/logger');
  let spies: jest.SpyInstance[] = [];
  let infoSpy: jest.SpyInstance;

  const mapped = (): Array<[string, string | undefined]> =>
    mapIngredientWithFallback.mock.calls.map((c: unknown[]) => [c[0] as string, (c[1] as { normalizedForm?: string }).normalizedForm]);
  const keptLogs = () => infoSpy.mock.calls.filter((c: unknown[]) => c[0] === 'nlp_parse.kept_seasoning');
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
      jest.spyOn(logger, 'audit').mockImplementation(() => undefined),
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
    ['mango con chile', 'mango con chile', 'mango'],
    ['una pera con chile', 'pear with chili', 'una pera'],
    ['pepino con chile', 'cucumber with chili', 'pepino'],
    ['jícama con tajín', 'jicama con tajin', 'jícama'],
  ])('segmented %s (form %s): the mapper reads %s and no form; the wire keeps the line', async (text, form, head) => {
    llmReturns([seg(text, form)]);
    const response = await POST(parseRequest({ text }));
    expect(response.status).toBe(200);
    expect(mapped()).toEqual([[head, undefined]]);
    expect(keptLogs()).toHaveLength(1);
    const body = await response.json();
    expect(body.map((i: { rawText: string }) => i.rawText)).toEqual([text]);
  });

  test('the segmenter cut `y limon` off `pepinos con chile y limon`: the kept part reaches the mapper as the cucumbers', async () => {
    llmReturns([seg('pepinos con chile', 'pepinos con chile'), seg('y limón', 'limon')]);
    const response = await POST(parseRequest({ text: 'pepinos con chile y limón' }));
    expect(response.status).toBe(200);
    expect(mapped()).toEqual([['pepinos', undefined]]);
  });

  test.each([
    ['chile con carne', [seg('chile con carne', 'chili con carne')], ['chile con carne']],
    ['cacahuates con chile', [seg('cacahuates con chile')], ['cacahuates con chile']],
    ['huevos con chile', [seg('huevos con chile', 'eggs with chili')], ['huevos con chile']],
    ['fruta con chamoy', [seg('fruta con chamoy')], ['fruta', 'chamoy']],
  ])('%s reaches the mapper as before', async (text, segs, want) => {
    llmReturns(segs);
    const response = await POST(parseRequest({ text }));
    expect(response.status).toBe(200);
    expect(mapped().map(m => m[0])).toEqual(want);
    expect(keptLogs()).toHaveLength(0);
  });

  test('a branded item keeps its words and its form', async () => {
    const response = await POST(parseRequest({ items: [{ rawText: 'mango con chile', brand: 'mazapan', normalizedForm: 'mango con chile' }] }));
    expect(response.status).toBe(200);
    expect(mapped()).toEqual([['mango con chile', 'mango con chile']]);
    expect(keptLogs()).toHaveLength(0);
  });

  test('item-form input: the same head, no form', async () => {
    const response = await POST(parseRequest({ items: [{ rawText: 'mango con tajín', normalizedForm: 'mango con tajin' }] }));
    expect(response.status).toBe(200);
    expect(mapped()).toEqual([['mango', undefined]]);
  });
});
