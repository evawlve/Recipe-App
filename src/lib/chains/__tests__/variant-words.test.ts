import { buildChainMenus, isSliceRow, readChainLine } from '../reader';
import type { ChainItem, ChainSnapshot, Panel } from '../snapshot';

// s481 PIZZAHUT-SLICE-FIRE: a typed variant value (`hand tossed`) names the row's variant, not a dish word, and a
// slice line (`a slice of ... pizza`, `2 ... slices`, `... pizza slice`) fires the row printed as one slice.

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
