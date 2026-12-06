import * as path from 'path';
import { buildChainMenus, chainFoodId, chainLaneDecision, isSliceRow, loadChainMenus, readChainLine } from '../reader';
import type { ChainItem, ChainSnapshot, Panel } from '../snapshot';

// s481 PIZZAHUT-SLICE-FIRE: a typed variant value (`hand tossed`) names the row's variant, not a dish word, and a
// slice line (`a slice of ... pizza`, `2 ... slices`, `... pizza slice`) fires the row printed as one slice.
const MENUS = path.join(__dirname, '..', '..', '..', '..', 'chains', 'menus');

const panel = (kcal: number): Panel => ({
  kcal, proteinG: 10, carbsG: 30, fatG: 10, satFatG: 4, transFatG: 0,
  cholesterolMg: 20, sodiumMg: 500, fiberG: 2, sugarG: 3, addedSugarG: null,
});
const row = (key: string, name: string, variant: string | null, kcal = 300): ChainItem => ({
  key, name, aliases: [], variant, servingG: null, panel: panel(kcal), sourceId: 's', parts: [],
});
const FIXTURE = buildChainMenus([{
  schemaVersion: 1, chain: 'testpie-us', chainName: 'TestPie', country: 'US', route: 'nutritionix',
  sources: [], components: [], spotChecks: [],
  items: [
    row('cheese-l-ht', 'Cheese Slice', 'crust=hand tossed;serving=1 slice;size=large'),
    row('cheese-m-ht', 'Cheese Slice', 'crust=hand tossed;serving=1 slice;size=medium'),
    row('cheese-l-tc', 'Cheese Slice', 'crust=thin n crispy;serving=1 slice;size=large'),
    row('cheese-p-pan', 'Cheese Slice', 'crust=pan;serving=1 slice;size=personal'),
    row('cheese-p-pan-x', 'Cheese Slice', 'crust=pan;menu=express;serving=1 slice;size=personal'),
    row('crispy-cup-l-tc', 'Crispy Cup Slice', 'crust=thin n crispy;serving=1 slice;size=large'),
    row('wrap', 'Club Wrap', 'style=wrap'),
    row('club', 'Club', null),
    row('soup-cup', 'Soup', 'size=cup'),
    row('soup-cup-kids', 'Soup', 'menu=kids;size=cup'),
    row('soup-bowl', 'Soup', 'size=bowl'),
  ],
} as ChainSnapshot]);
const key = (line: string) => {
  const d = readChainLine(line, FIXTURE);
  return d.kind === 'hit' ? `${d.strategy}:${d.item.key}` : d.kind === 'ambiguous' ? `ambiguous:${d.candidates.length}` : d.kind;
};

describe('a typed variant value names the row, not the dish (s481 PIZZAHUT-SLICE-FIRE)', () => {
  it('size and crust together are the one row with both', () => {
    expect(key('testpie large hand tossed cheese slice')).toBe('exact:cheese-l-ht');
    expect(key('testpie large thin n crispy cheese slice')).toBe('exact:cheese-l-tc');
    expect(key("testpie thin 'n crispy large cheese slice")).toBe('exact:cheese-l-tc');
  });
  it('a size with no crust guesses no crust', () => {
    expect(key('testpie large cheese slice')).toBe('ambiguous:2');
  });
  it('the row the words name whole beats one with an extra value', () => {
    expect(key('testpie personal pan cheese slice')).toBe('exact:cheese-p-pan');
  });
  it('the row naming the most typed values wins', () => {
    expect(key('testpie kids soup cup')).toBe('exact:soup-cup-kids');
    expect(key('testpie soup cup')).toBe('exact:soup-cup');
  });
  it('a value word inside the dish name still reads the value as a run', () => {
    expect(key('testpie large thin n crispy crispy cup slice')).toBe('exact:crispy-cup-l-tc');
  });
  it('a dish that matches as typed is never re-read', () => {
    expect(key('testpie club wrap')).toBe('exact:wrap');
    expect(key('testpie club')).toBe('exact:club');
  });
  it('isSliceRow reads only a printed one-slice serving', () => {
    expect(isSliceRow(row('a', 'A', 'crust=pan;serving=1 slice;size=personal'))).toBe(true);
    for (const v of ['serving=1/8 pizza;size=large', 'serving=1 piece', 'size=large', null]) expect([v, isSliceRow(row('b', 'B', v))]).toEqual([v, false]);
  });
});

describe('Pizza Hut slices fire on the right row (s481 PIZZAHUT-SLICE-FIRE)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId.replace('chain_pizza-hut-us_pizza-hut-', '')} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('size, crust and dish name one slice', () => {
    for (const [l, r] of [
      ['pizza hut large hand tossed cheese slice', 'cheese-large-hand-tossed-slice 310'],
      ['pizza hut medium thin n crispy pepperoni slice', 'pepperoni-medium-thin-n-crispy-slice 190'],
      ['pizza hut large stuffed crust pepperoni slice', 'pepperoni-large-original-stuffed-crust-slice 370'],
      ['pizza hut medium original stuffed crust meat lovers slice', 'meat-lover-s-medium-original-stuffed-crust-slice 360'],
      ['pizza hut personal pan pepperoni slice', 'pepperoni-personal-pan-pizza-slice 160'],
      ['pizza hut caulicrust cheese slice', 'cheese-caulicrust-slice 180'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('a count, the unit slice and the word pizza bill that many slices', () => {
    for (const [l, r] of [
      ['2 pizza hut large hand tossed pepperoni slices', 'pepperoni-large-hand-tossed-slice 660'],
      ['a slice of pizza hut large hand tossed pepperoni pizza', 'pepperoni-large-hand-tossed-slice 330'],
      ['2 slices of pizza hut large hand tossed pepperoni pizza', 'pepperoni-large-hand-tossed-slice 660'],
      ['3 slices pizza hut medium thin n crispy cheese pizza', 'cheese-medium-thin-n-crispy-slice 540'],
      ['pizza hut large hand tossed pepperoni pizza slice', 'pepperoni-large-hand-tossed-slice 330'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
    const w = chainLaneDecision('2 slices of pizza hut large hand tossed pepperoni pizza', menus).wire!;
    expect([w.quantity, w.unit, w.servingOptions[0].label]).toEqual([2, '', '1 serving']);
  });
  it('a crust with no size takes the default size, as every chain does (D-size)', () => {
    expect(fire('pizza hut hand tossed cheese slice')).toBe('cheese-medium-hand-tossed-slice 220');
  });
  it('no crust is guessed, a pizza is never a slice, and some slices are no count', () => {
    for (const [l, r] of [
      ['pizza hut large cheese slice', 'ambiguous'], ['pizza hut cheese slice', 'ambiguous'],
      ['a slice of pizza hut large pepperoni pizza', 'no-item'], ['pizza hut pepperoni pizza', 'no-item'],
      ['pizza hut large hand tossed pepperoni pizza', 'no-item'], ['pizza hut large hand tossed pepperoni slices', 'hit:count-unsaid'],
      ['pizza hut small pan pepperoni slice', 'hit:size-not-on-menu'], ['a slice of dominos meatzza', 'hit:unit-not-a-serving'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('every slice row, typed with its own values, fires on itself', () => {
    const ph = menus.bySlug.get('pizza-hut-us')!;
    const slices = ph.items.filter(isSliceRow);
    const off = slices.filter(i => {
      const vals = (i.variant ?? '').split(';').filter(kv => !kv.startsWith('serving=')).map(kv => kv.split('=')[1]);
      return chainLaneDecision(`pizza hut ${vals.join(' ')} ${i.name}`, menus).wire?.foodId !== chainFoodId('pizza-hut-us', i.key);
    }).map(i => i.key);
    expect([slices.length, off]).toEqual([233, []]);
  });
});

describe('other chains read their variant words the same way (s481 PIZZAHUT-SLICE-FIRE)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('a crust or a diet word picks the row', () => {
    for (const [l, r] of [
      ['dominos medium hand tossed meatzza pizza', 'chain_dominos-us_dominos-meatzza-medium 2100'],
      ['papa johns thin pepperoni pizza', 'chain_papa-johns-us_papa-johns-pepperoni-pizza-thin 2000'],
      ['cheesecake factory gluten free cobb salad', 'chain_cheesecake-factory-us_cheesecake-factory-cobb-salad-gluten-free 1650'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('a dish that matches as typed is unchanged', () => {
    expect(fire('cheesecake factory cobb salad')).toBe('chain_cheesecake-factory-us_cheesecake-factory-cobb-salad 1480');
    expect(fire('subway chipotle philly wrap')).toBe('chain_subway-us_subway-chipotle-philly-wrap 700');
    expect(fire('dominos meatzza pizza')).toBe('chain_dominos-us_dominos-meatzza-medium 2100');
  });
});
