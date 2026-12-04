/**
 * GET /api/foods/by-id: up to 20 foods by id, each in the search wire's shape (s480 FOODS-BY-ID).
 *
 * No network and no database: `@/lib/db` is a mock that has ONLY the three read methods this
 * route may use (any write, and any touch of FatSecretFood, is a TypeError), and the FatSecret
 * client is injected.
 */
process.env.DEV_API_KEY = 'test-by-id-key';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://unit.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'service-role-test';

import { NextRequest } from 'next/server';
import { GET } from './route';

const mockGetUser = jest.fn();
jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({ auth: { getUser: (...a: unknown[]) => mockGetUser(...a) } })),
}));

const mockOff = jest.fn();
const mockFdc = jest.fn();
const mockAi = jest.fn();
jest.mock('@/lib/db', () => ({
  prisma: {
    offFood: { findUnique: (a: unknown) => mockOff(a) },
    fdcFood: { findUnique: (a: unknown) => mockFdc(a) },
    aiGeneratedFood: { findUnique: (a: unknown) => mockAi(a) },
  },
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), audit: jest.fn() },
}));

import { __setFoodsByIdClientForTests, _resetFoodsByIdLimitForTests } from '@/lib/foods/foods-by-id';
import { FatSecretAuthError, FatSecretError, FatSecretRateLimitError } from '@/lib/mapping/client';

const AI_ID = 'cmrrbtgm40000bik3vdoqj4s8';
const OFF_ROW = {
  barcode: '0038000138416', name: 'Greek Nonfat Yogurt (Strawberry)', brandName: 'Lucerne',
  nutrientsPer100g: { calories: 53.3, protein: 5.3, carbs: 8, fat: 0, fiber: null, sugars: null, sodium: 0.05 },
  servingGrams: 150, servingSize: '1 container (150g)',
  servings: [{ description: '1 cup', grams: 245 }],
};
const FDC_ROW = {
  fdcId: 173944, description: 'BANANAS, raw', brandName: null,
  nutrientsPer100g: { calories: 89, protein: 1.09, carbs: 22.8, fat: 0.33, fiber: 2.6, sugar: 12.2 },
  servings: [{ description: '1 medium', grams: 118 }],
};
const AI_ROW = {
  id: AI_ID, displayName: 'Kohlrabi fritters', caloriesPer100g: 180, proteinPer100g: 4, carbsPer100g: 18, fatPer100g: 10,
  fiberPer100g: 2, sugarPer100g: null, sodiumMgPer100g: 320, servings: [{ label: '1 fritter', grams: 45 }],
};
/** FatSecret's own record, as `getFood()` normalises it: sodium in mg, no fiber declared. */
const FS_FOOD = {
  id: '95103', name: 'Original Potato Crisps', brandName: 'Pringles', foodType: 'Brand',
  servings: [
    { id: 's1', description: '16 crisps', metricServingAmount: 28, metricServingUnit: 'g', calories: 150, carbohydrate: 17, protein: 1, fat: 9, sodium: 150, sugar: 0 },
    { id: 's2', description: '100 g', metricServingAmount: 100, metricServingUnit: 'g', calories: 536, carbohydrate: 60.71, protein: 3.57, fat: 32.14, sodium: 536, sugar: 0 },
  ],
};
/** A chain record: one serving, macros, no weight anywhere. */
const FS_WHOPPER = {
  id: '68444899', name: 'Whopper Jr.', brandName: 'Burger King', foodType: 'Brand',
  servings: [{ id: 'w1', description: '1 serving', calories: 330, carbohydrate: 30, protein: 15, fat: 18, sodium: 560, fiber: 2, sugar: 7 }],
};

const getFood = jest.fn();
const call = (ids: string | null, init: { key?: boolean; bearer?: string; extra?: string } = { key: true }) =>
  GET(new NextRequest(
    `http://localhost:3000/api/foods/by-id?${ids === null ? '' : `ids=${encodeURIComponent(ids)}`}${init.extra ?? ''}`,
    { headers: { ...(init.key ? { 'x-api-key': 'test-by-id-key' } : {}), ...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : {}) } },
  ));
const data = async (ids: string) => {
  const res = await call(ids);
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.success).toBe(true);
  return body.data as Array<{ id: string; status: string; food?: any }>;
};
const apiError = (code: number) => new FatSecretError(`FatSecret error ${code}: x`, 200, { error: { code, message: 'x' } });

beforeEach(() => {
  jest.clearAllMocks();
  _resetFoodsByIdLimitForTests();
  mockOff.mockImplementation((a: any) => Promise.resolve(a.where.barcode === OFF_ROW.barcode ? OFF_ROW : null));
  mockFdc.mockImplementation((a: any) => Promise.resolve(a.where.fdcId === FDC_ROW.fdcId ? FDC_ROW : null));
  mockAi.mockImplementation((a: any) => Promise.resolve(a.where.id === AI_ID ? AI_ROW : null));
  getFood.mockReset();
  getFood.mockImplementation((id: string) =>
    id === '95103' ? Promise.resolve(FS_FOOD) : id === '68444899' ? Promise.resolve(FS_WHOPPER) : Promise.reject(apiError(106)));
  __setFoodsByIdClientForTests({ getFood });
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: null } }, error: null });
});
afterAll(() => __setFoodsByIdClientForTests(undefined));

describe('who may call it', () => {
  test('nothing sent is 401 and looks nothing up', async () => {
    const res = await call('fs_95103', {});
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(getFood).not.toHaveBeenCalled();
  });
  test('a bearer GoTrue rejects is 401', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'bad' } });
    expect((await call('fs_95103', { bearer: 'x' })).status).toBe(401);
  });
  test('a valid bearer is 200; the dev key is 200 without asking GoTrue', async () => {
    expect((await call('fdc_173944', { bearer: 'ok' })).status).toBe(200);
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect((await call('fdc_173944')).status).toBe(200);
    expect(mockGetUser).toHaveBeenCalledTimes(1);
  });
});

describe('the ids parameter', () => {
  test.each([[null], [''], [' , ,']])('%p is 400', async ids => {
    expect((await call(ids)).status).toBe(400);
  });
  test('20 ids pass, 21 are 400, and an oversized string is 400', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `fdc_${i + 1}`).join(',');
    expect(await data(many(20))).toHaveLength(20);
    expect((await call(many(21))).status).toBe(400);
    expect((await call('x'.repeat(1301))).status).toBe(400);
  });
  test('answers come in the order asked, once per id, with the id as sent', async () => {
    const out = await data('fs_95103, off_0038000138416,nope_1,fs_95103,fdc_173944');
    expect(out.map(r => [r.id, r.status])).toEqual([
      ['fs_95103', 'ok'], ['off_0038000138416', 'ok'], ['nope_1', 'unsupported'], ['fdc_173944', 'ok'],
    ]);
    expect(getFood).toHaveBeenCalledTimes(1);
  });
});

describe('every kind of id has a stated answer', () => {
  test.each([
    ['water_default'], ['seed_banana'], ['95103'], ['fs_'], ['fs_12a'], ['fdc_PROPOSED_egg'], ['fdc_99999999999'],
    ['constructor'], ['ai_deadbeef'], ['chain_chipotle-us'], ['x'.repeat(65)],
  ])('%s is unsupported and reaches no store', async id => {
    expect(await data(id)).toEqual([{ id, status: 'unsupported' }]);
    for (const m of [mockOff, mockFdc, mockAi, getFood]) expect(m).not.toHaveBeenCalled();
  });
  test.each([['off_0000000000000'], ['fdc_1'], ['cmrrbtgm40000bik3vdoqj4s9'], ['fs_404404']])(
    '%s is a well-formed id whose food is gone', async id => {
      expect(await data(id)).toEqual([{ id, status: 'not_found' }]);
    });
});

describe('the food is a search row', () => {
  test('Open Food Facts: undeclared fiber and sugar stay null, sodium in grams, the label serving leads', async () => {
    const [{ food }] = await data('off_0038000138416');
    expect(food).toEqual({
      id: 'off_0038000138416', name: 'Greek Nonfat Yogurt (Strawberry)', brand: 'Lucerne',
      source: 'openfoodfacts', verification: 'unverified',
      kcal100: 53.3, protein100: 5.3, carbs100: 8, fat100: 0, fiber100: null, sugar100: null, sodium100: 0.05,
      servingOptions: [
        { label: '1 container (150g)', grams: 150 }, { label: '1 cup', grams: 245 },
        { label: '100 g', grams: 100 }, { label: '1 oz', grams: expect.any(Number) }, { label: '4 oz', grams: expect.any(Number) },
      ],
    });
  });
  test('Open Food Facts: a label whose unit is a second number reads as on the search wire', async () => {
    mockOff.mockResolvedValue({ ...OFF_ROW, servingSize: '4 4.0 (112 g)', servingGrams: 112, servings: [] });
    const [{ food }] = await data('off_0038000138416');
    expect(food.servingOptions[0]).toEqual({ label: '1 serving (112 g)', grams: 112 });
  });
  test('USDA: the USDA name, verified, and sodium null because the store holds none', async () => {
    const [{ food }] = await data('fdc_173944');
    expect(food).toMatchObject({
      name: 'Bananas, raw', brand: null, source: 'fdc', verification: 'verified',
      kcal100: 89, fiber100: 2.6, sugar100: 12.2, sodium100: null,
    });
    expect(food.servingOptions[0]).toEqual({ label: '1 medium', grams: 118 });
  });
  test('an AI estimate says so, and its milligrams become grams', async () => {
    const [{ food }] = await data(AI_ID);
    expect(food).toMatchObject({ name: 'Kohlrabi fritters', source: 'ai_estimated', sodium100: 0.32, sugar100: null });
  });
  test('FatSecret: undeclared fiber is null, a declared 0 g sugar stays 0, sodium mg becomes g', async () => {
    const [{ food }] = await data('fs_95103');
    expect(food).toEqual({
      id: 'fs_95103', name: 'Original Potato Crisps', brand: 'Pringles', source: 'fatsecret', verification: 'unverified',
      kcal100: 536, protein100: 3.57, carbs100: 60.71, fat100: 32.14, fiber100: null, sugar100: 0, sodium100: 0.536,
      servingOptions: [{ label: '16 crisps', grams: 28, servingId: 's1' }, { label: '100 g', grams: 100, servingId: 's2' }],
    });
  });
  test('two servings with one label stay two: each keeps its own id, and one without an id has none', async () => {
    const s = (id: string | null, g: number) => ({ id, description: '1 bar', metricServingAmount: g, metricServingUnit: 'g', calories: g * 4 });
    getFood.mockResolvedValue({ id: '9', name: 'Bar', servings: [s('11', 40), { id: '12', description: '', calories: 1 }, s('13', 60), s(null, 20)] });
    const [{ food }] = await data('fs_9');
    expect(food.servingOptions).toEqual([
      { label: '1 bar', grams: 40, servingId: '11' }, { label: '1 bar', grams: 60, servingId: '13' }, { label: '1 bar', grams: 20 },
    ]);
  });
  test('a FatSecret record with no weight carries its one real serving and the flag, and bills its own calories', async () => {
    const [{ food }] = await data('fs_68444899');
    expect(food.portionEstimated).toBe(true);
    expect(food.portionProvenance).toBe('borrowed');
    expect(food.servingOptions).toEqual([{ label: '1 serving', grams: 165, servingId: 'w1' }]);
    expect((food.kcal100 * 165) / 100).toBeCloseTo(330, 5);
  });
  test.each([
    ['a FatSecret record with no calories anywhere', { id: '7', name: 'Empty', servings: [] }],
    ['a FatSecret 200 with no food in it', null],
  ])('%s is unavailable: not a food with 0 calories, and not "gone"', async (_name, food) => {
    getFood.mockResolvedValue(food);
    expect(await data('fs_7')).toEqual([{ id: 'fs_7', status: 'unavailable' }]);
  });
  test('the source goes through the whitelist: a stage name never reaches the client', async () => {
    const payload = require('@/lib/nlp/resolve-payload');
    const spy = jest.spyOn(payload, 'resolveFoodDetails').mockResolvedValue({
      name: 'X', brandName: null, source: 'fatsecret-cache', servingOptions: [],
      nutritionPer100g: { kcal100: 1, protein100: 0, carbs100: 0, fat100: 0, fiber100: null, sugar100: null, sodium100: null },
    });
    const [{ food }] = await data(AI_ID);
    spy.mockRestore();
    expect(food.source).toBeNull();
  });
});

describe('one failure belongs to one id', () => {
  test('a database error on one id leaves the others answered', async () => {
    mockOff.mockRejectedValue(new Error('db'));
    expect((await data('off_1,fdc_173944,fs_95103')).map(r => r.status)).toEqual(['unavailable', 'ok', 'ok']);
  });
  test('FatSecret "invalid ID" (106) is gone; another per-id error is unavailable; neither stops the rest', async () => {
    getFood.mockImplementation((id: string) =>
      id === '1' ? Promise.reject(apiError(106)) : Number(id) < 10 ? Promise.reject(apiError(107)) : Promise.resolve(FS_FOOD));
    const ids = ['1', '2', '3', '4', '5', '6', '7', '8', '95103'].map(n => `fs_${n}`);
    expect((await data(ids.join(','))).map(r => r.status)).toEqual(['not_found', ...Array(7).fill('unavailable'), 'ok']);
  });
  test('a bare HTTP 404 is the endpoint talking, not the food: unavailable, never "gone", and three stop the request', async () => {
    getFood.mockRejectedValue(new FatSecretError('FatSecret request failed (404)', 404, null));
    const out = await data(Array.from({ length: 20 }, (_, i) => `fs_${i + 1}`).join(','));
    expect(out.map(r => r.status)).toEqual(Array(20).fill('unavailable'));
    expect(getFood.mock.calls.length).toBeLessThanOrEqual(7);
  });
  test('one timeout does not stop the rest', async () => {
    getFood.mockImplementation((id: string) =>
      id === '1' ? Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })) : Promise.resolve(FS_FOOD));
    const out = await data(Array.from({ length: 12 }, (_, i) => `fs_${i + 1}`).join(','));
    expect(out.map(r => r.status)).toEqual(['unavailable', ...Array(11).fill('ok')]);
  });
  test.each([
    ['out of quota', new FatSecretRateLimitError('limit', 429, null)],
    ['a refused token', new FatSecretAuthError('token', 400, null)],
  ])('%s stops asking at once: at most the five already in flight, and the rest of the foods answer', async (_name, err) => {
    getFood.mockRejectedValue(err);
    const fs = Array.from({ length: 19 }, (_, i) => `fs_${i + 1}`);
    const out = await data([...fs, 'fdc_173944'].join(','));
    expect(out.slice(0, 19).every(r => r.status === 'unavailable')).toBe(true);
    expect(out[19].status).toBe('ok');
    expect(getFood.mock.calls.length).toBeLessThanOrEqual(5);
  });
  test('FatSecret down: a request gives up after a few failures instead of waiting for all twenty', async () => {
    getFood.mockRejectedValue(new TypeError('fetch failed'));
    const out = await data(Array.from({ length: 20 }, (_, i) => `fs_${i + 1}`).join(','));
    expect(out.every(r => r.status === 'unavailable')).toBe(true);
    expect(getFood.mock.calls.length).toBeLessThanOrEqual(7);
  });
});

test('a FatSecret answer carries the time FatSecret was asked, not the time we answered; nothing else carries one', async () => {
  let askedAt = 0;
  getFood.mockImplementation(async (id: string) => {
    if (id !== '95103') throw apiError(106);
    askedAt = Date.now();
    await new Promise(r => setTimeout(r, 30));
    return FS_FOOD;
  });
  const before = Date.now();
  const out = (await data('fs_95103,off_0038000138416,fdc_173944,fs_404404')) as Array<{ fetchedAt?: string }>;
  expect(out.map(r => typeof r.fetchedAt)).toEqual(['string', 'undefined', 'undefined', 'undefined']);
  expect(out[0].fetchedAt).toBe(new Date(out[0].fetchedAt!).toISOString());
  expect(Date.parse(out[0].fetchedAt!)).toBeGreaterThanOrEqual(before);
  expect(Date.parse(out[0].fetchedAt!)).toBeLessThanOrEqual(askedAt);
});

describe('what it leaves behind', () => {
  test('nothing is cached by anyone on the way, and nosave=1 changes nothing', async () => {
    const plain = await call('fs_95103,off_0038000138416');
    expect(plain.headers.get('cache-control')).toBe('no-store');
    const suppressed = await call('fs_95103,off_0038000138416', { key: true, extra: '&nosave=1' });
    expect(suppressed.headers.get('x-write-receipt')).toBeNull();
    const untimed = async (r: Response) => (await r.json()).data.map(({ fetchedAt: _at, ...x }: { fetchedAt?: string }) => x);
    expect(await untimed(suppressed)).toEqual(await untimed(plain));
  });
});

describe('the rate limit', () => {
  const ask = () => call('fdc_173944', { bearer: 'ok' });
  test('sixty a minute per user, then 429; a refused body is not counted; the dev key is exempt', async () => {
    expect((await call('', { bearer: 'ok' })).status).toBe(400);
    for (let i = 0; i < 60; i++) expect((await ask()).status).toBe(200);
    const over = await ask();
    expect(over.status).toBe(429);
    expect(over.headers.get('retry-after')).toBe('60');
    expect(typeof (await over.json()).error).toBe('string');
    for (let i = 0; i < 61; i++) expect((await call('fdc_173944')).status).toBe(200);
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-2', email: null } }, error: null });
    expect((await ask()).status).toBe(200);
  });
  test('three requests at once per user, a fourth is told to try again in a second, and the slots come back', async () => {
    let open!: (v: unknown) => void;
    getFood.mockReturnValue(new Promise(r => { open = r; }));
    const first = [1, 2, 3].map(() => call('fs_95103', { bearer: 'ok' }));
    await new Promise(r => setTimeout(r, 20));
    const over = await ask();
    expect([over.status, over.headers.get('retry-after')]).toEqual([429, '1']);
    open(FS_FOOD);
    expect((await Promise.all(first)).map(r => r.status)).toEqual([200, 200, 200]);
    expect((await ask()).status).toBe(200);
  });
});
