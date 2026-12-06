/**
 * /api/nlp/parse: s481 SERVING-WORDS on the wire. `quantity` is the count the line BILLS (`qty x multiplier`),
 * so `Half a donut` (qty 1 x multiplier 0.5) says 0.5 like `half a donut` does; `amountAssumed: true` is
 * additive and OMITTED when the line stated an amount; `grams` is unchanged; the `?stream=1` item frame
 * carries the same item because `buildParsedItem()` is shared.
 *
 * Harness: route.fiber-null.test.ts's (supabase and prisma mocked, the mapper and `resolveFoodDetails`
 * mocked per test). Single-item fast path, so no segmenter runs. The donut record is the live
 * off_0072220220346 wire of 2026-12-05 (Diego's screenshot), trimmed.
 */

import { NextRequest } from 'next/server';
import { POST } from './route';
import { decodeSseFrames } from '@/lib/nlp/parse-stream';

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ auth: { getUser: jest.fn() } })),
}));

jest.mock('@/lib/db', () => ({
  prisma: {
    nlpRequestLog: { count: jest.fn(), create: jest.fn(), deleteMany: jest.fn(async () => ({ count: 0 })) },
    mappingEventLog: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
  },
}));

jest.mock('@/lib/mapping/map-ingredient-with-fallback', () => ({
  mapIngredientWithFallback: jest.fn(),
}));

jest.mock('@/lib/nlp/resolve-payload', () => ({
  ...jest.requireActual('@/lib/nlp/resolve-payload'),
  resolveFoodDetails: jest.fn(),
}));

jest.mock('@/lib/logger', () => ({
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), audit: jest.fn() },
}));

const { mapIngredientWithFallback } = require('@/lib/mapping/map-ingredient-with-fallback');
const { resolveFoodDetails } = require('@/lib/nlp/resolve-payload');

const DONUT_MAPPED = {
  foodId: 'off_0072220220346', foodName: 'Donut', brandName: null, source: 'openfoodfacts',
  confidence: 0.9, servingDescription: '1 DONUT (57 g)', grams: 28.5,
  kcal: 135, protein: 1.5, carbs: 16, fat: 7.5, servingTier: 'label_serving_default',
};

function details(servingOptions: Array<{ label: string; grams: number; type?: string; isDefault: boolean }>) {
  return {
    name: 'Donut', brandName: null, source: 'openfoodfacts',
    nutritionPer100g: { kcal100: 473.7, protein100: 5.3, carbs100: 56.1, fat100: 26.3, fiber100: 1, sugar100: 20, sodium100: 0.3 },
    servingOptions,
  };
}
const DONUT_OPTIONS = [
  { label: '1 DONUT (57 g)', grams: 57, type: 'count', isDefault: true },
  { label: '100 g', grams: 100, type: 'weight', isDefault: false },
  { label: '1 oz', grams: 28.349523125, type: 'weight', isDefault: false },
  { label: '4 oz', grams: 113.3980925, type: 'weight', isDefault: false },
];

function parseRequest(text: string, query = ''): NextRequest {
  return new NextRequest(`http://localhost:3000/api/nlp/parse${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'adminAPI_dev_key_bypass' },
    body: JSON.stringify({ text }),
  });
}

async function parseOne(text: string) {
  const response = await POST(parseRequest(text));
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data).toHaveLength(1);
  return data[0];
}

describe('/api/nlp/parse billed quantity + amountAssumed', () => {
  beforeAll(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test';
    process.env.DEV_API_KEY = 'adminAPI_dev_key_bypass';
    process.env.MAPPING_EVENT_LOG_ENABLED = 'false';
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mapIngredientWithFallback.mockResolvedValue(DONUT_MAPPED);
    resolveFoodDetails.mockResolvedValue(details(DONUT_OPTIONS));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('`Half a donut` (qty 1 x multiplier 0.5) sends quantity 0.5; unit, grams and options unchanged; no amountAssumed key', async () => {
    const item = await parseOne('Half a donut');
    expect([item.quantity, item.unit, item.grams]).toEqual([0.5, '', 28.5]);
    expect(item.servingOptions.map((o: { label: string }) => o.label)).toEqual(DONUT_OPTIONS.map(o => o.label));
    expect('amountAssumed' in item).toBe(false);
  });

  test('control: `half a donut` (qty 0.5 x multiplier 1) already sent 0.5 and still does', async () => {
    const item = await parseOne('half a donut');
    expect([item.quantity, item.grams]).toEqual([0.5, 28.5]);
  });

  test('the ?stream=1 item frame carries the same quantity: the builder is shared', async () => {
    const response = await POST(parseRequest('Half a donut', '?stream=1'));
    expect(response.status).toBe(200);
    const { frames, rest } = decodeSseFrames(await response.text());
    expect(rest).toBe('');
    const itemFrames = frames.filter(f => f.type === 'item');
    expect(itemFrames).toHaveLength(1);
    const streamed = (itemFrames[0] as { item: { quantity?: unknown; grams?: unknown } }).item;
    expect([streamed.quantity, streamed.grams]).toEqual([0.5, 28.5]);
    expect(frames[frames.length - 1].type).toBe('done');
  });

  test('`hashbrowns` (no amount typed) ships amountAssumed: true and quantity 1', async () => {
    mapIngredientWithFallback.mockResolvedValue({ ...DONUT_MAPPED, foodId: 'off_9421906884111', foodName: 'Hash Brown', servingDescription: '1 hashbrown (40 g)', grams: 40 });
    resolveFoodDetails.mockResolvedValue(details([{ label: '1 hashbrown (40 g)', grams: 40, type: 'count', isDefault: true }, ...DONUT_OPTIONS.slice(1).map(o => ({ ...o }))]));
    const item = await parseOne('hashbrowns');
    expect(item.amountAssumed).toBe(true);
    expect(item.quantity).toBe(1);
  });

  test('the UNRESOLVED shape carries no amountAssumed key and the same billed-count quantity', async () => {
    mapIngredientWithFallback.mockResolvedValue(null);
    const assumedLine = await parseOne('hashbrowns');
    expect('amountAssumed' in assumedLine).toBe(false);
    const half = await parseOne('Half a donut');
    expect(half.quantity).toBe(0.5);
  });
});
