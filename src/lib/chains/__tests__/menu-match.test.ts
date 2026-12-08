import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  buildChainMenus, loadChainMenus, clearChainMenusCache, readChainLine, chainLaneDecision, chainWireItem,
  laneSkipReason, chainFoodId, parseChainFoodId,
} from '../reader';
import type { ChainItem, ChainSnapshot, Panel } from '../snapshot';


const panel = (over: Partial<Panel> = {}): Panel => ({
  kcal: 400, proteinG: 20, carbsG: 40, fatG: 15, satFatG: 5, transFatG: 0,
  cholesterolMg: 50, sodiumMg: 900, fiberG: 2, sugarG: 6, addedSugarG: null, ...over,
});
const item = (key: string, name: string, over: Partial<ChainItem> = {}): ChainItem => ({
  key, name, aliases: [], variant: null, servingG: 200, panel: panel(), sourceId: 's', parts: [], ...over,
});
const snap = (items: ChainItem[]): ChainSnapshot => ({
  schemaVersion: 1, chain: 'testburger-us', chainName: 'TestBurger', country: 'US', route: 'pdf',
  sources: [], components: [], items, spotChecks: [],
});
const FIXTURE = buildChainMenus([snap([
  item('big-stack', 'Big Stack'),
  item('chicken-wrap', 'Chicken Wrap'),
  item('veggie-wrap', 'Veggie Wrap'),
  item('spicy-chicken-sandwich', 'Spicy Chicken Sandwich'),
  item('chicken-sandwich', 'Chicken Sandwich'),
  item('grilled-chicken-sandwich', 'Grilled Chicken Sandwich'),
  item('fries-small', 'Fries', { variant: 'size=small', panel: panel({ kcal: 227 }) }),
  item('fries-regular', 'Fries', { variant: 'size=regular', panel: panel({ kcal: 327 }) }),
  item('fries-large', 'Fries', { variant: 'size=large', panel: panel({ kcal: 497 }) }),
  item('fries-kids', 'Fries', { variant: 'menu=kids;size=regular', panel: panel({ kcal: 207 }) }),
  item('shake-small', 'Shake', { variant: 'size=small' }),
  item('shake-large', 'Shake', { variant: 'size=large' }),
  item('nuggets', 'Nuggets', { panel: panel({ kcal: 257 }) }),
  item('nuggets-kids', 'Nuggets', { variant: 'menu=kids', panel: panel({ kcal: 127 }) }),
  item('salad', 'House Salad', { servingG: null, panel: panel({ kcal: 300, fiberG: null, sugarG: null, sodiumMg: null }) }),
  item('taco', 'Crunchy Taco', { servingG: null, panel: panel({ kcal: 143, proteinG: null, carbsG: null, fatG: null }) }),
])]);
const hitKey = (line: string) => {
  const d = readChainLine(line, FIXTURE);
  return d.kind === 'hit' ? `${d.strategy}:${d.item.key}` : d.kind;
};

describe('readChainLine: what the typed words match', () => {
  it('fires exact on the same token sequence, after the chain name is removed', () => {
    expect(hitKey('testburger big stack')).toBe('exact:big-stack');
    expect(hitKey('a testburger spicy chicken sandwich')).toBe('exact:spicy-chicken-sandwich');
  });
  it('fires set on the same words in another order', () => {
    expect(hitKey('sandwich chicken spicy testburger')).toBe('set:spicy-chicken-sandwich');
  });
  it('reports subset (menu name carries words the user did not type) and never fires it', () => {
    expect(hitKey('testburger stack')).toBe('subset:big-stack');
    const r = chainLaneDecision('testburger stack', FIXTURE);
    expect(r.fires).toBe(false);
    expect(r.wire).toBeNull();
  });
  it('is ambiguous when a short name covers several dishes', () => {
    expect(hitKey('testburger wrap')).toBe('ambiguous');
    expect(chainLaneDecision('testburger wrap', FIXTURE).fires).toBe(false);
  });
  it('is no-chain when no chain spelling is typed', () => {
    expect(hitKey('spicy chicken sandwich')).toBe('no-chain');
  });
});

describe('sizes and variants', () => {
  it('takes regular when no size is typed', () => expect(hitKey('testburger fries')).toBe('exact:fries-regular'));
  it('takes the typed size', () => expect(hitKey('large testburger fries')).toBe('exact:fries-large'));
  it('does not fire when neither regular nor medium exists and no size is typed', () => {
    expect(hitKey('testburger shake')).toBe('ambiguous');
  });
  it('drops kids rows unless kid is typed', () => {
    expect(hitKey('testburger nuggets')).toBe('exact:nuggets');
    expect(hitKey('testburger kids nuggets')).toBe('exact:nuggets-kids');
    expect(hitKey('testburger fries')).toBe('exact:fries-regular');
    expect(hitKey('testburger kids fries')).toBe('exact:fries-kids');
  });
});

describe('typed sizes (s481 CHAIN-SIZE)', () => {
  const lane = (line: string) => {
    const r = chainLaneDecision(line, FIXTURE);
    return r.wire ? `${r.wire.foodId.split('_').pop()} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('a typed size must be the row\'s own; regular also takes the plain row', () => {
    expect(lane('large testburger fries')).toBe('fries-large 497');
    expect(lane('medium testburger fries')).toBe('hit:size-not-on-menu');
    expect(lane('regular testburger big stack')).toBe('big-stack 400');
    expect(lane('small testburger big stack')).toBe('hit:size-not-on-menu');
  });
  it('kid needs a kids row', () => {
    expect(lane('testburger kids fries')).toBe('fries-kids 207');
    expect(lane('testburger kids big stack')).toBe('hit:size-not-on-menu');
  });
  it('a set match counts a word the row repeats once', () => {
    const m = buildChainMenus([snap([item('half-half', 'Half Tea Half Lemonade')])]);
    expect(readChainLine('testburger half tea lemonade', m).kind).toBe('hit');
    expect(readChainLine('testburger tea half lemonade diet', m).kind).toBe('no-item');
  });
});

describe('laneSkipReason: hits that fall through to today\'s pipeline', () => {
  const big = FIXTURE.rowsBySlug.get('testburger-us')!.find(r => r.item.key === 'big-stack')!.item;
  it('skips a removal clause', () => expect(laneSkipReason(big, 1, null, true)).toBe('removal'));
  it('skips a row with unpublished macros', () => {
    expect(chainLaneDecision('testburger crunchy taco', FIXTURE).skip).toBe('macros-unpublished');
  });
  it('skips a weight with no published grams, and any volume', () => {
    expect(chainLaneDecision('100g testburger house salad', FIXTURE).skip).toBe('measured-no-grams');
    expect(laneSkipReason(big, 1, 'volume', false)).toBe('measured-volume');
  });
  it('skips a piece count of a pack', () => {
    expect(chainLaneDecision('four testburger nuggets', FIXTURE).skip).toBe('piece-count');
  });
  it('lets a plain hit through', () => expect(laneSkipReason(big, 2, null, false)).toBeNull());
});

describe('chainWireItem: the parse wire item', () => {
  it('bills the total, per-100g and one serving on their own scales', () => {
    const w = chainLaneDecision('2 testburger big stack', FIXTURE).wire!;
    expect(w).toMatchObject({ foodId: 'chain_testburger-us_big-stack', source: 'chain', brandName: 'TestBurger', quantity: 2, grams: 400 });
    expect(w.nutrition).toMatchObject({ calories: 800, protein: 40, carbs: 80, fat: 30 });
    expect(w.nutritionPer100g).toMatchObject({ kcal100: 200, protein100: 10, carbs100: 20, fat100: 7.5 });
    expect(w.servingOptions[0]).toEqual({ label: '1 serving', grams: 200, type: 'count', isDefault: true });
    expect(w.portionEstimated).toBeUndefined();
  });
  it('converts sodium from milligrams to grams on both blocks', () => {
    const w = chainLaneDecision('testburger big stack', FIXTURE).wire!;
    expect(w.nutrition.sodium).toBe(0.9);
    expect(w.nutritionPer100g.sodium100).toBe(0.45);
  });
  it('keeps an unpublished micro null, never 0', () => {
    const w = chainLaneDecision('testburger house salad', FIXTURE).wire!;
    expect(w.nutrition).toMatchObject({ fiber: null, sugar: null, sodium: null });
    expect(w.nutritionPer100g).toMatchObject({ fiber100: null, sugar100: null, sodium100: null });
  });
  it('marks placeholder grams (kcal / 2) as portionEstimated and offers no metric options', () => {
    const w = chainLaneDecision('half a testburger house salad', FIXTURE).wire!;
    expect(w.grams).toBe(75);
    expect(w.nutrition.calories).toBe(150);
    expect(w.portionEstimated).toBe(true);
    expect(w.servingOptions).toHaveLength(1);
  });
  it('bills a typed weight against the published grams', () => {
    const w = chainLaneDecision('100g testburger big stack', FIXTURE).wire!;
    expect(w.grams).toBe(100);
    expect(w.nutrition.calories).toBe(200);
  });
  it('names the variant after the dish', () => {
    expect(chainLaneDecision('testburger fries', FIXTURE).wire!.foodName).toBe('Fries (regular)');
  });
  it('builds nothing for a kcal-only row', () => {
    const taco = FIXTURE.rowsBySlug.get('testburger-us')!.find(r => r.item.key === 'taco')!.item;
    expect(chainWireItem({ rawText: 'x', slug: 'testburger-us', item: taco, qty: 1, unit: '', menus: FIXTURE })).toBeNull();
  });
});

describe('ids', () => {
  it('round-trips a fixture id', () => {
    expect(parseChainFoodId(chainFoodId('testburger-us', 'big-stack'))).toEqual({ slug: 'testburger-us', key: 'big-stack' });
    expect(parseChainFoodId('fs_123')).toBeNull();
    expect(parseChainFoodId('chain_testburger-us_Big Stack')).toBeNull();
  });
});

describe('loadChainMenus fails closed', () => {
  afterEach(() => clearChainMenusCache());
  it('gives an empty index for a missing directory', () => {
    const m = loadChainMenus(path.join(os.tmpdir(), 'no-such-chain-menus-dir'));
    expect(m.bySlug.size).toBe(0);
    expect(m.error).not.toBeNull();
    expect(readChainLine('mcdonalds big mac', m)).toEqual({ kind: 'no-chain' });
  });
  it('gives an empty index when one file is not JSON', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chain-menus-'));
    fs.writeFileSync(path.join(dir, 'a-us.json'), JSON.stringify(snap([item('x', 'X')])));
    fs.writeFileSync(path.join(dir, 'b-us.json'), '{not json');
    const m = loadChainMenus(dir);
    expect(m.bySlug.size).toBe(0);
    expect(m.error).not.toBeNull();
  });
});
