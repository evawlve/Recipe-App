/**
 * /api/nlp/parse - a Spanish `X con Y` item the segmenter kept whole reaches the mapper as two foods (s476 S2-CON).
 *
 * The SHIPPED route layer with the mapper mocked: it records every rawText and normalizedForm it is called with. The
 * pass runs on the SegmentationCache-hit AND the fresh-LLM path, and the cache upsert keeps the UNSPLIT answer.
 */

import { NextRequest } from 'next/server';
import { POST } from './route';
import { SEG_PARSER_VERSION } from '@/lib/nlp/ai-segmenter';
import { MAX_SEGMENTED_ITEMS } from '@/lib/nlp/parse-bounds';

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

describe('/api/nlp/parse Spanish con split', () => {
  const { prisma } = require('@/lib/db');
  const { callStructuredLlm } = require('@/lib/ai/structured-client');
  const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
  const { logger } = require('@/lib/logger');
  let spies: jest.SpyInstance[] = [];
  let infoSpy: jest.SpyInstance;

  const mapped = (): Array<[string, string | undefined]> =>
    mapIngredientWithFallback.mock.calls.map((c: unknown[]) => [c[0] as string, (c[1] as { normalizedForm?: string }).normalizedForm]);
  const splitLogs = () => infoSpy.mock.calls.filter((c: unknown[]) => c[0] === 'nlp_parse.spanish_con_split');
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

  test('fresh LLM: "dos huevos con chorizo" kept at one item reaches the mapper as two, and the cache keeps ONE', async () => {
    const split = [seg('dos huevos con chorizo', 'huevos con chorizo')];
    llmReturns(split);
    const response = await POST(parseRequest({ text: 'dos huevos con chorizo' }));
    expect(response.status).toBe(200);
    expect(mapped()).toEqual([['dos huevos', undefined], ['chorizo', undefined]]);
    expect(prisma.segmentationCache.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { lineKey_parserVersion: { lineKey: 'dos huevos con chorizo', parserVersion: SEG_PARSER_VERSION } },
        create: expect.objectContaining({ segmentsJson: split }),
      }),
    );
    expect(splitLogs()).toHaveLength(1);
  });

  test('SegmentationCache HIT: "pan con mantequilla" splits the same way, with no LLM call', async () => {
    prisma.segmentationCache.findUnique.mockResolvedValue({
      lineKey: 'pan con mantequilla',
      parserVersion: SEG_PARSER_VERSION,
      segmentsJson: [seg('pan con mantequilla')],
      hitCount: 2,
    });
    const response = await POST(parseRequest({ text: 'pan con mantequilla' }));
    expect(response.status).toBe(200);
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapped()).toEqual([['pan', undefined], ['mantequilla', undefined]]);
  });

  test('a kept dish name the segmenter returned stays one item (y still split by the segmenter)', async () => {
    llmReturns([seg('una taza de arroz con pollo', 'arroz con pollo'), seg('frijoles')]);
    await POST(parseRequest({ text: 'una taza de arroz con pollo y frijoles' }));
    expect(mapped()).toEqual([['una taza de arroz con pollo', 'arroz con pollo'], ['frijoles', 'frijoles']]);
    expect(splitLogs()).toHaveLength(0);
  });

  test('the split is re-capped at MAX_SEGMENTED_ITEMS: 30 split items reach the mapper as 30, not 60 (review H1)', async () => {
    llmReturns(Array.from({ length: MAX_SEGMENTED_ITEMS }, (_, i) => seg(`huevo ${i} con jamon`)));
    await POST(parseRequest({ text: 'huevos con jamon' }));
    expect(mapIngredientWithFallback).toHaveBeenCalledTimes(MAX_SEGMENTED_ITEMS);
    expect(mapped().slice(0, 2)).toEqual([['huevo 0', undefined], ['jamon', undefined]]);
  });

  test('a kept short line never reaches the segmenter at all (fast path unchanged)', async () => {
    await POST(parseRequest({ text: 'cafe con leche' }));
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapped()).toEqual([['cafe con leche', undefined]]);
  });
});
