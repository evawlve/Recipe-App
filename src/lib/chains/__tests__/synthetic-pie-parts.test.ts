import { chainLaneDecision } from '../reader';
import { SYNTH } from './synthetic-menus';

// s483 PIE-WORD r2: a part word never names the pie. Read UNBRANDED, as the parse route reads a chain spelling the reader
// knows but the brand lexicon does not (an alias): the parser then strips some part words out of the name (`2 ... pizza
// pieces`, `(slices)`, `a large slice of ...`), so the reader reads them from the typed line. No brand mock in this file.
const fire = (line: string) => {
  const r = chainLaneDecision(line, SYNTH);
  return r.wire ? `${r.wire.foodId.replace(/^chain_[a-z-]+-zz_/, '')} ${r.wire.quantity} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
};
const each = (cases: string[][]) => { for (const [l, r] of cases) expect([l, fire(l)]).toEqual([l, r]); };

describe('synthetic, unbranded: a slice or a piece of a pizza is never the pie (PIE-WORD)', () => {
  it('a part word anywhere in the line falls through, with a count, a size or a share', () => {
    each([['3 drabnik megazza pizza slices', 'hit:pie-unsaid'], ['2 drabnik megazza pizza pieces', 'hit:pie-unsaid'],
      ['2 drabnik megazza pizza (slices)', 'hit:pie-unsaid'], ['a large slice of drabnik megazza pizza', 'hit:pie-unsaid'],
      ['two large slices drabnik megazza pizza', 'hit:pie-unsaid'], ['large drabnik megazza pizza slice', 'hit:pie-unsaid'],
      ['half a drabnik megazza pizza slice', 'hit:pie-unsaid'], ['1/2 drabnik megazza pizza slice', 'hit:pie-unsaid'],
      ['drabnik personal megazza pizza slice', 'hit:pie-unsaid'], ['a large piece of drabnik megazza pizza', 'hit:pie-unsaid'],
      ['half a drabnik megazza pizza piece', 'hit:pie-unsaid']]);
  });
  it('the same words without a part word name the pie as in the brand-led read', () => {
    each([['half a drabnik megazza pizza', 'megazza-medium 0.5 945'], ['a whole drabnik megazza pizza', 'megazza-medium 1 1890'],
      ['large drabnik megazza pizza', 'megazza-large 1 2128'], ['drabnik personal megazza pizza', 'megazza-personal 1 696'],
      ['8 drabnik megazza pizza', 'hit:pie-unsaid']]);
  });
});
