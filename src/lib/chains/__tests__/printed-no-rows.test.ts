import * as path from 'path';
import { chainLaneDecision, loadChainMenus } from '../reader';

// s481 REMOVAL-CLAUSE: a chain prints some dishes WITHOUT a part as rows of their own (`Farmhouse Crunch Salad - No Almonds`,
// `Chick-fil-A Deluxe Sandwich w/ No Cheese`, `Classic Caesar Salad (without dressing)`). When the line's removal clause is the
// removal the hit row prints, the row is the dish the words name and bills as printed, wherever the chain word sits. A removal
// the row does not print still falls through, so no removal is ever billed as the row with the part.
const MENUS = path.join(__dirname, '..', '..', '..', '..', 'chains', 'menus');

describe('a printed removal row bills when the words name its removal (s481 REMOVAL-CLAUSE)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId.replace(/^chain_[a-z-]+-us_/, '')} ${r.wire.quantity} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('the printed no-almonds row fires wherever the chain word sits', () => {
    for (const [l, r] of [
      ['panera farmhouse crunch salad no almonds', 'panera-farmhouse-crunch-salad-no-almonds-whole 1 700'],
      ['panera farmhouse crunch salad - no almonds', 'panera-farmhouse-crunch-salad-no-almonds-whole 1 700'],
      ['farmhouse crunch salad - no almonds panera', 'panera-farmhouse-crunch-salad-no-almonds-whole 1 700'],
      ['farmhouse crunch salad - no almonds panera bread', 'panera-farmhouse-crunch-salad-no-almonds-whole 1 700'],
      ['panera farmhouse crunch salad with no almonds', 'panera-farmhouse-crunch-salad-no-almonds-whole 1 700'],
      ['half a panera farmhouse crunch salad no almonds', 'panera-farmhouse-crunch-salad-no-almonds-whole 0.5 350'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('every printed negator and count: w/ No, without, (without ...)', () => {
    for (const [l, r] of [
      ['chick fil a deluxe sandwich no cheese', 'chick-fil-a-deluxe-sandwich-w-no-cheese 1 430'],
      ['2 chick fil a cobb salads no chicken', 'cobb-salad-w-no-chicken 2 1000'],
      ['portillos classic caesar salad without dressing', 'portillos-classic-caesar-salad-without-dressing 1 200'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('the chain trading name inside a without clause is read out', () => {
    const l = 'fuji apple chicken salad without pecans panera bread';
    expect([l, fire(l)]).toEqual([l, 'panera-fuji-apple-chicken-salad-without-pecans-whole 1 600']);
  });
  it('a removal the row does not print falls through, even when its words are on the row', () => {
    for (const [l, r] of [
      ['chick fil a hash brown scramble bowl hash browns no bacon', 'hit:removal'],
      ['mcdonalds mcdouble no cheese', 'no-item'],
      ['panera farmhouse crunch salad no croutons', 'no-item'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
});
