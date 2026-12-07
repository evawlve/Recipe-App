import * as path from 'path';
import { chainLaneDecision, chainSpelledIn, loadChainMenus } from '../reader';

// s481 PANERA-BREAD-SPELLING: the chain trades as Panera Bread, so `panera bread broccoli cheddar soup bowl` names Panera's
// bowl, not its bread bowl. The `bread` right after the spelling leaves the line unless a Panera row prints it before the next
// typed word (`Bread Bowl`, `Bread Portion`); `panera bread` stays no spelling (s481 CHAIN-ALIASES). A bread bowl is billed
// only when the words say `bread bowl` together, on every read.
const MENUS = path.join(__dirname, '..', '..', '..', '..', 'chains', 'menus');

describe('the bread of Panera Bread is no dish word (s481 PANERA-BREAD-SPELLING)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId.replace(/^chain_[a-z-]+-us_/, '')} ${r.wire.quantity} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('panera bread and a soup in a bowl or a cup bills that bowl or cup, never the bread bowl', () => {
    for (const [l, r] of [
      ['panera bread broccoli cheddar soup bowl', 'panera-broccoli-cheddar-bowl 1 420'],
      ['panera bread homestyle chicken noodle soup bowl', 'panera-homestyle-chicken-noodle-soup-bowl 1 180'],
      ['panera bread hearty fireside chili bowl', 'panera-hearty-fireside-chili-bowl 1 410'],
      ['panera bread bistro french onion bowl', 'panera-bistro-french-onion-bowl 1 300'],
      ['panera bread mac and cheese bowl', 'panera-mac-and-cheese-bowl 1 980'],
      ['a cup of panera bread broccoli cheddar', 'panera-broccoli-cheddar-cup 1 280'],
      ['2 bowls of panera bread broccoli cheddar', 'panera-broccoli-cheddar-bowl 2 840'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('the chain name typed last is the chain name too', () => {
    for (const [l, r] of [
      ['broccoli cheddar soup bowl from panera bread', 'panera-broccoli-cheddar-bowl 1 420'],
      ['broccoli cheddar soup bowl panera bread', 'panera-broccoli-cheddar-bowl 1 420'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('any Panera dish after panera bread reads as after panera', () => {
    for (const [l, r] of [
      ['panera bread caesar salad', 'panera-caesar-salad-whole 1 530'],
      ['half a panera bread caesar salad', 'panera-caesar-salad-whole 0.5 265'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('a bread the menu prints before the next word stays the dish word', () => {
    for (const [l, r] of [
      ['panera bread bowl broccoli cheddar', 'panera-broccoli-cheddar-soup-bread-bowl 1 930'],
      ['panera bread broccoli cheddar bread bowl', 'panera-broccoli-cheddar-soup-bread-bowl 1 930'],
      ['panera bread portion croissant', 'panera-bread-portion-croissant 1 260'],
      ['panera bread portion italian style roll', 'panera-bread-portion-italian-style-roll 1 230'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
    expect(chainSpelledIn('bread bowl broccoli cheddar', 'panera-us', menus)).toBe(false);
  });
  it('a bowl with bread is no bread bowl on any read', () => {
    for (const [l, r] of [
      ['panera mac and cheese bowl with bread', 'hit:bread-bowl-unsaid'],
      ['panera bread mac and cheese bowl with bread', 'hit:bread-bowl-unsaid'],
      ['panera mac and cheese bread bowl', 'panera-mac-and-cheese-bread-bowl 1 1140'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
});
