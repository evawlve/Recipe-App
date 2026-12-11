/**
 * /api/nlp/parse - a bare topping split off a `con` / `with` line reaches the mapper with a topping weight (s490 TOPPING-PORTION):
 * SegmentationCache-hit AND fresh-AI paths; the single-item fast path and item-form input keep the typed words.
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
const seg = (rawText: string, normalizedForm = ''): Seg => ({ rawText, mealType: 'breakfast', brand: '', normalizedForm });

const CUERNITO = {
  text: 'un cuernito con jamon y queso',
  split: [seg('un cuernito', 'cuernito'), seg('jamon', 'jamon'), seg('queso', 'queso')],
  expected: [['un cuernito', 'cuernito'], ['30 g jamon', 'jamon'], ['queso', 'queso']],
};
// s490 TOPPING-CON-ITEM: the live segmenter's split of the same line can keep each connector on its part (deploy 86).
const CUERNITO_KEPT_CON = {
  text: 'un cuernito con jamon y queso',
  split: [seg('un cuernito', 'cuernito'), seg('con jamon', 'jamon'), seg('y queso', 'queso')],
  expected: [['un cuernito', 'cuernito'], ['30 g jamon', 'jamon'], ['y queso', 'queso']],
};
const POZOLE = {
  text: 'un plato de pozole con tostadas y aguacate',
  split: [seg('un plato de pozole', 'pozole'), seg('tostadas', 'tostadas'), seg('aguacate', 'avocado')],
  expected: [['un plato de pozole', 'pozole'], ['tostadas', 'tostadas'], ['35 g aguacate', 'avocado']],
};
const AMOUNT = {
  text: 'huevos con 2 rebanadas de jamon',
  split: [seg('huevos', 'eggs'), seg('2 rebanadas de jamon', 'ham')],
  expected: [['huevos', 'eggs'], ['2 rebanadas de jamon', 'ham']],
};

function parseRequest(body: object): NextRequest {
  return new NextRequest('http://localhost:3000/api/nlp/parse', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': 'adminAPI_dev_key_bypass',
    },
    body: JSON.stringify(body),
  });
}

describe('/api/nlp/parse topping portion', () => {
  const { prisma } = require('@/lib/db');
  const { callStructuredLlm } = require('@/lib/ai/structured-client');
  const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
  const { logger } = require('@/lib/logger');
  let spies: jest.SpyInstance[] = [];

  const calls = (): string[][] =>
    mapIngredientWithFallback.mock.calls.map((c: unknown[]) => [c[0] as string, (c[1] as { normalizedForm?: string }).normalizedForm ?? '']);
  const sorted = (x: string[][]) => [...x].sort((a, b) => a[0].localeCompare(b[0]));

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test';
    process.env.DEV_API_KEY = 'adminAPI_dev_key_bypass';
    delete process.env.MAPPING_EVENT_LOG_ENABLED;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    spies = [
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

  describe.each([
    ['cuernito con jamon y queso (ham: 30 g)', CUERNITO],
    ['cuernito con jamon y queso, connectors kept on the parts (ham: 30 g)', CUERNITO_KEPT_CON],
    ['pozole con tostadas y aguacate (avocado: 35 g)', POZOLE],
    ['huevos con 2 rebanadas de jamon (control: the amount stays)', AMOUNT],
  ])('%s', (_label, c) => {
    test('SegmentationCache HIT: the mapper reads the expected lines and forms', async () => {
      prisma.segmentationCache.findUnique.mockResolvedValue({
        lineKey: c.text, parserVersion: SEG_PARSER_VERSION, segmentsJson: c.split, hitCount: 3,
      });
      const response = await POST(parseRequest({ text: c.text }));
      expect(response.status).toBe(200);
      expect(callStructuredLlm).not.toHaveBeenCalled();
      expect(sorted(calls())).toEqual(sorted(c.expected));
    });

    test('fresh LLM: the mapper reads the expected lines, and the cache keeps the typed split', async () => {
      callStructuredLlm.mockResolvedValue({
        status: 'success', content: { items: c.split }, provider: 'openrouter', model: 'openai/gpt-4o-mini',
      });
      const response = await POST(parseRequest({ text: c.text }));
      expect(response.status).toBe(200);
      expect(sorted(calls())).toEqual(sorted(c.expected));
      expect(prisma.segmentationCache.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ create: expect.objectContaining({ segmentsJson: c.split }) }),
      );
    });
  });

  test('the single-item fast path keeps a bare word (no line to read)', async () => {
    const response = await POST(parseRequest({ text: 'jamon' }));
    expect(response.status).toBe(200);
    expect(calls().map(x => x[0])).toEqual(['jamon']);
  });

  test('item-form input keeps the typed words', async () => {
    const response = await POST(parseRequest({ items: ['huevos con', 'jamon'] }));
    expect(response.status).toBe(200);
    expect(sorted(calls()).map(x => x[0])).toEqual(['huevos con', 'jamon']);
  });
});
