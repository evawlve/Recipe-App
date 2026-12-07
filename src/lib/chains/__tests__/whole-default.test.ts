import * as path from 'path';
import { chainLaneDecision, loadChainMenus } from '../reader';

// s481 PANERA-BARE-NAMES: Panera prints each sandwich, salad, Market Bowl and dressing as a `size=whole` row (`1 Sandwich`
// in the guide's Serving Size column) and a `size=half` row (`1/2 Sandwich`). A bare name is one of the dish, the whole;
// `half a ...` is 0.5 of it; `panera half ...` is the printed half. A cup or a bowl of soup is never guessed, nor is a
// dressing (its whole row is two dressing cups, the dressing of a whole salad).
const MENUS = path.join(__dirname, '..', '..', '..', '..', 'chains', 'menus');

describe('a bare Panera name is the whole (s481 PANERA-BARE-NAMES)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId.replace(/^chain_[a-z-]+-us_/, '')} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('a bare name of a whole and half pair bills the printed whole', () => {
    for (const [l, r] of [
      ['panera caesar salad', 'panera-caesar-salad-whole 530'],
      ['a panera greek salad', 'panera-greek-salad-whole 630'],
      ['panera bacon turkey bravo sandwich on tomato basil', 'panera-bacon-turkey-bravo-sandwich-on-tomato-basil-whole 860'],
      ['panera market bowl - all-in veggie', 'panera-market-bowl-all-in-veggie-whole 910'],
      ['panera grilled cheese on classic white loaf', 'panera-grilled-cheese-on-classic-white-loaf-whole 810'],
      ['panera kids grilled cheese on classic white loaf', 'panera-grilled-cheese-on-classic-white-loaf-whole-kids 810'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
    const w = chainLaneDecision('panera caesar salad', menus).wire!;
    expect([w.quantity, w.unit, w.foodName, w.servingOptions, w.portionEstimated]).toEqual(
      [1, '', 'Caesar Salad (whole)', [{ label: '1 serving', grams: 265, type: 'count', isDefault: true }], true]);
  });
  it('the count is of wholes: half a salad is half the whole, the printed half only when the words say half', () => {
    for (const [l, r] of [
      ['half a panera caesar salad', 'panera-caesar-salad-whole 265'],
      ['2 panera caesar salads', 'panera-caesar-salad-whole 1060'],
      ['panera half caesar salad', 'panera-caesar-salad-half 270'],
      ['a half panera caesar salad', 'panera-caesar-salad-half 270'],
      ['panera whole caesar salad', 'panera-caesar-salad-whole 530'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('the unit whole names the printed whole, and only a printed whole', () => {
    expect(fire('a whole panera caesar salad')).toBe('panera-caesar-salad-whole 530');
    const w = chainLaneDecision('a whole panera caesar salad', menus).wire!;
    expect([w.quantity, w.unit]).toEqual([1, '']);
    expect(fire('a whole arbys half pound roast beef')).toBe('hit:unit-not-a-serving');
    expect(fire('a whole panera broccoli cheddar')).toBe('ambiguous');
  });
  it('a dressing is never guessed: its whole is the dressing of a whole salad, so a bare dressing falls through', () => {
    for (const [l, r] of [
      ['panera caesar dressing', 'ambiguous'],
      ['panera dressing - caesar', 'ambiguous'],
      ['a side of panera caesar dressing', 'ambiguous'],
      ['2 panera caesar dressings', 'ambiguous'],
      ['panera asian sesame vinaigrette', 'ambiguous'],
      ['panera half caesar dressing', 'panera-dressing-caesar-half 160'],
      ['panera whole caesar dressing', 'panera-dressing-caesar-whole 320'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('a soup is never guessed: a bare soup falls through, a typed cup or bowl bills that one, never the bread bowl', () => {
    for (const [l, r] of [
      ['panera broccoli cheddar', 'ambiguous'],
      ['half a panera broccoli cheddar', 'ambiguous'],
      ['panera broccoli cheddar bowl', 'panera-broccoli-cheddar-bowl 420'],
      ['panera broccoli cheddar cup', 'panera-broccoli-cheddar-cup 280'],
      ['panera broccoli cheddar soup bowl', 'panera-broccoli-cheddar-bowl 420'],
      ['panera broccoli cheddar soup bread bowl', 'panera-broccoli-cheddar-soup-bread-bowl 930'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
});
