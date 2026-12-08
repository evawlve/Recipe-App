/**
 * /api/nlp/parse - a Spanish seasoning part (`con tajin`, `chile y limon`) never reaches the mapper (s483 SEASON-DROP-ES).
 *
 * The SHIPPED route layer with the mapper mocked: it records every rawText and normalizedForm it is called with. The
 * pass runs on the SegmentationCache-hit AND the fresh-LLM path, and the cache upsert keeps the UNDROPPED answer.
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

describe('/api/nlp/parse Spanish seasoning part drop', () => {
  const { prisma } = require('@/lib/db');
  const { callStructuredLlm } = require('@/lib/ai/structured-client');
  const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
  const { logger } = require('@/lib/logger');
  let spies: jest.SpyInstance[] = [];
  let infoSpy: jest.SpyInstance;

  const mapped = (): Array<[string, string | undefined]> =>
    mapIngredientWithFallback.mock.calls.map((c: unknown[]) => [c[0] as string, (c[1] as { normalizedForm?: string }).normalizedForm]);
  const dropLogs = () => infoSpy.mock.calls.filter((c: unknown[]) => c[0] === 'nlp_parse.seasoning_part_drop');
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

  test('fresh LLM: "un mango con tajin" cut by the segmenter reaches the mapper as the mango alone; the cache keeps both', async () => {
    const split = [seg('un mango', 'mango'), seg('con tajin', 'tajin')];
    llmReturns(split);
    const response = await POST(parseRequest({ text: 'un mango con tajin' }));
    expect(response.status).toBe(200);
    expect(mapped()).toEqual([['un mango', 'mango']]);
    expect(prisma.segmentationCache.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { lineKey_parserVersion: { lineKey: 'un mango con tajin', parserVersion: SEG_PARSER_VERSION } },
        create: expect.objectContaining({ segmentsJson: split }),
      }),
    );
    expect(dropLogs()).toEqual([['nlp_parse.seasoning_part_drop', { count: 1 }]]);
  });

  test('SegmentationCache HIT: the con split cuts "chile y limon" off the papitas, and the drop removes it (no LLM call)', async () => {
    prisma.segmentationCache.findUnique.mockResolvedValue({
      lineKey: 'papitas con chile y limon',
      parserVersion: SEG_PARSER_VERSION,
      segmentsJson: [seg('papitas con chile y limon')],
      hitCount: 2,
    });
    const response = await POST(parseRequest({ text: 'papitas con chile y limon' }));
    expect(response.status).toBe(200);
    expect(callStructuredLlm).not.toHaveBeenCalled();
    expect(mapped()).toEqual([['papitas', undefined]]);
  });

  test('two parts and a drink: "una cerveza con limon y sal" bills the beer only', async () => {
    llmReturns([seg('sal', 'salt'), seg('limon', 'lime'), seg('una cerveza', 'beer')]);
    await POST(parseRequest({ text: 'una cerveza con limon y sal' }));
    expect(mapped()).toEqual([['una cerveza', 'beer']]);
    expect(dropLogs()).toEqual([['nlp_parse.seasoning_part_drop', { count: 2 }]]);
  });

  test('?stream=1: the drop runs BEFORE the segments frame, so every dealt card gets its item frame', async () => {
    llmReturns([seg('un mango', 'mango'), seg('con tajin', 'tajin')]);
    const res = await POST(parseRequest({ text: 'un mango con tajin', stream: true }));
    const frames: ParseStreamFrame[] = decodeSseFrames(await res.text()).frames;
    expect(frames.map(f => f.type)).toEqual(['segments', 'item', 'done']);
    const segments = frames[0] as Extract<ParseStreamFrame, { type: 'segments' }>;
    expect(segments.items.map(i => i.rawText)).toEqual(['un mango']);
    expect(mapped()).toEqual([['un mango', 'mango']]);
  });

  test('a line of seasonings alone, a real second food and an English line LED by a seasoning are mapped as the segmenter returned them', async () => {
    llmReturns([seg('chile y limon')]);
    await POST(parseRequest({ text: 'chile y limon' }));
    llmReturns([seg('tacos', 'tacos'), seg('salsa', 'salsa')]);
    await POST(parseRequest({ text: 'tacos con salsa' }));
    llmReturns([seg('salt', 'salt'), seg('vinegar chips', 'vinegar chips')]);
    await POST(parseRequest({ text: 'salt and vinegar chips' }));
    expect(mapped()).toEqual([
      ['chile y limon', 'chile y limon'], ['tacos', 'tacos'], ['salsa', 'salsa'], ['salt', 'salt'], ['vinegar chips', 'vinegar chips'],
    ]);
    expect(dropLogs()).toHaveLength(0);
  });

  test('s483 SEASON-DROP-EN: "cucumber with lime" cut by the segmenter reaches the mapper as the cucumber alone', async () => {
    llmReturns([seg('cucumber', 'cucumber'), seg('lime', 'lime')]);
    await POST(parseRequest({ text: 'cucumber with lime' }));
    expect(mapped()).toEqual([['cucumber', 'cucumber']]);
    expect(dropLogs()).toHaveLength(1);
  });

  test('s483 SEASON-DROP-EN ?stream=1: the English drop runs BEFORE the segments frame', async () => {
    llmReturns([seg('jicama', 'jicama'), seg('chili', 'chili'), seg('lime', 'lime')]);
    const res = await POST(parseRequest({ text: 'jicama with chili and lime', stream: true }));
    const frames: ParseStreamFrame[] = decodeSseFrames(await res.text()).frames;
    expect(frames.map(f => f.type)).toEqual(['segments', 'item', 'done']);
    const segments = frames[0] as Extract<ParseStreamFrame, { type: 'segments' }>;
    expect(segments.items.map(i => i.rawText)).toEqual(['jicama']);
    expect(mapped()).toEqual([['jicama', 'jicama']]);
    expect(dropLogs()).toEqual([['nlp_parse.seasoning_part_drop', { count: 2 }]]);
  });
});
