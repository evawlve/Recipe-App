import { chainLaneDecision, readChainLine } from '../reader';
import { SYNTH } from './synthetic-menus';

// s483 SYNTHETIC-MENUS: every reader mechanism, on INVENTED chains (./synthetic-menus.ts), read as the parse route reads a
// real chain line. A real chain is in the parser's brand lexicon, so its line is BRAND-LED in `parseIngredientLine()`: the
// qualifier and unit-hint strips are skipped (`zorblax large hand flumped quuxcheese slice` keeps `large` and `slice`). The
// invented chains are in no lexicon, so this suite tells the parser, and only in this file, that they are brands. The
// lexicon itself is untouched (`synthetic-menus.test.ts` pins that no invented name is a brand). The unbranded read is
// `synthetic-menus.test.ts`.
jest.mock('../../mapping/brand-detector', () => {
  const actual = jest.requireActual('../../mapping/brand-detector');
  const brands = ['plombitz pizza', 'plombitzpizza', 'seven zorbs', 'zorb lax', 'zorblaxs', 'zorblax', 'zorby', 'quelvorys', 'quelvory', 'drabnik', 'vexlund'];
  return {
    ...actual,
    detectBrandInQuery: (line: string) => {
      const t = ` ${String(line).toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
      const hit = brands.find(b => t.includes(` ${b} `));
      return hit ? { isBranded: true, matchedBrand: hit } : actual.detectBrandInQuery(line);
    },
  };
});

const fire = (line: string) => {
  const r = chainLaneDecision(line, SYNTH);
  return r.wire ? `${r.wire.foodId.replace(/^chain_[a-z-]+-zz_/, '')} ${r.wire.quantity} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
};
const each = (cases: string[][]) => { for (const [l, r] of cases) expect([l, fire(l)]).toEqual([l, r]); };

describe('synthetic: match, sizes and the wire (brand-led)', () => {
  it('fires exact and set, reports subset and ambiguous, never fires them', () => {
    each([['zorblax glorp stack', 'glorp-stack 1 1086'], ['glorp stack zorblax', 'glorp-stack 1 1086'], ['zorblax stack', 'ambiguous'],
      ['zorblax glorp fries', 'glorp-fries-regular 1 236'], ['zorblax fizzwater', 'fizzwater-medium 1 212']]);
  });
  it('a typed size must be the row\'s own, leading or inside the name; kid needs a kids row', () => {
    each([['large zorblax glorp fries', 'glorp-fries-large 1 311'], ['zorblax large glorp fries', 'glorp-fries-large 1 311'],
      ['medium zorblax glorp fries', 'hit:size-not-on-menu'], ['large zorblax glorp stack', 'hit:size-not-on-menu'],
      ['regular zorblax glorp stack', 'glorp-stack 1 1086'], ['zorblax kids glorp fries', 'glorp-fries-kids 1 107'],
      ['zorblax kids glorp stack', 'hit:size-not-on-menu'], ['zorblax small fizzwater', 'fizzwater-small 1 158'],
      ['zorblax fizzwater large', 'fizzwater-large 1 313'], ['zorblax xl fizzwater', 'no-item']]);
    const lead = chainLaneDecision('large zorblax glorp fries', SYNTH).wire!;
    const mid = chainLaneDecision('zorblax large glorp fries', SYNTH).wire!;
    expect(lead.unit).toBe('');
    expect({ ...lead, rawText: '' }).toEqual({ ...mid, rawText: '' });
  });
  it('Spanish sizes are read only when the words as typed find no dish', () => {
    each([['zorblax glorp fries grande', 'glorp-fries-large 1 311'], ['zorblax wumpus grande', 'wumpus-grande 1 311'],
      ['chico zorblax glorp stack', 'hit:size-not-on-menu']]);
  });
  it('bills qty x multiplier; a count unit other than serving or a size, a volume and a weight with no grams fall through', () => {
    // `Half a` (capital) parses as qty 1 x multiplier 0.5, `half a` as qty 0.5: both bill half.
    each([['half a zorblax glorp stack', 'glorp-stack 0.5 543'], ['Half a zorblax glorp stack', 'glorp-stack 0.5 543'], ['2 slices zorblax glorp stack', 'hit:unit-not-a-serving'],
      ['1 serving of zorblax glorp stack', 'glorp-stack 1 1086'], ['12 fl oz zorblax fizzwater', 'hit:measured-volume'],
      ['100g zorblax glorp stack', 'glorp-stack 100 245.7'], ['100g zorblax mumblebean biscuit', 'hit:measured-no-grams'],
      ['zorblax wumpus taco', 'hit:macros-unpublished'], ['a whole zorblax glorp stack', 'hit:unit-not-a-serving']]);
    expect(chainLaneDecision('zorblax mumblebean biscuit', SYNTH).wire!.portionEstimated).toBe(true);
  });
});

describe('synthetic: a whole pie and a slice (SLICE-VS-PIE)', () => {
  it('a fraction row bills N x the row when the words name the pie, as one pizza', () => {
    each([['drabnik megazza pizza', 'hit:pie-unsaid'], ['a medium drabnik megazza pizza', 'megazza-medium 1 1890'],
      ['large drabnik megazza pizza', 'megazza-large 1 2128'], ['drabnik megazza pie', 'megazza-medium 1 1890'],
      ['half a drabnik megazza pizza', 'megazza-medium 0.5 945'], ['2 whole drabnik megazza pizzas', 'megazza-medium 2 3780'],
      ['drabnik medium hand flumped megazza pizza', 'megazza-medium 1 1890']]);
    const w = chainLaneDecision('a whole drabnik megazza', SYNTH).wire!;
    expect([w.nutrition.calories, w.grams, w.unit, w.foodName, w.servingOptions[0]]).toEqual(
      [1890, 670, '', 'Megazza (hand flumped, medium)', { label: '1 pizza', grams: 670, type: 'count', isDefault: true }]);
  });
  it('no pie word or a slice falls through; a serving or a weight bills the printed fraction', () => {
    each([['drabnik megazza', 'hit:pie-unsaid'], ['2 drabnik megazza', 'hit:pie-unsaid'], ['a slice of drabnik megazza', 'hit:unit-not-a-serving'],
      ['1 serving of drabnik megazza', 'megazza-medium 1 378'], ['1 serving of drabnik megazza pizza', 'megazza-medium 1 378'],
      ['100g drabnik megazza', 'megazza-medium 100 282.1']]);
  });
  it('a pie word moves nothing that is not a fraction row', () => {
    each([['plombitz pizza classic pepperwump pizza', 'classic-pepperwump-pizza 1 3036'], ['drabnik pasta glorp', 'pasta-glorp 1 574'],
      ['a whole plombitz pizza classic pepperwump pizza', 'hit:unit-not-a-serving'], ['drabnik large cheese pizza', 'no-item']]);
    expect(chainLaneDecision('a whole drabnik pizza', SYNTH).fires).toBe(false);
  });
});

describe('synthetic: a sandwich printed per half (SANDWICH-WHOLE)', () => {
  it('a sandwich is two printed halves, as one sandwich; the count is of sandwiches', () => {
    each([['a drabnik grotto sandwich', 'grotto-half 1 456'], ['a whole drabnik grotto', 'grotto-half 1 456'],
      ['half a drabnik grotto sandwich', 'grotto-half 0.5 228'], ['2 drabnik grotto sandwiches', 'grotto-half 2 912'],
      ['1.5 drabnik grotto sandwiches', 'grotto-half 1.5 684']]);
    const w = chainLaneDecision('a drabnik grotto sandwich', SYNTH).wire!;
    expect([w.quantity, w.unit, w.grams, w.foodName, w.servingOptions[0]]).toEqual([1, '', 192, 'Grotto', { label: '1 sandwich', grams: 192, type: 'count', isDefault: true }]);
  });
  it('the printed half, a serving and a weight bill as before; no sandwich word, a size or a pizza falls through', () => {
    each([['drabnik grotto 1/2 sandwich', 'grotto-half 1 228'], ['1 serving drabnik grotto sandwich', 'grotto-half 1 228'],
      ['200 g drabnik grotto sandwich', 'grotto-half 200 475'], ['drabnik grotto', 'hit'], ['drabnik grotto sandwiches', 'hit:count-unsaid'],
      ['a whole large drabnik grotto', 'hit:size-not-on-menu'], ['drabnik philly wumpus', 'hit:pie-unsaid'], ['drabnik grotto sub', 'no-item'],
      ['2 drabnik grotto 1/2 sandwiches', 'no-item'], ['2 halves of a drabnik grotto sandwich', 'hit'], ['a drabnik grotto sandwich 1 serving', 'hit'],
      ['drabnik philly wumpus pizza', 'hit:pie-unsaid'], ['a drabnik philly wumpus sandwich', 'philly-wumpus-half 1 752']]);
  });
});

describe('synthetic: pizza names the dish, the other words name the amount (PIE-WORD)', () => {
  it('a bare name with pizza, a, 1, one, a plural or a count alone falls through', () => {
    each([['a drabnik megazza pizza', 'hit:pie-unsaid'], ['1 drabnik megazza pizza', 'hit:pie-unsaid'], ['one drabnik megazza pizza', 'hit:pie-unsaid'],
      ['drabnik megazza pizzas', 'hit:pie-unsaid'], ['pizza drabnik megazza', 'hit:pie-unsaid'], ['drabnik hand flumped megazza pizza', 'hit:pie-unsaid'],
      ['drabnik thin wobble megazza pizza', 'hit:pie-unsaid'], ['2 drabnik megazza pizzas', 'hit:pie-unsaid'], ['two drabnik megazza pizzas', 'hit:pie-unsaid'],
      ['8 drabnik megazza pizza', 'hit:pie-unsaid'], ['2 drabnik thin wobble megazza pizzas', 'hit:pie-unsaid'], ['dos pizzas drabnik megazza', 'hit:pie-unsaid']]);
  });
  it('whole, entire, pie, the row\'s own size and a share below one name the pie', () => {
    each([['a whole drabnik megazza pizza', 'megazza-medium 1 1890'], ['an entire drabnik megazza pizza', 'megazza-medium 1 1890'],
      ['the whole drabnik megazza pizza', 'megazza-medium 1 1890'], ['drabnik megazza pizza whole', 'megazza-medium 1 1890'],
      ['an entire drabnik megazza', 'megazza-medium 1 1890'], ['2 drabnik megazza pies', 'megazza-medium 2 3780'],
      ['drabnik large megazza pizza', 'megazza-large 1 2128'], ['2 large drabnik megazza pizzas', 'megazza-large 2 4256'],
      ['tres cuartos de pizza drabnik megazza', 'megazza-medium 0.75 1417.5'], ['1/2 drabnik megazza pizza', 'megazza-medium 0.5 945'],
      ['half a large drabnik megazza pizza', 'megazza-large 0.5 1064'], ['drabnik medium philly wumpus pizza', 'philly-wumpus-medium 1 2555'],
      ['a whole drabnik thin wobble megazza pizza', 'megazza-thin-wobble 1 1128'], ['2 whole drabnik thin wobble megazza pizzas', 'megazza-thin-wobble 2 2256']]);
  });
  it('a personal size is typed, so it names its own whole pie; it is never the default', () => {
    each([['drabnik personal megazza pizza', 'megazza-personal 1 696'], ['a personal drabnik megazza pizza', 'megazza-personal 1 696'],
      ['drabnik personal megazza', 'hit:pie-unsaid']]);
  });
  it('no pizza word, a slice, a serving, a weight, Spanish and the other dishes are as before', () => {
    each([['drabnik large megazza', 'hit:pie-unsaid'], ['half a drabnik megazza', 'hit:pie-unsaid'], ['2 slices drabnik megazza pizza', 'hit:unit-not-a-serving'],
      ['3 slices of a large drabnik megazza pizza', 'hit:unit-not-a-serving'], ['300g drabnik megazza pizza', 'megazza-medium 300 846.3'],
      ['una pizza de drabnik megazza', 'no-item'], ['una rebanada de pizza drabnik megazza', 'hit:unit-not-a-serving'],
      ['drabnik megazza pizza grande', 'no-item'], ['drabnik 10 inch megazza pizza', 'no-item'], ['a whole drabnik philly wumpus', 'philly-wumpus-medium 1 2555'],
      ['plombitz pizza classic pepperwump pizza', 'classic-pepperwump-pizza 1 3036'], ['plombitz pizza glorpstick', 'glorpstick 1 151']]);
    const w = chainLaneDecision('300g drabnik megazza pizza', SYNTH).wire!;
    expect([w.foodName, w.servingOptions[0].label]).toEqual(['Megazza (hand flumped, medium)', '1 pizza']);
  });
});

describe('synthetic: a shareable (SHARE-PLATTER)', () => {
  it('no word for the order, a serving or a piece count falls through', () => {
    each([['zorblax glorp eggrolls', 'hit:platter-unsaid'], ['1 zorblax glorp eggroll', 'hit:platter-unsaid'],
      ['1 serving of zorblax glorp eggrolls', 'hit:platter-unsaid'], ['2 zorblax glorp eggrolls', 'hit:platter-unsaid']]);
  });
  it('the order, the platter or a share of it bills that share of the whole dish', () => {
    each([['an order of zorblax glorp eggrolls', 'glorp-eggrolls 1 432'], ['a whole order of zorblax glorp eggrolls', 'glorp-eggrolls 1 432'],
      ['zorblax glorp eggrolls platter', 'glorp-eggrolls 1 432'], ['half the order of zorblax glorp eggrolls', 'glorp-eggrolls 0.5 216'],
      ['half order of zorblax glorp eggrolls', 'glorp-eggrolls 0.5 216'], ['2 orders of zorblax glorp eggrolls', 'glorp-eggrolls 2 864'],
      ['the entire zorblax glorp eggrolls', 'glorp-eggrolls 1 432'], ['half zorblax glorp eggrolls', 'glorp-eggrolls 0.5 216'],
      ['1/4 zorblax glorp eggrolls', 'glorp-eggrolls 0.25 108'], ['an order of zorblax glorp stack', 'glorp-stack 1 1086']]);
    const w = chainLaneDecision('half order of zorblax glorp eggrolls', SYNTH).wire!;
    expect([w.foodName, w.unit, w.quantity, w.servingOptions[0].label]).toEqual(['Glorp Eggrolls', '', 0.5, '1 order']);
  });
});

describe('synthetic: pieces and packs (PIECES, PIECE-VS-PACK)', () => {
  it('the singular bills one piece, a typed count of 2 or more that many; a plural with no count falls through', () => {
    each([['plombitz pizza glorpstick', 'glorpstick 1 151'], ['3 plombitz pizza glorpsticks', 'glorpstick 3 453'],
      ['plombitz pizza glorpsticks', 'hit:count-unsaid'], ['1 serving of plombitz pizza glorpsticks', 'glorpstick 1 151'],
      ['plombitz pizza zentacular cookie slice', 'zentacular-cookie 1 149'], ['2 plombitz pizza zentacular cookie slices', 'zentacular-cookie 2 298'],
      ['plombitz pizza zentacular cookie', 'hit'], ['3 zorblax frobble fingers', 'frobble-finger 3 684'], ['zorblax frobble fingers', 'hit:count-unsaid'],
      ['2 zorblax frobble fingers', 'frobble-finger 2 456'], ['zorblax glorp roll (2 rolls)', 'glorp-roll-2-rolls 1 234']]);
  });
  it('a count the menu prints as a pack bills that pack once', () => {
    each([['8 zorblax snibbets', '8-ct-snibbets 1 682'], ['12 snibbets from zorblax', '12-ct-snibbets 1 1051'],
      ['6 zorblax blorft wings', 'blorft-wings-6-pcs 1 416'], ['6 blorft wings from zorblax', 'blorft-wings-6-pcs 1 416'],
      ['3 zorblax zibber tenders', 'zibber-tenders-3 1 576']]);
  });
  it('a count of one piece the chain also sells in packs, and one piece of a pack, fall through', () => {
    each([['10 zorblax blorft wings', 'hit:pack-printed'], ['2 zorblax blorft wings', 'hit:pack-printed'],
      ['zorblax snibbet', 'hit:one-of-pack'], ['a zorblax snibbet', 'hit:one-of-pack'], ['one zorblax snibbet', 'hit:one-of-pack']]);
  });
  it('a pack of no printed count, orders of a printed pack, a piece with no pack and a count beside a singular head bill as before', () => {
    each([['16 zorblax snibbets', 'hit:piece-count'], ['zorblax snibbets', 'snibbets 1 682'], ['zorblax blorft wing', 'blorft-wing 1 68'],
      ['2 zorblax quux bites (2 pc.)', 'quux-bites-2-pc 2 1436'], ['zorblax 5 ct snibbet kids meal', '5-ct-snibbet-kids-meal 1 238'],
      ['5 zorblax snibbet kids meal', 'hit']]);
  });
});

describe('synthetic: a printed removal row (REMOVAL-CLAUSE)', () => {
  it('fires wherever the chain word and the trading name sit, for every printed negator', () => {
    each([['quelvory crunch salad no pecans', 'crunch-salad-no-pecans-whole 1 583'], ['quelvory crunch salad - no pecans', 'crunch-salad-no-pecans-whole 1 583'],
      ['crunch salad - no pecans quelvory', 'crunch-salad-no-pecans-whole 1 583'], ['crunch salad - no pecans quelvory bread', 'crunch-salad-no-pecans-whole 1 583'],
      ['quelvory crunch salad with no pecans', 'crunch-salad-no-pecans-whole 1 583'], ['half a quelvory crunch salad no pecans', 'crunch-salad-no-pecans-whole 0.5 291.5'],
      ['zorblax crunch stack no cheese', 'crunch-stack-no-cheese 1 366'], ['2 zorblax crunch stacks no cheese', 'crunch-stack-no-cheese 2 732'],
      ['quelvory plum salad without pecans', 'plum-salad-without-pecans 1 747'], ['plum salad without pecans quelvory bread', 'plum-salad-without-pecans 1 747']]);
  });
  it('a removal the row does not print, or a negator no menu prints, falls through', () => {
    each([['zorblax quib brown scramble bowl quib browns no glorp', 'hit:removal'], ['zorblax crunch stack no pickles', 'no-item'],
      ['quelvory crunch salad no croutons', 'no-item'], ['quelvory plum salad minus pecans', 'no-item'], ['quelvory plum salad', 'plum-salad 1 844']]);
  });
});

describe('synthetic: whole and half, soups and the trading name (BARE-NAMES, SOUP-WORDS, BREAD-SPELLING)', () => {
  it('a bare name of a whole and half pair bills the whole; half a ... is half of it; the typed half or whole is that row', () => {
    each([['quelvory zest salad', 'zest-salad-whole 1 464'], ['half a quelvory zest salad', 'zest-salad-whole 0.5 232'],
      ['2 quelvory zest salads', 'zest-salad-whole 2 928'], ['quelvory half zest salad', 'zest-salad-half 1 258'],
      ['a half quelvory zest salad', 'zest-salad-half 1 258'], ['quelvory whole zest salad', 'zest-salad-whole 1 464'],
      ['a whole quelvory zest salad', 'zest-salad-whole 1 464']]);
    const w = chainLaneDecision('quelvory zest salad', SYNTH).wire!;
    expect([w.quantity, w.unit, w.foodName, w.servingOptions, w.portionEstimated]).toEqual(
      [1, '', 'Zest Salad (whole)', [{ label: '1 serving', grams: 232, type: 'count', isDefault: true }], true]);
  });
  it('a dressing is never guessed; its typed half or whole is that row', () => {
    each([['quelvory wumpus dressing', 'ambiguous'], ['quelvory dressing - wumpus', 'ambiguous'], ['2 quelvory wumpus dressings', 'ambiguous'],
      ['a side of quelvory wumpus dressing', 'ambiguous'], ['quelvory half wumpus dressing', 'dressing-wumpus-half 1 282'], ['quelvory whole wumpus dressing', 'dressing-wumpus-whole 1 576']]);
  });
  it('a soup with no vessel named is never guessed', () => {
    each([['quelvory mumblebean', 'ambiguous'], ['quelvory mumblebean soup', 'hit'], ['half a quelvory mumblebean', 'ambiguous'],
      ['large quelvory mumblebean', 'ambiguous'], ['8 oz quelvory mumblebean', 'ambiguous'], ['a whole quelvory mumblebean', 'ambiguous'],
      ['a small cup of quelvory mumblebean', 'hit:size-not-on-menu']]);
  });
  it('the words that name the vessel pick the row, and the count is of that vessel', () => {
    each([['a cup of quelvory mumblebean', 'mumblebean-cup 1 269'], ['1 cup quelvory mumblebean', 'mumblebean-cup 1 269'],
      ['a cup of quelvory mumblebean soup', 'mumblebean-cup 1 269'], ['quelvory mumblebean soup cup', 'mumblebean-cup 1 269'],
      ['2 cups of quelvory mumblebean', 'mumblebean-cup 2 538'], ['half a cup of quelvory mumblebean', 'mumblebean-cup 0.5 134.5'],
      ['a bowl of quelvory mumblebean', 'mumblebean-bowl 1 392'], ['2 bowls of quelvory mumblebean', 'mumblebean-bowl 2 784'],
      ['quelvory mumblebean soup bowl', 'mumblebean-bowl 1 392'], ['a cup of quelvory kids grotto mac', 'grotto-mac-cup-kids 1 381']]);
    const w = chainLaneDecision('a cup of quelvory mumblebean', SYNTH).wire!;
    expect([w.quantity, w.unit, w.foodName, w.servingOptions[0].label]).toEqual([1, '', 'Mumblebean (cup)', '1 serving']);
  });
  it('a bread bowl is the printed bread bowl only when the words say bread bowl', () => {
    each([['quelvory mumblebean bread bowl', 'mumblebean-bread-bowl 1 1378'], ['quelvory mumblebean in a bread bowl', 'mumblebean-bread-bowl 1 1378'],
      ['quelvory bread bowl mumblebean', 'mumblebean-bread-bowl 1 1378'], ['quelvory grotto mac bread bowl', 'grotto-mac-bread-bowl 1 1568'],
      ['quelvory grotto mac bowl with bread', 'hit:bread-bowl-unsaid'], ['quelvory bread grotto mac bowl with bread', 'hit:bread-bowl-unsaid']]);
  });
  it('a cup or bowl printed in a dish name is no vessel row', () => {
    each([['a cup of zorblax fogchowder', 'hit:measured-volume'], ['a bowl of zorblax glorp rice', 'hit:unit-not-a-serving']]);
  });
  it('the trading name after the spelling is no dish word, unless a row prints it before the next word', () => {
    each([['quelvory bread mumblebean soup bowl', 'mumblebean-bowl 1 392'], ['quelvory bread mumblebean bowl', 'mumblebean-bowl 1 392'],
      ['a cup of quelvory bread mumblebean', 'mumblebean-cup 1 269'], ['2 bowls of quelvory bread mumblebean', 'mumblebean-bowl 2 784'],
      ['mumblebean soup bowl from quelvory bread', 'mumblebean-bowl 1 392'], ['mumblebean soup bowl quelvory bread', 'mumblebean-bowl 1 392'],
      ['quelvory bread zest salad', 'zest-salad-whole 1 464'], ['half a quelvory bread zest salad', 'zest-salad-whole 0.5 232'],
      ['quelvory bread portion twistlet', 'bread-portion-twistlet 1 248'], ['quelvory bread mumblebean bread bowl', 'mumblebean-bread-bowl 1 1378']]);
  });
});

describe('synthetic: a typed variant and a slice row (PIZZAHUT-SLICE-FIRE)', () => {
  it('size, crust and dish name one slice; a crust with no size takes the default size', () => {
    each([['plombitz pizza large hand flumped quuxcheese slice', 'quuxcheese-slice-large-ht 1 308'], ['plombitz pizza large thin crisp quuxcheese slice', 'quuxcheese-slice-large-tc 1 288'],
      ['plombitz pizza medium thin crisp pepperwump slice', 'pepperwump-slice-medium-tc 1 171'], ['plombitz pizza hand flumped quuxcheese slice', 'quuxcheese-slice-medium-ht 1 219']]);
  });
  it('a count, the unit slice and the word pizza bill that many slices; the chain\'s own pizza is never read out', () => {
    each([['2 plombitz pizza large hand flumped pepperwump slices', 'pepperwump-slice-large-ht 2 522'],
      ['a slice of plombitz pizza large hand flumped pepperwump pizza', 'pepperwump-slice-large-ht 1 261'],
      ['2 slices of plombitz pizza large hand flumped pepperwump pizza', 'pepperwump-slice-large-ht 2 522'],
      ['3 slices plombitz pizza medium hand flumped quuxcheese pizza', 'quuxcheese-slice-medium-ht 3 657'],
      ['plombitz pizza large hand flumped pepperwump pizza slice', 'pepperwump-slice-large-ht 1 261']]);
    const w = chainLaneDecision('2 slices of plombitz pizza large hand flumped pepperwump pizza', SYNTH).wire!;
    expect([w.quantity, w.unit, w.servingOptions[0].label]).toEqual([2, '', '1 serving']);
  });
  it('no crust is guessed, a pizza is never a slice, and some slices are no count', () => {
    each([['plombitz pizza large quuxcheese slice', 'ambiguous'], ['plombitz pizza quuxcheese slice', 'ambiguous'],
      ['plombitz pizza large hand flumped pepperwump pizza', 'no-item'], ['plombitz pizza large hand flumped pepperwump slices', 'hit:count-unsaid'],
      ['plombitz pizza small hand flumped pepperwump slice', 'hit:size-not-on-menu']]);
    expect(chainLaneDecision('plombitz pizza pepperwump pizza', SYNTH).fires).toBe(false);
  });
});

describe('synthetic: chain words (CHIPOTLE-IN-NAME, SPELLINGS, ALIASES, number-word brands)', () => {
  it('a dish name that prints another chain reads its own chain; another chain word still refuses', () => {
    each([['zorblax vexlund melt', 'vexlund-melt 1 624'], ['vexlund melt from zorblax', 'vexlund-melt 1 624'],
      ['vexlund glorp burrito', 'glorp-burrito 1 441'], ['vexlund melt', 'no-item'], ['zorblax glorp burrito from vexlund', 'no-item'],
      ['vexlund glorp burrito from quelvory', 'other-chain'], ['zorblax wendys melt', 'other-chain']]);
    expect(readChainLine('vexlund glorp burrito from quelvory', SYNTH)).toMatchObject({ kind: 'other-chain' });
  });
  it('a no-space, possessive or short spelling reaches its chain; a chain named twice is named once', () => {
    each([['zorblaxs glorp stack', 'glorp-stack 1 1086'], ["zorblax's glorp stack", 'glorp-stack 1 1086'], ['zorb lax glorp stack', 'glorp-stack 1 1086'],
      ['zorby glorp stack', 'glorp-stack 1 1086'], ['plombitzpizza glorpstick', 'glorpstick 1 151'], ["quelvory's zest salad", 'zest-salad-whole 1 464'],
      ['zorblax zorby sauce', 'zorby-sauce 1 253'], ['zorby sauce', 'zorby-sauce 1 253'], ['zorblax sauce', 'zorby-sauce 1 253'], ['zorbys sauce', 'no-chain'],
      ['zorblax zorbos fizz', 'zorbos-fizz 1 102'], ['zorblax zorbo’s fizz', 'zorbos-fizz 1 102']]);
  });
  it('a brand whose first word is a number word is the chain spelled out, and a count as a digit', () => {
    each([['seven zorbs quux burger', 'quux-burger 1 782'], ['7 zorbs quux burger', 'no-chain']]);
  });
});

describe('synthetic: the card name (CHAIN-COUNT-DISPLAY)', () => {
  it('a value the name already prints is not shown again; one it does not print still shows', () => {
    const name = (line: string) => chainLaneDecision(line, SYNTH).wire?.foodName ?? null;
    expect(name('zorblax boneless bits 3 pieces')).toBe('Boneless Bits (3 pieces)');
    expect(name('zorblax glorp tots 1/4 of tots')).toBe('Glorp Tots (1/4 of tots)');
    expect(name('zorblax root fizz')).toBe('Root Fizz, Large');
    expect(name('zorblax glorp pot')).toBe('Glorp Pot (1 pot)');
    expect(name('zorblax glorp fries')).toBe('Glorp Fries (regular)');
    expect(name('a whole drabnik megazza')).toBe('Megazza (hand flumped, medium)');
  });
});
