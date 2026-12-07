import * as path from 'path';
import { chainLaneDecision, loadChainMenus } from '../reader';

// s483 PIECE-VS-PACK: a chain prints a piece and a pack of it (`Wing` and `Classic Bone-In Wings (6 pcs)`, `Chick-fil-A
// Nuggets` and `8 ct Chick-fil-A Nuggets`). A typed count the menu prints as a pack bills that pack once; a count of one
// piece the chain also sells in packs, and one piece of a pack, fall through: the menu does not print the answer.
const MENUS = path.join(__dirname, '..', '..', '..', '..', 'chains', 'menus');

describe('a count of pieces against a printed pack (s483 PIECE-VS-PACK)', () => {
  const menus = loadChainMenus(MENUS);
  const fire = (line: string) => {
    const r = chainLaneDecision(line, menus);
    return r.wire ? `${r.wire.foodId.replace(/^chain_[a-z-]+-us_/, '')} ${r.wire.quantity} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
  };
  it('a count the menu prints as a pack bills that pack once', () => {
    for (const [l, r] of [
      ['8 chick fil a nuggets', '8-ct-chick-fil-a-nuggets 1 250'],
      ['12 nuggets from chick fil a', '12-ct-chick-fil-a-nuggets 1 380'],
      ['6 popeyes classic bone in wings', 'popeyes-classic-bone-in-wings-6-pcs 1 640'],
      ['3 arbys chicken tenders', 'arbys-chicken-tenders-3 1 370'],
      ['4 piece culvers original chicken tenders', 'culvers-original-chicken-tenders-4-piece 1 520'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
  it('a count of one piece the chain also sells in packs falls through', () => {
    for (const l of ['6 wings from popeyes', '6 popeyes wings', '10 popeyes wings', '2 popeyes wings']) {
      expect([l, fire(l)]).toEqual([l, 'hit:pack-printed']);
    }
  });
  it('one piece of a pack falls through', () => {
    for (const l of ['chick fil a nugget', 'a chick fil a nugget', '1 chick fil a nugget', 'one chick fil a nugget', 'a little caesars bbq caesar wing']) {
      expect([l, fire(l)]).toEqual([l, 'hit:one-of-pack']);
    }
  });
  it('pieces with no printed pack, a count of no printed pack, and orders of a pack as typed bill as before', () => {
    for (const [l, r] of [
      ['6 slim chickens buffalo wings', 'slim-chickens-buffalo-wing 6 432'],
      ['3 canes chicken fingers', 'raising-canes-chicken-finger 3 390'],
      ['2 el pollo loco chicken legs', 'el-pollo-loco-chicken-leg 2 220'],
      ['chick fil a nuggets', 'chick-fil-a-nuggets 1 250'],
      ['16 chick fil a nuggets', 'hit:piece-count'],
      ['2 del taco caramel cheesecake bites (2 pc.)', 'del-taco-caramel-cheesecake-bites-2-pc 2 820'],
      ['3 el pollo loco tacos al carbon', 'el-pollo-loco-taco-al-carbon 3 510'],
    ]) expect([l, fire(l)]).toEqual([l, r]);
  });
});
