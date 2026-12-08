/**
 * /api/nlp/parse - s483 DIM-HINT: a segmented item whose own words the parser's Spanish diminutive fold rewrites reaches the
 * mapper with NO segmenter normalizedForm, as the same words typed alone do. Measured live (seat-dimhint, build
 * 9fjmkzetUTP3PxhkMv9im): the form keeps the diminutive (`sopita de fideo` -> dry noodles) or mistranslates it (`pancito` ->
 * pancake), and the mapper prefers the form to the parser's folded name. A brand line, an English line, a bare `tortillitas`
 * (not a Spanish line; `tres tortillitas` is, s483 TORTILLITA) and a base-word item keep their form.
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
const seg = (rawText: string, normalizedForm: string): Seg => ({ rawText, mealType: 'breakfast', brand: '', normalizedForm });

function parseRequest(body: object): NextRequest {
  return new NextRequest('http://localhost:3000/api/nlp/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'adminAPI_dev_key_bypass' },
    body: JSON.stringify(body),
  });
}

describe('/api/nlp/parse DIM-HINT: a folded diminutive item reaches the mapper with no segmenter form', () => {
  const { prisma } = require('@/lib/db');
  const { callStructuredLlm } = require('@/lib/ai/structured-client');
  const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
  const { logger } = require('@/lib/logger');
  let spies: jest.SpyInstance[] = [];

  const mapperCalls = (): Array<[string, string | undefined]> =>
    mapIngredientWithFallback.mock.calls.map((c: unknown[]) => [c[0] as string, (c[1] as { normalizedForm?: string }).normalizedForm]);
  const llmReturns = (items: Seg[]) =>
    callStructuredLlm.mockResolvedValue({ status: 'success', content: { items }, provider: 'openrouter', model: 'openai/gpt-4o-mini' });

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test';
    process.env.DEV_API_KEY = 'adminAPI_dev_key_bypass';
    delete process.env.MAPPING_EVENT_LOG_ENABLED;
  });

  beforeEach(() => {
    jest.clearAllMocks();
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
  });

  afterEach(() => {
    for (const s of spies) s.mockRestore();
  });

  test.each([
    ['una sopita de fideo', 'sopita de fideo'],
    ['un pancito', 'pancake'],
    ['unos frijolitos', 'frijolitos'],
    ['un caldito de pollo', 'caldito de pollo'],
    ['cene una sopita de fideo', 'sopita de fideo'],
    ['tres tortillitas', 'tortillitas'],
  ])('item %s with form %s: the mapper gets no form', async (rawText, normalizedForm) => {
    const response = await POST(parseRequest({ items: [{ rawText, normalizedForm }] }));
    expect(response.status).toBe(200);
    expect(mapperCalls()).toEqual([[rawText, undefined]]);
    const body = await response.json();
    expect(body[0].rawText).toBe(rawText);
  });

  test.each([
    ['base word', 'una sopa de fideo', 'sopa de fideo'],
    ['brand line', 'un cafecito nescafe', 'cafecito nescafe'],
    ['not a Spanish line (an English word beside the diminutive)', 'tres tortillitas with butter', 'tortillitas with butter'],
    ['no marker', 'cafecito', 'cafecito'],
    ['English', 'two scrambled eggs', 'scrambled eggs'],
    ['unlisted diminutive', 'unas papitas', 'papitas'],
    ['a measure-only fold', 'una tacita de chocolate', 'hot chocolate'],
    ['a measure and a food fold (r2)', 'un sobrecito de cafecito', 'instant coffee'],
    ['a word the parser leaves unfolded (r2)', 'un pancito.', 'bread'],
  ])('%s: %s keeps its form', async (_name, rawText, normalizedForm) => {
    const response = await POST(parseRequest({ items: [{ rawText, normalizedForm }] }));
    expect(response.status).toBe(200);
    expect(mapperCalls()).toEqual([[rawText, normalizedForm]]);
  });

  test('the segmenter brand still reaches the mapper when the form is dropped (r2)', async () => {
    const response = await POST(parseRequest({ items: [{ rawText: 'una cervecita tecate', normalizedForm: 'tecate', brand: 'Tecate' }] }));
    expect(response.status).toBe(200);
    const [line, options] = mapIngredientWithFallback.mock.calls[0] as [string, { normalizedForm?: string; brand?: string }];
    expect([line, options.normalizedForm, options.brand]).toEqual(['una cervecita tecate', undefined, 'Tecate']);
  });

  test('a `y` line through the segmenter: only the diminutive items lose the form', async () => {
    llmReturns([seg('un cafecito', 'cafecito'), seg('un pancito', 'pancake'), seg('dos huevos', 'huevos')]);
    const response = await POST(parseRequest({ text: 'un cafecito y un pancito y dos huevos' }));
    expect(response.status).toBe(200);
    expect(callStructuredLlm).toHaveBeenCalledTimes(1);
    expect(mapperCalls()).toEqual([['un cafecito', undefined], ['un pancito', undefined], ['dos huevos', 'huevos']]);
  });

  test('an English line through the segmenter keeps every form', async () => {
    llmReturns([seg('a coffee', 'coffee'), seg('two slices of toast', 'toast')]);
    const response = await POST(parseRequest({ text: 'a coffee and two slices of toast' }));
    expect(response.status).toBe(200);
    expect(mapperCalls()).toEqual([['a coffee', 'coffee'], ['two slices of toast', 'toast']]);
  });
});
