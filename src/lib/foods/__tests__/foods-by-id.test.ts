/**
 * The by-id limiter's windows and the FatSecret deadline, on a clock the test holds. The route
 * suite covers the wiring.
 */
jest.mock('@/lib/db', () => ({ prisma: {} }));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), audit: jest.fn() },
}));

import type { FatSecretFoodDetails } from '@/lib/mapping/client';
import { __setFoodsByIdClientForTests, _resetFoodsByIdLimitForTests, releaseFoodsById, resolveFoodsById, takeFoodsById } from '../foods-by-id';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const take = (now: number) => {
  const refused = takeFoodsById('u', now);
  if (!refused) releaseFoodsById('u');
  return refused;
};

beforeEach(() => _resetFoodsByIdLimitForTests());

test('sixty in a minute, then refused until the window slides; a refusal is not counted', () => {
  for (let i = 0; i < 60; i++) expect(take(1000)).toBeNull();
  expect(take(1000)).toBe('minute');
  expect(take(1000 + MINUTE - 1)).toBe('minute');
  expect(take(1000 + MINUTE)).toBeNull();
});

test('two thousand in a day, then refused until the oldest is a day old', () => {
  for (let i = 0; i < 2000; i++) expect(take(i * 2000)).toBeNull();
  expect(take(2000 * 2000)).toBe('day');
  expect(take(DAY)).toBeNull();
});

test('a fourth request while three are running is refused, and another user is not', () => {
  for (let i = 1; i <= 3; i++) expect(takeFoodsById('a', i)).toBeNull();
  expect(takeFoodsById('a', 4)).toBe('busy');
  expect(takeFoodsById('b', 4)).toBeNull();
  releaseFoodsById('a');
  expect(takeFoodsById('a', 5)).toBeNull();
  expect(takeFoodsById('a', 6)).toBe('busy');
});

test('a FatSecret call that never ends costs four seconds and its own ids, and a late answer changes nothing', async () => {
  const food: FatSecretFoodDetails = {
    id: '1', name: 'Crisps', servings: [{ id: 'a', description: '100 g', metricServingAmount: 100, metricServingUnit: 'g', calories: 500 }],
  };
  let late!: (f: FatSecretFoodDetails) => void;
  const getFood = jest.fn((id: string) => id === '1' ? new Promise<FatSecretFoodDetails>(r => { late = r; }) : Promise.resolve(food));
  __setFoodsByIdClientForTests({ getFood });
  jest.useFakeTimers();
  try {
    let out: Awaited<ReturnType<typeof resolveFoodsById>> | undefined;
    const done = resolveFoodsById(['fs_1', 'fs_2', 'fs_3']).then(r => { out = r; });
    await jest.advanceTimersByTimeAsync(3999);
    expect(out).toBeUndefined();
    await jest.advanceTimersByTimeAsync(1);
    await done;
    expect(out?.map(r => r.status)).toEqual(['unavailable', 'ok', 'ok']);
    late(food);
    await jest.advanceTimersByTimeAsync(0);
    expect(out?.map(r => r.status)).toEqual(['unavailable', 'ok', 'ok']);
  } finally {
    jest.useRealTimers();
    __setFoodsByIdClientForTests(undefined);
  }
});
