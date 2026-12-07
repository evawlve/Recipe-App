/**
 * s483 PROTO-KEY: a word that is also an Object.prototype member reads like any unknown word.
 *
 * Deploy 76 answered `a constructor` and `2 eggs and a constructor` with HTTP 500: the unit table read
 * `massUnits['constructor']`, the inherited Object function, so the parser returned `unit = Object` and
 * `tok.toLowerCase is not a function` threw on the route's mapped path; the mapper's token tables
 * (`TOKEN_SYNONYMS`, `SYNONYMS`, ...) threw on the same word. Every table a user-derived token indexes now
 * has no prototype (`Object.setPrototypeOf(TABLE, null)` right after its literal, marked `s483 PROTO-KEY`):
 * a listed key reads as before, any other key, a member included, reads `undefined` like any unknown word.
 *
 * The CONTROL: each line is run twice, once with the member and once with a same-length unknown word (the
 * member's last character replaced by `q`: `constructoq`). The two answers must be equal once the words
 * are swapped back, so the member is neither dropped, nor read as a unit or a number, nor thrown on.
 */
import * as path from 'path';
import { parseIngredientLine } from '../ingredient-line';
import { normalizeUnitToken } from '../unit';
import { amountAssumedFor } from '@/lib/nlp/amount-assumed';
import { parseClause } from '@/lib/nlp/trailing-quantity-fold';
import { resolveComponentKey, COMPONENT_TABLE, ALIASES, CLAUSE_ALIASES_ES } from '@/lib/nlp/component-table';
import { singularize } from '@/lib/mapping/normalization-rules';
import { filterCandidatesByTokens, COVERAGE_SPELLING_FOLD } from '@/lib/mapping/filter-candidates';
import { simpleRerank, getCategoryChangePenalty } from '@/lib/mapping/simple-rerank';
import { recordCupSizeClass, CAFE_CUP_SIZE_WORDS } from '@/lib/mapping/drink-cup-size';
import { fractionSizeUnit } from '@/lib/mapping/serving/fraction-whole-item';
import { chainLaneDecision, loadChainMenus } from '@/lib/chains/reader';
import { VOLUME_UNIT_ML } from '@/lib/units/volume-density';

const KEYS = Object.getOwnPropertyNames(Object.prototype).sort();
// The shapes the lead named: bare, after an article, a unit position, a food word, inside a multi-food line,
// Spanish; plus a measured unit before it, a trailing amount, a number word, a fraction, and the member in a
// fraction word's seat (`a third of a cup`, `two thirds cups`, `un tercio de taza`).
const SHAPES = ['K', 'a K', '2 K of rice', 'K salad', '2 eggs and a K', 'un K', 'dos K de arroz', 'una taza de K',
  '1 cup K', 'K 2 cups', 'two K', 'half a K', 'a K of a cup of rice', 'two K cups of rice', 'un K de taza de arroz'];
const control = (k: string) => k.slice(0, -1) + 'q';
const swap = (s: string, k: string) => s.split(k).join(control(k))
  .split(k.toLowerCase()).join(control(k).toLowerCase());
const json = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'function' ? `FN:${v.name}` : v));
const CASES: [string, string][] = KEYS.flatMap((k) => SHAPES.map((s) => [k, s.replace('K', k)] as [string, string]));

it('the member list is the 12 Object.prototype names this runtime has (13 with prototype, never inherited)', () => {
  expect(KEYS).toEqual(expect.arrayContaining(['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']));
  expect(KEYS.length).toBeGreaterThanOrEqual(12);
});

describe('the exported tables have no prototype, and keep their own keys', () => {
  it.each([['COMPONENT_TABLE', COMPONENT_TABLE], ['ALIASES', ALIASES], ['CLAUSE_ALIASES_ES', CLAUSE_ALIASES_ES],
    ['COVERAGE_SPELLING_FOLD', COVERAGE_SPELLING_FOLD], ['CAFE_CUP_SIZE_WORDS', CAFE_CUP_SIZE_WORDS], ['VOLUME_UNIT_ML', VOLUME_UNIT_ML]] as [string, object][])(
    '%s', (_n, t) => {
      expect(Object.getPrototypeOf(t)).toBeNull();
      for (const k of KEYS) expect((t as Record<string, unknown>)[k]).toBeUndefined();
      expect(Object.keys(t).length).toBeGreaterThan(0);
    });
});

describe('parseIngredientLine(): a member reads like an unknown word', () => {
  it.each(CASES)('%s: %s', (k, line) => {
    const p = parseIngredientLine(line);
    expect(['string', 'undefined']).toContain(p?.unit === null ? 'undefined' : typeof p?.unit);
    expect(typeof p?.qty).toBe('number');
    expect(typeof p?.name).toBe('string');
    expect(swap(json(p), k)).toBe(json(parseIngredientLine(swap(line, k))));
  });
  it.each([['a constructor', 'constructor'], ['a __proto__', '__proto__'], ['constructor salad', 'constructor salad'],
    ['un constructor', 'constructor']])('%s keeps the word in the name: %s', (line, name) => {
    const p = parseIngredientLine(line);
    expect(p?.name).toContain(name);
    expect(p?.unit ?? null).toBeNull();
  });
  it.each(KEYS)('normalizeUnitToken(%s) is not a unit', (k) => {
    expect(json(normalizeUnitToken(k))).toBe(json(normalizeUnitToken(control(k))).split(control(k).toLowerCase()).join(k.toLowerCase()));
  });
});

describe('the route\'s two throw sites on deploy 76 do not throw', () => {
  const menus = loadChainMenus(path.join(__dirname, '..', '..', '..', '..', 'chains', 'menus'));
  it.each(CASES)('amountAssumedFor %s: %s', (k, line) => {
    expect(amountAssumedFor(line, parseIngredientLine(line))).toBe(amountAssumedFor(swap(line, k), parseIngredientLine(swap(line, k))));
  });
  it.each(CASES)('chainLaneDecision %s: %s', (_k, line) => {
    expect(() => chainLaneDecision(line, menus)).not.toThrow();
  });
});

describe('the mapper\'s token tables: a member reads like an unknown word', () => {
  const cand = (name: string) => ({ id: 'fdc_1', name, brandName: null, source: 'fdc' as const, score: 0.9,
    nutrition: { kcal: 100, protein: 5, carbs: 10, fat: 3, per100g: true } });
  const same = (k: string, f: (w: string) => unknown) => expect(swap(json(f(k)), k)).toBe(json(f(control(k))));
  it.each(KEYS)('singularize: %s', (k) => same(k, (w) => singularize(w)));
  it.each(KEYS)('getCategoryChangePenalty: %s', (k) => same(k, (w) => getCategoryChangePenalty(w, `${w} cooked`)));
  it.each(KEYS)('filterCandidatesByTokens: %s', (k) => same(k, (w) => filterCandidatesByTokens(
    [cand(`${w} cooked`), cand('rice white cooked')] as never, w, { rawLine: `a ${w}` }).filtered.map((c) => c.name)));
  it.each(KEYS)('simpleRerank: %s', (k) => same(k, (w) => simpleRerank(w, [cand(`${w} cooked`), cand(w)] as never,
    undefined, `a ${w}`, false, undefined)?.winner?.name ?? null));
  it.each(KEYS)('recordCupSizeClass: %s', (k) => same(k, (w) => recordCupSizeClass(w)));
  it.each(KEYS)('fractionSizeUnit: %s', (k) => same(k, (w) => fractionSizeUnit(parseIngredientLine(`half a ${w}`))));
  it.each(KEYS)('parseClause: %s', (k) => same(k, (w) => parseClause([w.toLowerCase(), 'cups'], { fractions: true })));
  it.each(KEYS)('resolveComponentKey: %s', (k) => same(k, (w) => resolveComponentKey(w)));
});
