import { chainLaneDecision, loadChainMenus, sandwichFraction } from '../reader';
import { REAL_MENUS as MENUS, describeRealMenus } from './real-menus';
import type { ChainItem, Panel } from '../snapshot';

// s481 SANDWICH-WHOLE: Domino's prints each sandwich per HALF (`serving=1/2 sandwich`, `Italian (1/2 sandwich)`). A line
// that names the sandwich bills it whole (2 x the printed half) as ONE `1 sandwich`; the printed half still bills as printed.

const panel = (kcal: number): Panel => ({
  kcal, proteinG: 10, carbsG: 30, fatG: 10, satFatG: 4, transFatG: 0,
  cholesterolMg: 20, sodiumMg: 500, fiberG: 2, sugarG: 3, addedSugarG: null,
});
const row = (variant: string | null): ChainItem => ({
  key: 'k', name: 'N', aliases: [], variant, servingG: null, panel: panel(300), sourceId: 's', parts: [],
});

describeRealMenus('a Domino\'s sandwich line bills the whole sandwich (s481 SANDWICH-WHOLE)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId.replace('chain_dominos-us_dominos-', '')} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('a sandwich is two printed halves, as one sandwich', () => {
    for (const [l, r] of [
      ['a dominos italian sandwich', 'italian 840'],
      ['dominos chicken parm sandwich', 'chicken-parm 800'],
      ['a dominos philly cheese steak sandwich', 'philly-cheese-steak 760'],
      ['a dominos sweet & spicy chicken habanero sandwich', 'sweet-and-spicy-chicken-habanero 780'],
      ['a whole dominos italian', 'italian 840'],
      ['a whole dominos chicken bacon ranch', 'chicken-bacon-ranch 900'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
    const w = chainLaneDecision('a dominos italian sandwich', menus).wire!;
    expect([w.quantity, w.unit, w.grams, w.foodName, w.servingOptions[0]]).toEqual([1, '', 326, 'Italian', { label: '1 sandwich', grams: 326, type: 'count', isDefault: true }]);
  });
  it('the count is of sandwiches: half a sandwich is the printed half, two are four', () => {
    for (const [l, r] of [
      ['half a dominos italian sandwich', 'italian 420'],
      ['2 dominos italian sandwiches', 'italian 1680'],
      ['1.5 dominos buffalo chicken sandwiches', 'buffalo-chicken 1260'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
    const w = chainLaneDecision('half a dominos italian sandwich', menus).wire!;
    expect([w.quantity, w.grams, w.servingOptions[0].label]).toEqual([0.5, 163, '1 sandwich']);
  });
  it('the printed half, a serving and a weight bill as before', () => {
    for (const [l, r] of [
      ['dominos italian 1/2 sandwich', 'italian 420'],
      ['1 serving dominos italian sandwich', 'italian 420'],
      ['200 g dominos italian sandwich', 'italian 515.3'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
    const w = chainLaneDecision('dominos italian 1/2 sandwich', menus).wire!;
    expect([w.foodName, w.servingOptions[0].label]).toEqual(['Italian (1/2 sandwich)', '1 serving']);
  });
  it('no sandwich word, no count, a size or a pizza falls through as before', () => {
    for (const [l, r] of [
      ['dominos italian', 'hit'],
      ['dominos italian sandwiches', 'hit:count-unsaid'],
      ['a whole large dominos italian', 'hit:size-not-on-menu'],
      ['dominos philly cheese steak', 'hit:pie-unsaid'],
      ['dominos italian sub', 'no-item'],
      ['2 dominos italian 1/2 sandwiches', 'no-item'],
      ['2 halves of a dominos italian sandwich', 'hit'],
      ['a dominos italian sandwich 1 serving', 'hit'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
    expect(fire('dominos philly cheese steak pizza')).toBe('philly-cheese-steak-medium 1850');
  });
  it('only Domino\'s six half sandwiches are read this way; other chains\' halves are untouched', () => {
    const halves = [...menus.bySlug.values()].flatMap(s => s.items.filter(i => sandwichFraction(i) != null).map(i => `${s.chain}/${i.key}`));
    expect(halves).toHaveLength(6);
    expect(halves.every(k => k.startsWith('dominos-us/'))).toBe(true);
    for (const l of ['a first watch monterey club sandwich', 'a cheesecake factory fresh turkey sandwich', 'half a first watch market veggie sandwich']) {
      expect([l, chainLaneDecision(l, menus).fires]).toEqual([l, false]);
    }
    expect(chainLaneDecision('a first watch monterey club', menus).wire?.nutrition.calories).toBe(1070);
  });
});

describe('sandwichFraction (synthetic rows)', () => {
  it('sandwichFraction reads only a printed 1/N of a sandwich', () => {
    expect(sandwichFraction(row('serving=1/2 sandwich'))).toBe(2);
    for (const v of ['serving=1 sandwich', 'serving=1/5 pizza;size=medium', 'size=half', null]) expect([v, sandwichFraction(row(v))]).toEqual([v, null]);
  });
});
