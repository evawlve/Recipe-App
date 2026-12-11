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
    expect(mapped()).toEqual([['dos huevos', undefined], ['40 g chorizo', undefined]]); // s490 TOPPING-PORTION: a bare chorizo after con bills 40 g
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
    expect(mapped().slice(0, 2)).toEqual([['huevo 0', undefined], ['30 g jamon', undefined]]); // s490 TOPPING-PORTION
  });

  test('a kept short line never reaches the segmenter at all (fast path unchanged)', async () => {
    await POST(parseRequest({ text: 'cafe con leche' }));
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapped()).toEqual([['cafe con leche', undefined]]);
  });

  // s485 SEG-REJOIN: the segmenter's own cut of a kept name (live, deploy 81) is joined back before the split.
  const rejoinLogs = () => infoSpy.mock.calls.filter((c: unknown[]) => c[0] === 'nlp_parse.spanish_con_rejoin');

  test('fresh LLM: "una taza de avena con leche" cut in two by the segmenter reaches the mapper as ONE item, and the cache keeps the cut', async () => {
    const cut = [seg('una taza de avena', 'oats'), seg('leche', 'milk')];
    llmReturns(cut);
    await POST(parseRequest({ text: 'una taza de avena con leche' }));
    expect(mapped()).toEqual([['una taza de avena con leche', undefined]]);
    expect(prisma.segmentationCache.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ segmentsJson: cut }) }),
    );
    expect(rejoinLogs()).toEqual([['nlp_parse.spanish_con_rejoin', { count: 1 }]]);
    expect(splitLogs()).toHaveLength(0);
  });

  test('SegmentationCache HIT: a cached cut "dos tazas de avena" + "leche" is joined the same way, with no LLM call', async () => {
    prisma.segmentationCache.findUnique.mockResolvedValue({
      lineKey: 'dos tazas de avena con leche',
      parserVersion: SEG_PARSER_VERSION,
      segmentsJson: [seg('dos tazas de avena', 'oats'), seg('leche', 'milk')],
      hitCount: 1,
    });
    await POST(parseRequest({ text: 'Dos tazas de avena con leche.' }));
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapped()).toEqual([['dos tazas de avena con leche', undefined]]);
  });

  test('a cut kept name outside the RE-JOIN members stays two items: "un burrito de frijoles con queso" (portion row first)', async () => {
    llmReturns([seg('un burrito de frijoles', 'bean burrito'), seg('queso', 'cheese')]);
    await POST(parseRequest({ text: 'un burrito de frijoles con queso' }));
    expect(mapped()).toEqual([['un burrito de frijoles', 'bean burrito'], ['queso', 'cheese']]);
    expect(rejoinLogs()).toHaveLength(0);
  });

  // s485 REJOIN-2: a part cut WITH its `con`, and the atole names the staple door confirms (live, deploy 82).
  test('fresh LLM: "dos tazas de avena" + "con leche light" reaches the mapper as ONE item', async () => {
    llmReturns([seg('dos tazas de avena', 'oats'), seg('con leche light', 'light milk')]);
    await POST(parseRequest({ text: 'dos tazas de avena con leche light' }));
    expect(mapped()).toEqual([['dos tazas de avena con leche light', undefined]]);
    expect(rejoinLogs()).toEqual([['nlp_parse.spanish_con_rejoin', { count: 1 }]]);
  });

  test('fresh LLM: "dos atoles" + "leche de soya" reaches the mapper as ONE item', async () => {
    llmReturns([seg('dos atoles', 'atole'), seg('leche de soya', 'soy milk')]);
    await POST(parseRequest({ text: 'dos atoles con leche de soya' }));
    expect(mapped()).toEqual([['dos atoles con leche de soya', undefined]]);
    expect(rejoinLogs()).toEqual([['nlp_parse.spanish_con_rejoin', { count: 1 }]]);
  });

  test('an atole tail the door does not name stays two items: "un atole" + "leche de vainilla"', async () => {
    llmReturns([seg('un atole', 'atole'), seg('leche de vainilla', 'vanilla milk')]);
    await POST(parseRequest({ text: 'un atole con leche de vainilla' }));
    expect(mapped()).toEqual([['un atole', 'atole'], ['leche de vainilla', 'vanilla milk']]);
    expect(rejoinLogs()).toHaveLength(0);
  });

  test('a cut that names no kept dish stays two items: "dos galletas de avena con leche" (cookies and a glass of milk)', async () => {
    llmReturns([seg('dos galletas de avena', 'oat cookies'), seg('leche', 'milk')]);
    await POST(parseRequest({ text: 'dos galletas de avena con leche' }));
    expect(mapped()).toEqual([['dos galletas de avena', 'oat cookies'], ['leche', 'milk']]);
    expect(rejoinLogs()).toHaveLength(0);
  });
});
