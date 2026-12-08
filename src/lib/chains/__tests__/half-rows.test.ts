import { sandwichFraction } from '../reader';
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

describe('sandwichFraction (synthetic rows)', () => {
  it('sandwichFraction reads only a printed 1/N of a sandwich', () => {
    expect(sandwichFraction(row('serving=1/2 sandwich'))).toBe(2);
    for (const v of ['serving=1 sandwich', 'serving=1/5 pizza;size=medium', 'size=half', null]) expect([v, sandwichFraction(row(v))]).toEqual([v, null]);
  });
});
