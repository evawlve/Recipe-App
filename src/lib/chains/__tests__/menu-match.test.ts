import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  buildChainMenus, loadChainMenus, clearChainMenusCache, readChainLine, chainLaneDecision, chainWireItem,
  laneSkipReason, chainFoodId, parseChainFoodId, unitGrams, chainSpelledIn, normalise, pieFraction, servesOf, chainDisplayName,
} from '../reader';
import { REAL_MENUS as MENUS, describeRealMenus, itRealMenus } from './real-menus';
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
  item('fries-small', 'Fries', { variant: 'size=small', panel: panel({ kcal: 220 }) }),
  item('fries-regular', 'Fries', { variant: 'size=regular', panel: panel({ kcal: 320 }) }),
  item('fries-large', 'Fries', { variant: 'size=large', panel: panel({ kcal: 490 }) }),
  item('fries-kids', 'Fries', { variant: 'menu=kids;size=regular', panel: panel({ kcal: 200 }) }),
  item('shake-small', 'Shake', { variant: 'size=small' }),
  item('shake-large', 'Shake', { variant: 'size=large' }),
  item('nuggets', 'Nuggets', { panel: panel({ kcal: 250 }) }),
  item('nuggets-kids', 'Nuggets', { variant: 'menu=kids', panel: panel({ kcal: 120 }) }),
  item('salad', 'House Salad', { servingG: null, panel: panel({ kcal: 300, fiberG: null, sugarG: null, sodiumMg: null }) }),
  item('taco', 'Crunchy Taco', { servingG: null, panel: panel({ kcal: 170, proteinG: null, carbsG: null, fatG: null }) }),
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
    expect(lane('large testburger fries')).toBe('fries-large 490');
    expect(lane('medium testburger fries')).toBe('hit:size-not-on-menu');
    expect(lane('regular testburger big stack')).toBe('big-stack 400');
    expect(lane('small testburger big stack')).toBe('hit:size-not-on-menu');
  });
  it('kid needs a kids row', () => {
    expect(lane('testburger kids fries')).toBe('fries-kids 200');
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
  itRealMenus('round-trips every key in the real chains/menus', () => {
    clearChainMenusCache();
    const menus = loadChainMenus(MENUS);
    expect(menus.error).toBeNull();
    let n = 0;
    const bad: string[] = [];
    for (const [slug, s] of menus.bySlug) for (const it of s.items) {
      n++;
      const back = parseChainFoodId(chainFoodId(slug, it.key));
      if (!back || back.slug !== slug || back.key !== it.key) bad.push(`${slug}/${it.key}`);
    }
    expect(bad).toEqual([]);
    expect(n).toBeGreaterThan(1000);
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
  itRealMenus('loads once per directory', () => {
    expect(loadChainMenus(MENUS)).toBe(loadChainMenus(MENUS));
  });
});

describeRealMenus('the real menus at this commit', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('fires the measured hits', () => {
    expect(fire('mcdonalds big mac')).toBe('chain_mcdonalds-us_200463 580');
    expect(fire('half a serving of panda express chow mein')).toBe('chain_panda-express-us_panda-express-chow-mein 260');
    expect(fire('popeyes coleslaw')).toBe('chain_popeyes-us_popeyes-coleslaw-regular 160');
  });
  it('never fires on chipotle the ingredient, another chain, or a pack count', () => {
    for (const line of ['chipotle mayo', 'chipotle ranch', 'chipotle in adobo', 'chipotle peppers in adobo', 'chipotle mild salsa']) {
      expect(chainLaneDecision(line, menus).fires).toBe(false);
    }
    expect(fire("jersey mike's chipotle cheese steak")).toBe('other-chain');
    expect(fire('four chick-fil-a nuggets')).toBe('hit:piece-count');
  });
  it('does not fire a subset trap or a kcal-only Taco Bell row', () => {
    expect(fire('chilis chicken fajitas')).toBe('hit');
    expect(fire('taco bell bean burrito')).toBe('hit:macros-unpublished');
  });
  it('carries the chain\'s own grams when it publishes them, and a placeholder when not', () => {
    expect(unitGrams(menus.bySlug.get('mcdonalds-us')!.items.find(i => i.key === '200463')!)).toEqual({ grams: 216.6, estimated: false });
    expect(chainLaneDecision('popeyes biscuit', menus).wire!.portionEstimated).toBe(true);
  });
  it('bills qty x multiplier, as the route does (Half a = qty 1 x 0.5)', () => {
    const w = chainLaneDecision('Half a mcdonalds big mac', menus).wire!;
    expect([w.quantity, w.nutrition.calories]).toEqual([0.5, 290]);
  });
  it('a count unit other than serving or a size falls through: a slice is not the row', () => {
    for (const l of ['2 slices mcdonalds big mac', '2 slices little caesars classic pepperoni pizza']) expect([l, chainLaneDecision(l, menus).skip]).toEqual([l, 'unit-not-a-serving']);
    expect(chainLaneDecision('1 serving of mcdonalds big mac', menus).wire!.nutrition.calories).toBe(580);
  });
  it('a leading size word (parsed as the unit) picks the row of that size, as the same word inside the name does', () => {
    expect(fire('large popeyes cajun fries')).toBe('chain_popeyes-us_popeyes-cajun-fries-large 740');
    expect(fire('large chipotle chips')).toBe('chain_chipotle-us_chipotle-large-chips 810');
    expect(fire('large del taco coca cola')).toBe('chain_del-taco-us_del-taco-coca-cola-large 370');
    expect(fire('medium chick fil a waffle potato fries')).toBe('chain_chick-fil-a-us_medium-chick-fil-a-waffle-potato-fries 420');
    const lead = chainLaneDecision('large popeyes cajun fries', menus).wire!;
    const mid = chainLaneDecision('popeyes large cajun fries', menus).wire!;
    expect(lead.unit).toBe('');
    expect({ ...lead, rawText: '' }).toEqual({ ...mid, rawText: '' });
  });
  it('a size the parser lifts into qualifiers picks the row of that size, never the default', () => {
    expect(fire('chick fil a small coca cola')).toBe('chain_chick-fil-a-us_small-coca-cola 130');
    expect(fire('taco johns small brisk raspberry iced tea')).toBe('chain_taco-johns-us_taco-johns-brisk-raspberry-iced-tea-small 110');
    expect(fire('taco johns dr pepper large')).toBe('chain_taco-johns-us_taco-johns-dr-pepper-large 470');
  });
  it('a typed size the menu does not have falls through, never the default row', () => {
    for (const l of ['large panda express chow mein', 'medium popeyes cajun fries', 'small chipotle chips', 'large mcdonalds big mac',
      'kids popeyes cajun fries', 'chick fil a xl coca cola', 'large slim chickens coke']) {
      expect([l, chainLaneDecision(l, menus).fires]).toEqual([l, false]);
    }
    expect(fire('large panda express chow mein')).toBe('hit:size-not-on-menu');
    expect(fire('regular chipotle chips')).toBe('chain_chipotle-us_chipotle-chips 540');
  });
  it('Spanish sizes are read only when the words as typed find no dish', () => {
    expect(fire('popeyes cajun fries grande')).toBe('chain_popeyes-us_popeyes-cajun-fries-large 740');
    expect(fire('taco johns apple grande')).toBe('chain_taco-johns-us_taco-johns-apple-grande 230');
    expect(fire('chico popeyes coleslaw')).toBe('hit:size-not-on-menu');
  });
  it('chainSpelledIn finds a chain spelling as whole tokens only', () => {
    expect(chainSpelledIn('Two McDonalds big macs and a coke', 'mcdonalds-us', menus)).toBe(true);
    expect(chainSpelledIn('a chick-fil-a sandwich', 'chick-fil-a-us', menus)).toBe(true);
    expect(chainSpelledIn('a big mac and fries', 'mcdonalds-us', menus)).toBe(false);
    expect(chainSpelledIn('mcdonaldsland cookies', 'mcdonalds-us', menus)).toBe(false);
    expect(chainSpelledIn(undefined, 'mcdonalds-us', menus)).toBe(false);
  });
});

describeRealMenus('slice or whole pie (s481 SLICE-VS-PIE)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('pieFraction reads only the printed 1/N of a pizza', () => {
    expect(pieFraction(item('a', 'A', { variant: 'serving=1/5 pizza' }))).toBe(5);
    expect(pieFraction(item('b', 'B', { variant: 'crust=hand tossed;serving=1/8 pizza;size=large' }))).toBe(8);
    for (const v of ['serving=1/2 sandwich', 'serving=1 dish', 'serving=1/4 of loaded tots', 'size=large', null]) {
      expect([v, pieFraction(item('c', 'C', { variant: v }))]).toEqual([v, null]);
    }
  });
  it('a fraction row bills N x the row when the words name the pie', () => {
    expect(fire('dominos meatzza pizza')).toBe('chain_dominos-us_dominos-meatzza-medium 2100');
    expect(fire('a medium dominos meatzza pizza')).toBe('chain_dominos-us_dominos-meatzza-medium 2100');
    expect(fire('large dominos extravaganzza pizza')).toBe('chain_dominos-us_dominos-extravaganzza-large 3040');
    expect(fire('dominos meatzza pie')).toBe('chain_dominos-us_dominos-meatzza-medium 2100');
    expect(fire('half a dominos meatzza pizza')).toBe('chain_dominos-us_dominos-meatzza-medium 1050');
    expect(fire('2 dominos meatzza pizzas')).toBe('chain_dominos-us_dominos-meatzza-medium 4200');
  });
  it('the unit whole names the pie on a fraction row, and the card reads one pizza', () => {
    const w = chainLaneDecision('a whole dominos meatzza', menus).wire!;
    expect([w.foodId, w.nutrition.calories, w.grams, w.unit, w.foodName]).toEqual(['chain_dominos-us_dominos-meatzza-medium', 2100, 755, '', 'MeatZZa (hand tossed, medium)']);
    expect(w.servingOptions[0]).toEqual({ label: '1 pizza', grams: 755, type: 'count', isDefault: true });
    expect(w.nutritionPer100g).toEqual(chainLaneDecision('dominos meatzza pizza', menus).wire!.nutritionPer100g);
  });
  it('a fraction row with no pie word, or a slice, falls through: neither guide prints slices per pie', () => {
    for (const [l, r] of [['dominos meatzza', 'hit:pie-unsaid'], ['dominos ultimate pepperoni', 'hit:pie-unsaid'], ['2 dominos ultimate pepperoni', 'hit:pie-unsaid'],
      ['a slice of dominos meatzza', 'hit:unit-not-a-serving'], ['2 slices of dominos meatzza', 'hit:unit-not-a-serving']]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('a pie word moves nothing that is not a fraction row', () => {
    expect(fire('little caesars classic pepperoni pizza')).toBe('chain_little-caesars-us_little-caesars-classic-pepperoni-pizza 2300');
    expect(fire('a whole little caesars classic pepperoni pizza')).toBe('hit:unit-not-a-serving');
    expect(fire('dominos large cheese pizza')).toBe('no-item');
    // A whole dish as the control: since s481 DOMINOS-PIECES the bread bites row is named `(4 pieces)` and its bare name falls through.
    expect(fire('dominos chicken alfredo')).toBe('chain_dominos-us_dominos-chicken-alfredo 590');
    expect(fire('dominos parmesan bread bites')).toBe('hit');
    expect(fire('dominos stuffed cheesy bread pizza')).toBe('no-item');
    expect(chainLaneDecision('a whole dominos pizza', menus).fires).toBe(false);
  });
  it('an explicit serving or a weight on a fraction row bills the printed serving, as before', () => {
    for (const [l, r] of [['1 serving of dominos meatzza', 'chain_dominos-us_dominos-meatzza-medium 420'], ['1 serving of dominos meatzza pizza', 'chain_dominos-us_dominos-meatzza-medium 420'],
      ['100g dominos meatzza', 'chain_dominos-us_dominos-meatzza-medium 278.1']]) expect([l, fire(l)]).toEqual([l, r]);
  });
});

describeRealMenus('shareables (s481 SHARE-PLATTER)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  const AE = 'chain_cheesecake-factory-us_cheesecake-factory-avocado-eggrolls';
  it('servesOf reads only the printed Serves count', () => {
    expect(servesOf(item('a', 'A', { variant: 'serves=2-4' }))).toBe('2-4');
    expect(servesOf(item('b', 'B', { variant: 'diet=gluten free;serves=2' }))).toBe('2');
    for (const v of ['serving=1/5 pizza', 'size=large', 'menu=kids', null]) expect([v, servesOf(item('c', 'C', { variant: v }))]).toEqual([v, null]);
  });
  it('a shareable with no word for the order, a serving or a piece count falls through', () => {
    for (const [l, r] of [['cheesecake factory avocado eggrolls', 'hit:platter-unsaid'], ['1 cheesecake factory avocado eggroll', 'hit:platter-unsaid'],
      ['1 serving of cheesecake factory avocado eggrolls', 'hit:platter-unsaid'], ['half a serving of cheesecake factory avocado eggrolls', 'hit:platter-unsaid'],
      ['2 cheesecake factory avocado eggrolls', 'hit:platter-unsaid'], ['cheesecake factory factory nachos', 'hit:platter-unsaid'],
      ['cheesecake factory sweet corn tamale cakes', 'hit:platter-unsaid']]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('the order, the platter or a share of it bills that share of the whole dish as printed', () => {
    for (const [l, r] of [['an order of cheesecake factory avocado eggrolls', `${AE} 930`], ['a whole order of cheesecake factory avocado eggrolls', `${AE} 930`],
      ['cheesecake factory avocado eggrolls platter', `${AE} 930`], ['half the order of cheesecake factory avocado eggrolls', `${AE} 465`],
      ['half order of cheesecake factory avocado eggrolls', `${AE} 465`], ['2 orders of cheesecake factory avocado eggrolls', `${AE} 1860`],
      ['the whole cheesecake factory avocado eggrolls', `${AE} 930`], ['the entire cheesecake factory avocado eggrolls', `${AE} 930`],
      ['half cheesecake factory avocado eggrolls', `${AE} 465`], ['1/4 cheesecake factory avocado eggrolls', `${AE} 232.5`]]) expect([l, fire(l)]).toEqual([l, r]);
    const w = chainLaneDecision('half order of cheesecake factory avocado eggrolls', menus).wire!;
    expect([w.foodName, w.unit, w.quantity, w.servingOptions[0].label]).toEqual(['Avocado Eggrolls', '', 0.5, '1 order']);
  });
  it('the printed count is no variant to choose by, and moves no plate', () => {
    expect(fire('an order of cheesecake factory sweet corn tamale cakes')).toBe('chain_cheesecake-factory-us_cheesecake-factory-sweet-corn-tamale-cakes 1340');
    expect(fire('cheesecake factory chicken madeira')).toBe('chain_cheesecake-factory-us_cheesecake-factory-chicken-madeira 1300');
    expect(fire('an order of cheesecake factory chicken madeira')).toBe('chain_cheesecake-factory-us_cheesecake-factory-chicken-madeira 1300');
    expect(fire('dominos meatzza pizza')).toBe('chain_dominos-us_dominos-meatzza-medium 2100');
  });
});

describeRealMenus('chain spellings people type (s481 CHAIN-SPELLINGS)', () => {
  const menus = loadChainMenus(MENUS);
  const read = (line: string) => {
    const r = chainLaneDecision(line, menus);
    const d = r.decision;
    return d.kind === 'no-chain' ? 'no-chain' : `${d.kind} ${d.slug}${r.wire ? ' ' + r.wire.nutrition.calories : ''}`;
  };
  it('a no-space or possessive form reaches its chain and fires the dish the full name fires', () => {
    for (const [line, full] of [
      ["taco bell's crunchwrap supreme", 'taco bell crunchwrap supreme'], ["chick-fil-a's nuggets", 'chick-fil-a nuggets'],
      ['tacojohns potato oles', 'taco johns potato oles'], ['pandaexpress orange chicken', 'panda express orange chicken'],
      ['firstwatch avocado toast', 'first watch avocado toast'], ['slimchickens coleslaw', 'slim chickens coleslaw'],
      ["kfc's famous bowl", 'kfc famous bowl'], ['littlecaesars bbq caesar wings', 'little caesars bbq caesar wings'],
      ['deltaco all-american burgertaco', 'del taco all-american burgertaco'], ["del taco's all-american burgertaco", 'del taco all-american burgertaco'],
    ]) {
      expect([line, read(line)]).toEqual([line, read(full)]);
      expect(read(line)).not.toBe('no-chain');
    }
    expect(read("kfc's famous bowl")).toBe('hit kfc-us 590');
    expect(chainSpelledIn("taco bell's crunchwrap supreme", 'taco-bell-us', menus)).toBe(true);
  });
  it("Moe's and Five Guys are read as typed, and fire nothing while their menus hold no items", () => {
    for (const line of ["moe's queso", 'Moe’s queso', 'moes queso', 'moe s queso', 'queso from moes']) expect([line, read(line)]).toEqual([line, 'no-item moes-us']);
    expect(read('fiveguys cheeseburger')).toBe('no-item five-guys-us');
  });
  it('a word that is not the chain is never read as one', () => {
    for (const line of ['panda orange chicken', 'hello panda cookies', 'moe quesadilla', '2 chipotles in adobo', 'a little caesar salad',
      'little caesar crazy bread', 'kentucky fried chicken famous bowl', '5 guys cheeseburger', 'guys pizza', 'del monte peaches']) {
      expect([line, read(line)]).toEqual([line, 'no-chain']);
    }
  });
  it("no spelling re-keys a menu row: KFC's kids meal still needs its own name typed", () => {
    expect(read('kfc nuggets meal')).toBe('hit kfc-us');
    expect(read('kfc kentucky fried chicken nuggets kids meal')).toBe('hit kfc-us 170');
  });
  it('only chipotle, a dish word too, sits in another chain\'s menu item names', () => {
    const inOthers = new Set<string>();
    for (const sp of menus.spellings) {
      for (const [slug, s] of menus.bySlug) {
        if (slug === sp.slug) continue;
        for (const it of s.items) if (` ${normalise(it.name)} `.includes(` ${sp.tokens.join(' ')} `)) inOthers.add(sp.tokens.join(' '));
      }
    }
    expect([...inOthers]).toEqual(['chipotle']);
  });
});

describeRealMenus('chains as people say them (s481 CHAIN-ALIASES)', () => {
  const menus = loadChainMenus(MENUS);
  const read = (line: string) => {
    const r = chainLaneDecision(line, menus);
    const d = r.decision;
    return d.kind === 'no-chain' ? 'no-chain' : `${d.kind} ${d.slug}${r.wire ? ' ' + r.wire.nutrition.calories : ''}`;
  };
  it('each new spelling reaches its chain and fires the dish the chain\'s own name fires', () => {
    for (const [line, full, want] of [
      ['canes box combo', 'raising canes box combo', 'hit raising-canes-us 1270'], ["raising cane's box combo", 'raising canes box combo', 'hit raising-canes-us 1270'],
      ['raisingcanes box combo', 'raising canes box combo', 'hit raising-canes-us 1270'],
      ['papa john cheese pizza', "papa john's cheese pizza", 'hit papa-johns-us 1680'], ['papajohns cheese pizza', "papa john's cheese pizza", 'hit papa-johns-us 1680'],
      ['dominoes bacon and jalapeno stuffed cheesy bread piece', "domino's bacon and jalapeno stuffed cheesy bread piece", 'hit dominos-us 170'],
      ['pizzahut black forest ham and cheese sandwich', 'pizza hut black forest ham and cheese sandwich', 'hit pizza-hut-us 870'],
      ['jack n the box american cheese', 'jack in the box american cheese', 'hit jack-in-the-box-us 40'],
      ['jackinthebox american cheese', 'jack in the box american cheese', 'hit jack-in-the-box-us 40'],
      ['pollo loco avocado salsa', 'el pollo loco avocado salsa', 'hit el-pollo-loco-us 20'],
      ["cheesecake factory's adams peanut butter cup fudge ripple cheesecake", 'cheesecake factory adams peanut butter cup fudge ripple cheesecake', 'hit cheesecake-factory-us 1250'],
      ['i-hop all natural black angus jr cheeseburger', 'ihop all natural black angus jr cheeseburger', 'hit ihop-us 710'],
      ["qdoba's barqs root beer", 'qdoba barqs root beer', 'hit qdoba-us 280'], ["subway's all american club protein bowl", 'subway all american club protein bowl', 'hit subway-us 680'],
      ['culver banana split 2 scoop', "culver's banana split 2 scoop", 'hit culvers-us 1260'], ['arby angus cheesesteak', "arby's angus cheesesteak", 'hit arbys-us 690'],
      ['chickfilla bacon egg and cheese biscuit', 'chick-fil-a bacon egg and cheese biscuit', 'hit chick-fil-a-us 420'],
      ["mickey d's egg mcmuffin", "mcdonald's egg mcmuffin", 'hit mcdonalds-us 310'], ['little ceasars bbq caesar wings', 'little caesars bbq caesar wings', 'hit little-caesars-us 620'],
    ]) {
      expect([line, read(line)]).toEqual([line, read(full)]);
      expect([line, read(line)]).toEqual([line, want]);
    }
    expect(chainSpelledIn('canes box combo', 'raising-canes-us', menus)).toBe(true);
  });
  it('a chain named twice is named once: the two re-keyed rows still fire', () => {
    for (const [line, want] of [
      ['canes sauce', 'hit raising-canes-us 190'], ['raising canes sauce', 'hit raising-canes-us 190'], ["raising cane's cane's sauce", 'hit raising-canes-us 190'],
      ['raising canes canes sauce', 'hit raising-canes-us 190'], ['pollo loco sauce', 'hit el-pollo-loco-us 180'], ['el pollo loco pollo loco sauce', 'hit el-pollo-loco-us 180'],
      ['chick fil a chick fil a nuggets', 'hit chick-fil-a-us 250'],
    ]) expect([line, read(line)]).toEqual([line, want]);
  });
  it('a food word or another brand is never read as a chain', () => {
    for (const line of ['pepper jack cheese', 'monterey jack', 'jack links beef jerky', 'jack sourdough jack', '1 tsp cane sugar', 'a candy cane',
      'domino brown sugar', 'papas fritas', 'arroz con pollo', 'pollo asado', 'cfa nuggets', 'jitb tacos', 'maccas big mac']) {
      expect([line, read(line)]).toEqual([line, 'no-chain']);
    }
    expect(read('jack in the box sourdough jack')).toBe('hit jack-in-the-box-us 690');
    expect(read('2 candy canes')).toBe('no-item raising-canes-us');
  });
  it("'panera bread' is no spelling: bread starts Panera's own dish names", () => {
    expect(read('panera bread portion croissant')).toBe('hit panera-us 260');
    expect(read("panera's caesar salad")).toBe(read('panera caesar salad'));
  });
});

describeRealMenus("a Chili's party platter is not on the menu (s481 CHILIS-BIG-BARE)", () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('a plain name that billed a tray for 6-8 falls through, and a name the tray shared now reaches the restaurant dish', () => {
    for (const line of ['chilis tostada chips with salsa', 'chilis quesadilla explosion salad', 'chilis cajun pasta with chicken',
      'chilis texas size baby back ribs', 'chilis 48 count wings nashville hot', 'an order of chilis tostada chips with salsa']) {
      expect([line, chainLaneDecision(line, menus).fires]).toEqual([line, false]);
    }
    expect(fire('chilis fajitas trio')).toBe('chain_chilis-us_chilis-fajita-trio 590');
    expect(fire('chilis cajun pasta with grilled chicken')).toBe('chain_chilis-us_chilis-cajun-pasta-with-grilled-chicken 1160');
  });
});

describeRealMenus('one piece is billed only when the words count it (s481 PIECES)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('the singular bills one piece, and a typed count of 2 or more bills that many', () => {
    expect(fire('pizza hut breadstick')).toBe('chain_pizza-hut-us_pizza-hut-breadstick 150');
    expect(fire('pizza hut cinnabon mini roll')).toBe('chain_pizza-hut-us_pizza-hut-cinnabon-mini-rolls 80');
    expect(fire('kfc original recipe tender')).toBe('chain_kfc-us_kfc-original-recipe-tenders 170');
    expect(fire('pizza hut ultimate chocolate chip cookie slice')).toBe('chain_pizza-hut-us_pizza-hut-the-ultimate-chocolate-chip-cookie 190');
    expect(fire('panera classic white loaf slice')).toBe('chain_panera-us_panera-classic-white-loaf 190');
    expect(fire('3 pizza hut breadsticks')).toBe('chain_pizza-hut-us_pizza-hut-breadstick 450');
    expect(fire('4 pizza hut cinnabon mini rolls')).toBe('chain_pizza-hut-us_pizza-hut-cinnabon-mini-rolls 320');
    expect(fire('3 kfc original recipe tenders')).toBe('chain_kfc-us_kfc-original-recipe-tenders 510');
    expect(fire('2 pizza hut ultimate chocolate chip cookie slices')).toBe('chain_pizza-hut-us_pizza-hut-the-ultimate-chocolate-chip-cookie 380');
    expect(fire('1 serving of pizza hut breadsticks')).toBe('chain_pizza-hut-us_pizza-hut-breadstick 150');
  });
  it('a plural with no count falls through: no source prints how many come in an order', () => {
    for (const line of ['pizza hut breadsticks', 'pizza hut cheese breadsticks', 'pizza hut cinnabon mini rolls', 'pizza hut cinnamon sticks',
      'pizza hut fried apple pies', 'kfc original recipe tenders', 'kfc kentucky fried nuggets', 'kfc biscuits', 'popeyes biscuits', 'applebees breadsticks']) {
      expect([line, fire(line)]).toEqual([line, 'hit:count-unsaid']);
    }
  });
  it('a name for the whole never bills the printed piece; a plural modifier or a printed pack is not a count', () => {
    for (const line of ['pizza hut ultimate chocolate chip cookie', 'pizza hut triple chocolate brownie', 'pizza hut garlic bread',
      'panera classic white loaf', 'panera french baguette', 'panera plain cream cheese spread 8 oz']) {
      expect([line, chainLaneDecision(line, menus).fires]).toEqual([line, false]);
    }
    expect(fire('chilis fajitas shrimp')).toBe('chain_chilis-us_chilis-fajita-shrimp 310');
    expect(fire('chick fil a nuggets')).toBe('chain_chick-fil-a-us_chick-fil-a-nuggets 250');
    expect(fire('panda express vegetable spring roll (2 rolls)')).toBe('chain_panda-express-us_panda-express-vegetable-spring-roll-2-rolls 240');
  });
});

describeRealMenus('a chain name that is also a dish word (s481 CHIPOTLE-IN-NAME)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  const read = (line: string) => {
    const d = readChainLine(line, menus);
    return `${d.kind} ${'slug' in d ? d.slug : '-'}`;
  };
  it('a dish name that prints another chain reads its own chain and fires its own row', () => {
    expect(fire('chilis honey chipotle big crispy chicken sandwich')).toBe('chain_chilis-us_chilis-honey-chipotle-big-crispy-chicken-sandwich 840');
    expect(fire('subway chipotle philly wrap')).toBe('chain_subway-us_subway-chipotle-philly-wrap 700');
    expect(fire('panera chipotle chicken egg and avo on artisan ciabatta')).toBe('chain_panera-us_panera-chipotle-chicken-egg-and-avo-on-artisan-ciabatta 600');
    expect(fire('del taco chipotle crispy chicken taco')).toBe('chain_del-taco-us_del-taco-chipotle-crispy-chicken-taco 240');
  });
  it("every printed dish that carries another chain's name reads its own chain, never other-chain", () => {
    let n = 0;
    for (const [slug, s] of menus.bySlug) {
      const words = [...(menus.dishWords.get(slug) ?? [])];
      for (const it of s.items) {
        if (!words.some(w => ` ${normalise(it.name)} `.includes(` ${w} `))) continue;
        n++;
        expect([it.name, read(`${s.chainName} ${it.name}`).split(' ')[1]]).toEqual([it.name, slug]);
        expect([it.name, read(`${s.chainName} ${it.name}`).split(' ')[0]]).not.toEqual([it.name, 'other-chain']);
      }
    }
    expect(n).toBe(42);
  });
  it('the dish words are read from the menus: chipotle, in eight chains', () => {
    const got = [...menus.dishWords].filter(([, w]) => w.size > 0).map(([slug, w]) => `${slug}:${[...w].join(',')}`);
    expect(got).toEqual([
      'cheesecake-factory-us:chipotle', 'chilis-us:chipotle', 'del-taco-us:chipotle', 'el-pollo-loco-us:chipotle',
      'panera-us:chipotle', 'subway-us:chipotle', 'taco-bell-us:chipotle', 'taco-johns-us:chipotle',
    ]);
  });
  it('a chain word that is no dish of the line\'s chain still refuses; a loaded chain no brand list names counts', () => {
    expect(fire("jersey mike's chipotle cheese steak")).toBe('other-chain');
    expect(fire('wendys chipotle burger')).toBe('other-chain');
    expect(fire('arbys chipotle chicken sandwich')).toBe('other-chain');
    expect(read('chipotle burrito bowl from ihop')).toBe('other-chain chipotle-us');
    // `bread` after `panera` is the chain's name (s481 PANERA-BREAD-SPELLING): a subset hit, never fired.
    expect(read('chipotle chicken from panera bread')).toBe('hit panera-us');
  });
  it('chipotle the chain and chili the food read as before', () => {
    expect(fire('chipotle chips')).toBe('chain_chipotle-us_chipotle-chips 540');
    expect(fire('large chipotle chips')).toBe('chain_chipotle-us_chipotle-large-chips 810');
    for (const l of ['chipotle mayo', 'chipotle burrito bowl']) expect([l, read(l)]).toEqual([l, 'no-item chipotle-us']);
    for (const l of ['chili cheese fries', 'wendys chili', 'bowl of chili', 'sonic chili cheese coney', 'dairy queen chili dog']) {
      expect([l, read(l)]).toEqual([l, 'no-chain -']);
    }
  });
  it('the rule reads any menu, not a word list', () => {
    const two = buildChainMenus([
      { ...snap([item('alpha-burger', 'Alpha Burger')]), chain: 'alpha-us', chainName: 'Alpha' },
      { ...snap([item('alpha-sauce-wrap', 'Alpha Sauce Wrap')]), chain: 'beta-us', chainName: 'Beta' },
    ]);
    expect(readChainLine('beta alpha sauce wrap', two)).toMatchObject({ kind: 'hit', slug: 'beta-us', strategy: 'exact' });
    expect(readChainLine('alpha sauce wrap from beta', two)).toMatchObject({ kind: 'hit', slug: 'beta-us', strategy: 'exact' });
    expect(readChainLine('alpha burger', two)).toMatchObject({ kind: 'hit', slug: 'alpha-us' });
    // Both chains named, and only Beta prints Alpha: the line is Beta's, and it fires only on a Beta dish typed whole.
    expect(readChainLine('beta burger from alpha', two)).toMatchObject({ kind: 'no-item', slug: 'beta-us' });
  });
});

describeRealMenus('a card name never shows an amount twice (s481 CHAIN-COUNT-DISPLAY)', () => {
  const menus = loadChainMenus(MENUS);
  const name = (line: string) => chainLaneDecision(line, menus).wire?.foodName ?? null;
  it('a value the name already prints is not shown again', () => {
    expect(name('dominos boneless chicken 3 pieces')).toBe('Boneless Chicken (3 pieces)');
    expect(name('dominos italian 1/2 sandwich')).toBe('Italian (1/2 sandwich)');
    expect(name('dominos cheddar bacon loaded tots 1/4 of loaded tots')).toBe('Cheddar Bacon Loaded Tots (1/4 of loaded tots)');
    expect(name('arbys large barqs root beer')).toBe('Barq’s Root Beer, Large');
    expect(name('subway chipotle philly wrap')).toBe('Chipotle Philly Wrap');
    expect(name('portillos burger patty nudie')).toBe('Burger Patty Nudie');
    expect(name('cheesecake factory kids apple juice')).toBe('Kids’ Apple Juice');
    expect(name('panera kids ham and american cheese on classic white loaf')).toBe('Kids Ham & American Cheese on Classic White Loaf (whole)');
  });
  it('a value the name does not print still shows, and a whole pie still drops its fraction', () => {
    expect(name('a whole dominos meatzza')).toBe('MeatZZa (hand tossed, medium)');
    expect(name('dominos chicken alfredo')).toBe('Chicken Alfredo (1 dish)');
    expect(name('dominos stuffed cheesy bread piece')).toBe('Stuffed Cheesy Bread Piece (1 piece)');
    expect(name('papa johns large original cheese pizza')).toBe('Cheese Pizza (original, large)');
    expect(name('raising canes kids barqs root beer')).toBe('Barq’s Root Beer (kids)');
    expect(name('panera kids mac and cheese')).toBe('Mac & Cheese (kids, cup)');
  });
  it('the name is compared word by word, as the reader reads it', () => {
    expect(chainDisplayName(item('a', 'Mini Fries', { variant: 'size=mini' }))).toBe('Mini Fries');
    expect(chainDisplayName(item('b', 'Minimal Fries', { variant: 'size=mini' }))).toBe('Minimal Fries (mini)');
    expect(chainDisplayName(item('c', 'Tots (4 pieces)', { variant: 'serving=4 pieces;size=large' }))).toBe('Tots (4 pieces) (large)');
    expect(chainDisplayName(item('d', 'Kids’ Shake', { variant: 'menu=kids;size=small' }))).toBe('Kids’ Shake (small)');
    expect(chainDisplayName(item('e', 'Cheese', { variant: 'crust=thin;serving=1/8 pizza' }), true)).toBe('Cheese (thin)');
  });
  it('no card name on any committed menu shows a value its name prints', () => {
    const twice: string[] = [];
    let names = 0;
    for (const [, s] of menus.bySlug) {
      for (const it of s.items) {
        for (const whole of [false, true]) {
          const shown = chainDisplayName(it, whole);
          names++;
          if (shown === it.name) continue;
          const said = ` ${normalise(it.name)} `;
          if (shown.slice(it.name.length + 2, -1).split(', ').some(v => said.includes(` ${normalise(v)} `))) twice.push(shown);
        }
      }
    }
    expect(names).toBeGreaterThan(10000);
    expect(twice).toEqual([]);
  });
});
