import * as path from 'path';
import { chainLaneDecision, loadChainMenus } from '../reader';

// s481 PANERA-SOUP-WORDS: Panera prints each soup as a `size=cup` row (`1 Cup` in the guide's Serving Size column) and a
// `size=bowl` row, with no `soup` in the name, beside a bread bowl that prints it. The words that name the vessel pick the
// row: `a cup of`, `2 bowls of`, `... soup bowl`, `... in a bread bowl`. The count is of that vessel. A bare soup still
// falls through, and a cup or bowl printed in a dish's NAME on another chain is never read this way.
const MENUS = path.join(__dirname, '..', '..', '..', '..', 'chains', 'menus');

describe('the words that name the vessel pick the soup row (s481 PANERA-SOUP-WORDS)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId.replace(/^chain_[a-z-]+-us_/, '')} ${r.wire.quantity} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('a cup, typed as the amount or as a word, is the printed cup', () => {
    for (const [l, r] of [
      ['a cup of panera broccoli cheddar', 'panera-broccoli-cheddar-cup 1 280'],
      ['1 cup panera broccoli cheddar', 'panera-broccoli-cheddar-cup 1 280'],
      ['a cup of panera broccoli cheddar soup', 'panera-broccoli-cheddar-cup 1 280'],
      ['panera broccoli cheddar soup cup', 'panera-broccoli-cheddar-cup 1 280'],
      ['a cup of panera homestyle chicken noodle soup', 'panera-homestyle-chicken-noodle-soup-cup 1 120'],
      ['a cup of panera kids mac and cheese', 'panera-mac-and-cheese-cup-kids 1 490'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
    const w = chainLaneDecision('a cup of panera broccoli cheddar', menus).wire!;
    expect([w.quantity, w.unit, w.foodName, w.servingOptions[0].label]).toEqual([1, '', 'Broccoli Cheddar (cup)', '1 serving']);
  });
  it('the count is of the vessel: two cups are two printed cups, never one', () => {
    for (const [l, r] of [
      ['2 cups of panera broccoli cheddar', 'panera-broccoli-cheddar-cup 2 560'],
      ['1.5 cups of panera broccoli cheddar', 'panera-broccoli-cheddar-cup 1.5 420'],
      ['half a cup of panera broccoli cheddar', 'panera-broccoli-cheddar-cup 0.5 140'],
      ['a bowl of panera broccoli cheddar', 'panera-broccoli-cheddar-bowl 1 420'],
      ['2 bowls of panera broccoli cheddar', 'panera-broccoli-cheddar-bowl 2 840'],
      ['panera broccoli cheddar soup bowl', 'panera-broccoli-cheddar-bowl 1 420'],
      ['2 cups of panera vegetarian creamy tomato soup with croissant croutons', 'panera-vegetarian-creamy-tomato-soup-with-croissant-croutons-cup 2 480'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('a bread bowl is the printed bread bowl, with or without the word soup', () => {
    for (const [l, r] of [
      ['panera broccoli cheddar bread bowl', 'panera-broccoli-cheddar-soup-bread-bowl 1 930'],
      ['panera broccoli cheddar in a bread bowl', 'panera-broccoli-cheddar-soup-bread-bowl 1 930'],
      ['panera bread bowl broccoli cheddar', 'panera-broccoli-cheddar-soup-bread-bowl 1 930'],
      ['panera vegetarian creamy tomato soup with croissant croutons bread bowl', 'panera-vegetarian-creamy-tomato-with-croissant-croutons-bread-bowl 1 880'],
      ['panera vegetarian autumn squash soup bread bowl', 'hit'],
      // `bread` and `bowl` apart name no bread bowl: the brand's own `panera bread` (its bowl, s481 PANERA-BREAD-SPELLING), a side of bread.
      ['panera bread broccoli cheddar bowl', 'panera-broccoli-cheddar-bowl 1 420'],
      ['panera broccoli cheddar bowl with bread', 'hit'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('a soup with no vessel named is never guessed', () => {
    for (const [l, r] of [
      ['panera broccoli cheddar', 'ambiguous'],
      ['panera broccoli cheddar soup', 'hit'],
      ['small panera broccoli cheddar', 'ambiguous'],
      ['large panera broccoli cheddar', 'ambiguous'],
      ['half a panera broccoli cheddar', 'ambiguous'],
      ['8 oz panera broccoli cheddar', 'ambiguous'],
      ['a small cup of panera broccoli cheddar', 'hit:size-not-on-menu'],
      ['a cup of panera kids bistro french onion', 'hit:size-not-on-menu'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('a cup or bowl printed in a dish name is no vessel row: those lines read as before', () => {
    for (const [l, r] of [
      ['a bowl of cava chicken and rice', 'hit:unit-not-a-serving'],
      ['a cup of first watch broccoli cheddar', 'ambiguous'],
      ['a bowl of first watch broccoli cheddar', 'ambiguous'],
      ['a cup of cheesecake factory clam chowder', 'ambiguous'],
      ['a cup of chick fil a chicken noodle soup', 'hit:measured-volume'],
      ['a bowl of chick fil a chicken noodle soup', 'hit:unit-not-a-serving'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('the one other printed cup and bowl pair (Panda Express) reads the same way, on its own grams', () => {
    expect(fire('a cup of panda express hot and sour soup')).toBe('panda-express-hot-and-sour-soup-cup 1 140');
    expect(fire('2 bowls of panda express hot and sour soup')).toBe('panda-express-hot-and-sour-soup-bowl 2 340');
    expect(chainLaneDecision('a cup of panda express hot and sour soup', menus).wire!.grams).toBe(345.9);
  });
});
