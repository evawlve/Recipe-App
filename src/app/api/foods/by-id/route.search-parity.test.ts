/**
 * The same record reads the same through GET /api/foods/search?local=true and GET /api/foods/by-id.
 *
 * Both real routes run here over one FatSecret record: search gets it as the candidate its lane
 * would build, by-id gets it from `getFood()`. A saved pick is made from the first and refreshed
 * from the second, so a difference would move a user's numbers without the food having changed.
 * Allowed differences: `confidence` (it grades a match to a query), the spelling of `source`, and
 * `servingId`, which only by-id sends: search's answer must stay as older apps know it.
 */
process.env.DEV_API_KEY = 'test-by-id-key';

import { NextRequest } from 'next/server';
import { GET as byId } from './route';
import { GET as search } from '../search/route';

let mockCandidates: unknown[] = [];
jest.mock('@/lib/db', () => ({ prisma: {} }));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), audit: jest.fn() },
}));
jest.mock('@/lib/mapping/gather-candidates', () => ({ gatherCandidates: async () => mockCandidates }));

import { __setFoodsByIdClientForTests } from '@/lib/foods/foods-by-id';
import type { FatSecretFoodDetails } from '@/lib/mapping/client';
import { toUnifiedCandidate } from '@/lib/mapping/fatsecret-lane';

const headers = { 'x-api-key': 'test-by-id-key' };
const serving = { calories: 150, carbohydrate: 17, protein: 1, fat: 9 };
/** name, record, and the serving ids by-id must send, in the order of the servings offered. */
const FOODS: Array<[string, FatSecretFoodDetails, string[]]> = [
  ['weighed, with a 100 g row', {
    id: '1', name: 'Potato Crisps', brandName: 'Pringles',
    servings: [
      { id: 'a', description: '16 crisps', metricServingAmount: 28, metricServingUnit: 'g', ...serving, sodium: 150, sugar: 0 },
      { id: 'b', description: '100 g', metricServingAmount: 100, metricServingUnit: 'g', calories: 536, carbohydrate: 60.7, protein: 3.6, fat: 32.1, sodium: 536 },
    ],
  }, ['a', 'b']],
  ['a drink in millilitres', {
    id: '2', name: 'Orange Juice', brandName: null,
    servings: [{ id: 'a', description: '1 bottle', metricServingAmount: 450, metricServingUnit: 'ml', calories: 210, carbohydrate: 49, protein: 3, fat: 0, sugar: 41, fiber: 0 }],
  }, ['a']],
  ['one weighed serving beside one without a weight', {
    id: '3', name: 'Chicken Sandwich', brandName: 'Popeyes',
    servings: [
      { id: 'a', description: '1 serving', ...serving },
      { id: 'b', description: '1 sandwich', metricServingAmount: 200, metricServingUnit: 'g', ...serving, fiber: 2 },
    ],
  }, ['b']],
  ['no weight at all', { id: '4', name: 'Whopper Jr.', brandName: 'Burger King', servings: [{ id: 'a', description: '1 serving', ...serving, sodium: 560 }] }, ['a']],
  ['no weight and no calories', { id: '5', name: 'Diet Cola', brandName: 'Cola', servings: [{ id: 'a', description: '1 can', calories: 0, carbohydrate: 0, protein: 0, fat: 0 }] }, ['a']],
];

test.each(FOODS)('%s', async (_name, food, servingIds) => {
  mockCandidates = [toUnifiedCandidate(food, 0, food.name)];
  __setFoodsByIdClientForTests({ getFood: async () => food });

  const s = await search(new NextRequest(`http://localhost/api/foods/search?s=${encodeURIComponent(food.name)}&local=true`, { headers }));
  expect(s.status).toBe(200);
  const { confidence, ...row } = (await s.json()).data[0];
  expect(confidence).toEqual(expect.any(Number));

  const b = await byId(new NextRequest(`http://localhost/api/foods/by-id?ids=fs_${food.id}`, { headers }));
  const [got] = (await b.json()).data;
  expect(got.food.servingOptions.map((o: { servingId?: string }) => o.servingId)).toEqual(servingIds);
  got.food.servingOptions = got.food.servingOptions.map(({ servingId: _id, ...o }: { servingId?: string }) => o);
  expect(got).toEqual({ id: `fs_${food.id}`, status: 'ok', food: row, fetchedAt: expect.any(String) });
});
