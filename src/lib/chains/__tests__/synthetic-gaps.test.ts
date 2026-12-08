import { buildChainMenus, chainLaneDecision, readChainLine, sizeNotOnRow } from '../reader';
import { checkAtwater } from '../snapshot';
import { SYNTH, chain, item, panel } from './synthetic-menus';

// s483 MENUS-PRIVATE R3-i (refute-menus3): four reader rules that only the real-menu suites pinned, re-pinned on INVENTED rows
// before those suites leave the public repo. Each test here fails on the mutation named in its title and on nothing else.
const fire = (line: string) => {
  const r = chainLaneDecision(line, SYNTH);
  return r.wire ? `${r.wire.foodId.replace(/^chain_[a-z-]+-zz_/, '')} ${r.wire.quantity} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
};
const BRIMBLE = buildChainMenus([chain('brimble-zz', 'Brimble', [
  item('snorf-vinaigrette-whole', 'Snorf Vinaigrette', 287, { variant: 'size=whole', servingG: null }),
  item('snorf-vinaigrette-half', 'Snorf Vinaigrette', 147, { variant: 'size=half', servingG: null }),
  item('kids-snorf-bites', 'Kids Snorf Bites', 237, { servingG: 93 }),
])]);

describe('synthetic: rules the real-menu suites alone pinned (s483 MENUS-PRIVATE R3-i)', () => {
  it('the unit piece is a count: N piece of a printed N-pack bills that pack once (PIECE-VS-PACK pieceUnit)', () => {
    for (const [l, r] of [['8 piece zorblax snibbets', '8-ct-snibbets 1 307'], ['3 piece zorblax zibber tenders', 'zibber-tenders-3 1 417']]) {
      expect([l, fire(l)]).toEqual([l, r]);
    }
  });
  it('a vinaigrette, like a dressing, is never the whole default (BARE-NAMES NO_WHOLE_DEFAULT)', () => {
    expect(readChainLine('brimble snorf vinaigrette', BRIMBLE).kind).toBe('ambiguous');
    const d = readChainLine('brimble whole snorf vinaigrette', BRIMBLE);
    expect(d.kind === 'hit' ? d.item.key : d.kind).toBe('snorf-vinaigrette-whole');
  });
  it('a row NAMED for kids (no menu=kids variant) is a kids row: kid typed is its own size (KIDS isKidsRow)', () => {
    const kids = BRIMBLE.rowsBySlug.get('brimble-zz')!.find(r => r.item.key === 'kids-snorf-bites')!.item;
    expect(sizeNotOnRow(kids, ['kid', 'snorf', 'bite'])).toBe(false);
  });
  it('an Atwater mismatch below the minimum kcal is no problem (snapshot ATWATER_MIN_KCAL)', () => {
    const s = chain('brimble-zz', 'Brimble', [item('mint', 'Snorf Mint', 13, { panel: panel(13, { proteinG: 3, carbsG: 3, fatG: 3 }) })]);
    expect(checkAtwater(s)).toEqual([]);
    s.items[0].panel = panel(23, { proteinG: 3, carbsG: 3, fatG: 3 });
    expect(checkAtwater(s)).toHaveLength(1);
  });
});
