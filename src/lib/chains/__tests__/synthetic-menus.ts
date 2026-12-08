import { buildChainMenus, type ChainWords } from '../reader';
import type { ChainItem, ChainSnapshot, Panel } from '../snapshot';

/**
 * SYNTHETIC chain menus (s483 SYNTHETIC-MENUS). The real menus leave the public repo (Diego 2026-12-07, "option b"), so
 * every reader mechanism is gated here on INVENTED chains: invented chain names, invented dish words, invented numbers.
 * Nothing in this file is any chain's published content, and nothing here may ever be copied from a real menu.
 *  - Chain names and dish words are invented (`zorblax`, `quelvory`, `snibbet`, ...): none is in a brand list, a real
 *    menu or another tracked file (measured when the row was cut). Slugs end in `-zz` (a country code no chain uses).
 *  - Only the STRUCTURAL words a mechanism reads are real English: sizes, `slice`, `pizza`, `sandwich`, `cup`, `bowl`,
 *    `bread bowl`, `soup`, `salad`, `dressing`, `wings`, `no`, `without`, `w/`, counts (`8 ct`, `(6 pcs)`).
 *  - Tests only. The loader reads `*.json` from `CHAIN_MENUS_DIR` and this is a `.ts` module no production file imports
 *    (`synthetic-menus.test.ts` pins both), so an invented chain can never reach the parse route or a brand list.
 */

export const panel = (kcal: number | null, over: Partial<Panel> = {}): Panel => ({
  kcal, proteinG: 20, carbsG: 40, fatG: 15, satFatG: 5, transFatG: 0,
  cholesterolMg: 40, sodiumMg: 800, fiberG: 3, sugarG: 6, addedSugarG: null, ...over,
});
export const item = (key: string, name: string, kcal: number | null, over: Partial<ChainItem> = {}): ChainItem => ({
  key, name, aliases: [], variant: null, servingG: 203, panel: panel(kcal), sourceId: 's', parts: [], ...over,
});
export const chain = (slug: string, chainName: string, items: ChainItem[]): ChainSnapshot => ({
  schemaVersion: 1, chain: slug, chainName, country: 'ZZ', route: 'pdf', sources: [], components: [], items, spotChecks: [],
});
const unmacro = { proteinG: null, carbsG: null, fatG: null };

/** A burger-and-chicken chain: sizes, drinks, packs and pieces (`8 ct`, `(6 pcs)`, a bare `(3)`, a kids pack), printed removals, a shareable,
 * a dish naming Vexlund, a curly apostrophe in a dish name. */
const ZORBLAX = chain('zorblax-zz', 'Zorblax', [
  item('glorp-stack', 'Glorp Stack', 507, { servingG: 253 }),
  item('glorp-fries-small', 'Glorp Fries', 237, { variant: 'size=small', servingG: 103 }),
  item('glorp-fries-regular', 'Glorp Fries', 337, { variant: 'size=regular', servingG: 143 }),
  item('glorp-fries-large', 'Glorp Fries', 487, { variant: 'size=large', servingG: 203 }),
  item('glorp-fries-kids', 'Glorp Fries', 197, { variant: 'menu=kids;size=small', servingG: 83 }),
  item('fizzwater-small', 'Fizzwater', 127, { variant: 'size=small', servingG: 353 }),
  item('fizzwater-medium', 'Fizzwater', 187, { variant: 'size=medium', servingG: 503 }),
  item('fizzwater-large', 'Fizzwater', 257, { variant: 'size=large', servingG: 703 }),
  item('wumpus-grande', 'Wumpus Grande', 267, { servingG: 123 }),
  item('root-fizz-large', 'Root Fizz, Large', 317, { variant: 'size=large', servingG: 703 }),
  item('snibbets', 'Snibbets', 307, { servingG: 123 }),
  item('8-ct-snibbets', '8 ct Snibbets', 307, { servingG: 123 }),
  item('12-ct-snibbets', '12 ct Snibbets', 457, { servingG: 183 }),
  item('5-ct-snibbet-kids-meal', '5 ct Snibbet Kids Meal', 437, { variant: 'menu=kids', servingG: 303 }),
  item('blorft-wing', 'Blorft Wing', 87, { servingG: 38 }),
  item('zibber-tenders-3', 'Zibber Tenders (3)', 417, { servingG: 143 }),
  item('glorp-roll-2-rolls', 'Glorp Roll (2 rolls)', 227, { servingG: 93 }),
  item('frobble-fingers-kids-2-pcs', 'Frobble Fingers (2 pcs)', 277, { variant: 'menu=kids', servingG: 103 }),
  item('zorbos-fizz', 'Zorbo’s Fizz', 157, { servingG: 353 }),
  item('blorft-wings-6-pcs', 'Blorft Wings (6 pcs)', 487, { servingG: 213 }),
  item('frobble-finger', 'Frobble Finger', 137, { servingG: 53 }),
  item('quux-bites-2-pc', 'Quux Bites (2 pc.)', 417, { servingG: 93 }),
  item('crunch-stack', 'Crunch Stack', 607, { servingG: 263 }),
  item('crunch-stack-no-cheese', 'Crunch Stack w/ No Cheese', 537, { servingG: 243 }),
  item('scramble-bowl-glorp-no-hash-browns', 'Hash Brown Scramble Bowl w/ Glorp - no hash browns', 367, { servingG: 223 }),
  item('glorp-eggrolls', 'Glorp Eggrolls', 937, { variant: 'serves=2-4', servingG: null }),
  item('boneless-bits-3', 'Boneless Bits (3 pieces)', 307, { variant: 'serving=3 pieces', servingG: 123 }),
  item('glorp-tots-quarter', 'Glorp Tots (1/4 of tots)', 247, { variant: 'serving=1/4 of tots', servingG: 103 }),
  item('glorp-pot', 'Glorp Pot', 417, { variant: 'serving=1 pot', servingG: 383 }),
  item('vexlund-melt', 'Vexlund Melt', 567, { servingG: 233 }),
  item('zorby-sauce', 'Zorby Sauce', 197, { servingG: 63 }),
  item('cup-of-fogchowder', 'Cup of Fogchowder', 217, { servingG: 243 }),
  item('glorp-rice-bowl', 'Glorp Rice Bowl', 657, { servingG: 403 }),
  item('wumpus-taco', 'Wumpus Taco', 177, { servingG: null, panel: panel(177, unmacro) }),
  item('mumblebean-biscuit', 'Mumblebean Biscuit', 207, { servingG: null }),
]);

/** A bakery chain trading as "Quelvory Bread": whole and half rows, a dressing, soups in a cup, a bowl and a bread bowl. */
const QUELVORY = chain('quelvory-zz', 'Quelvory', [
  item('zest-salad-whole', 'Zest Salad', 527, { variant: 'size=whole', servingG: null }),
  item('zest-salad-half', 'Zest Salad', 287, { variant: 'size=half', servingG: null }),
  item('dressing-wumpus-whole', 'Dressing - Wumpus', 327, { variant: 'size=whole', servingG: null }),
  item('dressing-wumpus-half', 'Dressing - Wumpus', 167, { variant: 'size=half', servingG: null }),
  item('mumblebean-cup', 'Mumblebean', 287, { variant: 'size=cup', servingG: 233 }),
  item('mumblebean-bowl', 'Mumblebean', 427, { variant: 'size=bowl', servingG: 343 }),
  item('mumblebean-bread-bowl', 'Mumblebean Soup - Bread Bowl', 937, { servingG: 503 }),
  item('grotto-mac-bowl', 'Grotto Mac', 987, { variant: 'size=bowl', servingG: 403 }),
  item('grotto-mac-cup-kids', 'Grotto Mac', 497, { variant: 'menu=kids;size=cup', servingG: 203 }),
  item('grotto-mac-bread-bowl', 'Grotto Mac - Bread Bowl', 1147, { servingG: 563 }),
  item('bread-portion-twistlet', 'Bread Portion Twistlet', 267, { servingG: 73 }),
  item('crunch-salad-whole', 'Crunch Salad', 767, { variant: 'size=whole', servingG: null }),
  item('crunch-salad-no-pecans-whole', 'Crunch Salad - No Pecans', 707, { variant: 'size=whole', servingG: null }),
  item('plum-salad', 'Plum Salad', 697, { servingG: 303 }),
  item('plum-salad-without-pecans', 'Plum Salad without Pecans', 607, { servingG: 283 }),
]);

/** A pizza chain that prints each pie per FRACTION (`serving=1/5 pizza`) and each sandwich per HALF. */
const DRABNIK = chain('drabnik-zz', 'Drabnik', [
  item('megazza-medium', 'Megazza', 427, { variant: 'crust=hand tossed;serving=1/5 pizza;size=medium', servingG: 153 }),
  item('megazza-large', 'Megazza', 387, { variant: 'crust=hand tossed;serving=1/8 pizza;size=large', servingG: 143 }),
  item('philly-wumpus-medium', 'Philly Wumpus', 377, { variant: 'crust=hand tossed;serving=1/5 pizza;size=medium', servingG: 148 }),
  item('philly-wumpus-half', 'Philly Wumpus (1/2 sandwich)', 387, { variant: 'serving=1/2 sandwich', servingG: 163 }),
  item('grotto-half', 'Grotto (1/2 sandwich)', 427, { variant: 'serving=1/2 sandwich', servingG: 166 }),
  item('pasta-glorp', 'Pasta Glorp', 597, { variant: 'serving=1 dish', servingG: 403 }),
]);

/** A pizza chain whose own name holds `pizza`: rows printed as ONE SLICE, a piece, a whole pie. */
const PLOMBITZ = chain('plombitz-pizza-zz', 'Plombitz Pizza', [
  item('quuxcheese-slice-large-ht', 'Quuxcheese Slice', 317, { variant: 'crust=hand tossed;serving=1 slice;size=large', servingG: 113 }),
  item('quuxcheese-slice-medium-ht', 'Quuxcheese Slice', 227, { variant: 'crust=hand tossed;serving=1 slice;size=medium', servingG: 83 }),
  item('quuxcheese-slice-large-tc', 'Quuxcheese Slice', 297, { variant: 'crust=thin crisp;serving=1 slice;size=large', servingG: 98 }),
  item('quuxcheese-slice-medium-tc', 'Quuxcheese Slice', 207, { variant: 'crust=thin crisp;serving=1 slice;size=medium', servingG: 73 }),
  item('pepperwump-slice-large-ht', 'Pepperwump Slice', 337, { variant: 'crust=hand tossed;serving=1 slice;size=large', servingG: 118 }),
  item('pepperwump-slice-medium-tc', 'Pepperwump Slice', 197, { variant: 'crust=thin crisp;serving=1 slice;size=medium', servingG: 73 }),
  item('glorpstick', 'Glorpstick', 157, { servingG: 48 }),
  item('ultimate-cookie', 'The Ultimate Cookie Slice', 197, { servingG: 53 }),
  item('classic-pepperwump-pizza', 'Classic Pepperwump Pizza', 2307, { servingG: 903 }),
]);

/** A chain whose name is a dish word of Zorblax (`Vexlund Melt`). */
const VEXLUND = chain('vexlund-zz', 'Vexlund', [
  item('glorp-burrito', 'Glorp Burrito', 807, { servingG: 453 }),
]);

/** A chain whose name starts with a number word: spelled out it is the chain, a digit is a count. */
const SEVEN_ZORBS = chain('seven-zorbs-zz', 'Seven Zorbs', [
  item('quux-burger', 'Quux Burger', 707, { servingG: 303 }),
]);

export const SYNTH_SNAPSHOTS: ChainSnapshot[] = [ZORBLAX, QUELVORY, DRABNIK, PLOMBITZ, VEXLUND, SEVEN_ZORBS];

/** The invented chains' own spellings (no-space, possessive, a short name) and Quelvory's trading-name tail. */
export const SYNTH_WORDS: ChainWords = {
  spellings: {
    'zorblax-zz': ['zorblax', 'zorblaxs', 'zorb lax', 'zorby'],
    'quelvory-zz': ['quelvory', 'quelvorys'],
    'plombitz-pizza-zz': ['plombitz pizza', 'plombitzpizza'],
  },
  nameTails: new Map([['quelvory-zz', 'bread']]),
};

export const SYNTH = buildChainMenus(SYNTH_SNAPSHOTS, SYNTH_WORDS);
