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
 *  - Numbers (s483 S1b): every kcal, weight and macro was drawn by a seeded generator from bands per kind of dish (a side, a
 *    drink, a slice), never from a menu or from an older copy of this file; kcal and macros agree by Atwater.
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
/** An invented row with its own panel: [kcal, protein, carbs, fat], which agree by Atwater (4P + 4C + 9F, `checkAtwater()`). */
const row = (key: string, name: string, [kcal, proteinG, carbsG, fatG]: [number, number, number, number], over: Partial<ChainItem> = {}): ChainItem =>
  item(key, name, kcal, { ...over, panel: panel(kcal, { proteinG, carbsG, fatG, satFatG: Math.round(fatG * 4) / 10, sugarG: fatG === 0 ? carbsG : Math.round(carbsG * 1.5) / 10 }) });

/** A burger-and-chicken chain: sizes, drinks, packs and pieces (`8 ct`, `(6 pcs)`, a bare `(3)`, a kids pack), printed removals, a shareable,
 * a dish naming Vexlund, a curly apostrophe in a dish name. */
const ZORBLAX = chain('zorblax-zz', 'Zorblax', [
  row('glorp-stack', 'Glorp Stack', [1086, 53.7, 102.2, 51.4], { servingG: 442 }),
  row('glorp-fries-small', 'Glorp Fries', [133, 1.8, 16.8, 6.5], { variant: 'size=small', servingG: 42 }),
  row('glorp-fries-regular', 'Glorp Fries', [236, 4.3, 28.8, 11.5], { variant: 'size=regular', servingG: 86 }),
  row('glorp-fries-large', 'Glorp Fries', [311, 3.2, 44.8, 13.2], { variant: 'size=large', servingG: 99 }),
  row('glorp-fries-kids', 'Glorp Fries', [107, 2.1, 12.5, 5.4], { variant: 'menu=kids;size=small', servingG: 36 }),
  row('fizzwater-small', 'Fizzwater', [158, 0.1, 39.4, 0], { variant: 'size=small', servingG: 397 }),
  row('fizzwater-medium', 'Fizzwater', [212, 0.2, 52.8, 0], { variant: 'size=medium', servingG: 532 }),
  row('fizzwater-large', 'Fizzwater', [313, 0.4, 77.8, 0], { variant: 'size=large', servingG: 686 }),
  row('wumpus-grande', 'Wumpus Grande', [311, 0.5, 77.2, 0], { servingG: 638 }),
  row('root-fizz-large', 'Root Fizz, Large', [288, 0.2, 71.8, 0], { variant: 'size=large', servingG: 739 }),
  row('snibbets', 'Snibbets', [682, 56.1, 42.4, 32], { servingG: 262 }),
  row('8-ct-snibbets', '8 ct Snibbets', [682, 56.1, 42.4, 32], { servingG: 262 }),
  row('12-ct-snibbets', '12 ct Snibbets', [1051, 75.2, 79.1, 48.2], { servingG: 441 }),
  row('5-ct-snibbet-kids-meal', '5 ct Snibbet Kids Meal', [238, 11.5, 20.1, 12.4], { variant: 'menu=kids', servingG: 149 }),
  row('blorft-wing', 'Blorft Wing', [68, 4.5, 4.6, 3.5], { servingG: 28 }),
  row('zibber-tenders-3', 'Zibber Tenders (3)', [576, 37, 34.8, 32.1], { servingG: 219 }),
  row('glorp-roll-2-rolls', 'Glorp Roll (2 rolls)', [234, 6.8, 41.4, 4.6], { servingG: 82 }),
  row('frobble-fingers-kids-2-pcs', 'Frobble Fingers (2 pcs)', [446, 35.1, 24, 23.3], { variant: 'menu=kids', servingG: 179 }),
  row('zorbos-fizz', 'Zorbo’s Fizz', [102, 0.1, 25.4, 0], { servingG: 231 }),
  row('blorft-wings-6-pcs', 'Blorft Wings (6 pcs)', [416, 23.9, 35.1, 20], { servingG: 186 }),
  row('frobble-finger', 'Frobble Finger', [228, 16.1, 11.6, 13], { servingG: 91 }),
  row('quux-bites-2-pc', 'Quux Bites (2 pc.)', [718, 45.3, 50.5, 37.2], { servingG: 202 }),
  row('crunch-stack', 'Crunch Stack', [454, 26.8, 30.9, 24.8], { servingG: 173 }),
  row('crunch-stack-no-cheese', 'Crunch Stack w/ No Cheese', [366, 16.7, 31.4, 19.3], { servingG: 151 }),
  row('scramble-bowl-glorp-no-quib-browns', 'Quib Brown Scramble Bowl w/ Glorp - no quib browns', [254, 12.2, 28.6, 10.1], { servingG: 147 }),
  row('glorp-eggrolls', 'Glorp Eggrolls', [432, 6.4, 56.6, 20], { variant: 'serves=2-4', servingG: null }),
  row('boneless-bits-3', 'Boneless Bits (3 pieces)', [533, 37.4, 34.9, 27.1], { variant: 'serving=3 pieces', servingG: 222 }),
  row('glorp-tots-quarter', 'Glorp Tots (1/4 of tots)', [168, 3, 19.7, 8.6], { variant: 'serving=1/4 of tots', servingG: 62 }),
  row('glorp-pot', 'Glorp Pot', [816, 29.2, 90.7, 37.4], { variant: 'serving=1 pot', servingG: 664 }),
  row('vexlund-melt', 'Vexlund Melt', [624, 25.2, 71.2, 26.5], { servingG: 278 }),
  row('zorby-sauce', 'Zorby Sauce', [253, 0.3, 8.1, 24.4], { servingG: 88 }),
  row('cup-of-fogchowder', 'Cup of Fogchowder', [116, 3.1, 13.5, 5.5], { servingG: 139 }),
  row('glorp-rice-bowl', 'Glorp Rice Bowl', [364, 19.2, 40.5, 13.9], { servingG: 236 }),
  item('wumpus-taco', 'Wumpus Taco', 151, { servingG: null, panel: panel(151, unmacro) }),
  row('mumblebean-biscuit', 'Mumblebean Biscuit', [114, 2.9, 19.8, 2.6], { servingG: null }),
]);

/** A bakery chain trading as "Quelvory Bread": whole and half rows, a dressing, soups in a cup, a bowl and a bread bowl. */
const QUELVORY = chain('quelvory-zz', 'Quelvory', [
  row('zest-salad-whole', 'Zest Salad', [464, 20.8, 32.4, 27.9], { variant: 'size=whole', servingG: null }),
  row('zest-salad-half', 'Zest Salad', [258, 8.4, 17.6, 17.1], { variant: 'size=half', servingG: null }),
  row('dressing-wumpus-whole', 'Dressing - Wumpus', [576, 2.6, 11.6, 57.7], { variant: 'size=whole', servingG: null }),
  row('dressing-wumpus-half', 'Dressing - Wumpus', [282, 0.1, 9.7, 27], { variant: 'size=half', servingG: null }),
  row('mumblebean-cup', 'Mumblebean', [269, 6.8, 33.5, 12], { variant: 'size=cup', servingG: 218 }),
  row('mumblebean-bowl', 'Mumblebean', [392, 16, 34.1, 21.3], { variant: 'size=bowl', servingG: 386 }),
  row('mumblebean-bread-bowl', 'Mumblebean Soup - Bread Bowl', [1378, 60.9, 122.7, 71.5], { servingG: 806 }),
  row('grotto-mac-bowl', 'Grotto Mac', [806, 34.8, 90.4, 33.9], { variant: 'size=bowl', servingG: 326 }),
  row('grotto-mac-cup-kids', 'Grotto Mac', [381, 14.2, 37.2, 19.5], { variant: 'menu=kids;size=cup', servingG: 154 }),
  row('grotto-mac-bread-bowl', 'Grotto Mac - Bread Bowl', [1568, 67, 176.5, 66], { servingG: 733 }),
  row('bread-portion-twistlet', 'Bread Portion Twistlet', [248, 6.9, 36.9, 8.1], { servingG: 77 }),
  row('crunch-salad-whole', 'Crunch Salad', [651, 21.3, 37.7, 46.1], { variant: 'size=whole', servingG: null }),
  row('crunch-salad-no-pecans-whole', 'Crunch Salad - No Pecans', [583, 27.8, 36.3, 36.3], { variant: 'size=whole', servingG: null }),
  row('plum-salad', 'Plum Salad', [844, 29.9, 67, 50.7], { servingG: 352 }),
  row('plum-salad-without-pecans', 'Plum Salad without Pecans', [747, 32, 51.9, 45.7], { servingG: 322 }),
]);

/** A pizza chain that prints each pie per FRACTION (`serving=1/5 pizza`) and each sandwich per HALF; a personal size and a one-size crust (s483 PIE-WORD). */
const DRABNIK = chain('drabnik-zz', 'Drabnik', [
  row('megazza-medium', 'Megazza', [378, 19.8, 39.6, 15.6], { variant: 'crust=hand flumped;serving=1/5 pizza;size=medium', servingG: 134 }),
  row('megazza-large', 'Megazza', [266, 12.6, 32.5, 9.5], { variant: 'crust=hand flumped;serving=1/8 pizza;size=large', servingG: 89 }),
  row('megazza-personal', 'Megazza', [174, 6.8, 23.4, 5.9], { variant: 'crust=hand flumped;serving=1/4 pizza;size=personal', servingG: 64 }),
  row('megazza-thin-wobble', 'Megazza', [141, 7.3, 16.5, 5.1], { variant: 'crust=thin wobble;serving=1/8 pizza', servingG: 47 }),
  row('philly-wumpus-medium', 'Philly Wumpus', [511, 23.7, 59.9, 19.6], { variant: 'crust=hand flumped;serving=1/5 pizza;size=medium', servingG: 191 }),
  row('philly-wumpus-half', 'Philly Wumpus (1/2 sandwich)', [376, 19.4, 28.7, 20.4], { variant: 'serving=1/2 sandwich', servingG: 168 }),
  row('grotto-half', 'Grotto (1/2 sandwich)', [228, 9.6, 21.1, 11.7], { variant: 'serving=1/2 sandwich', servingG: 96 }),
  row('pasta-glorp', 'Pasta Glorp', [574, 20.2, 61.6, 27.4], { variant: 'serving=1 dish', servingG: 376 }),
]);

/** A pizza chain whose own name holds `pizza`: rows printed as ONE SLICE, a piece, a whole pie. */
const PLOMBITZ = chain('plombitz-pizza-zz', 'Plombitz Pizza', [
  row('quuxcheese-slice-large-ht', 'Quuxcheese Slice', [308, 11.6, 40.4, 11.1], { variant: 'crust=hand flumped;serving=1 slice;size=large', servingG: 104 }),
  row('quuxcheese-slice-medium-ht', 'Quuxcheese Slice', [219, 9.4, 28.5, 7.5], { variant: 'crust=hand flumped;serving=1 slice;size=medium', servingG: 77 }),
  row('quuxcheese-slice-large-tc', 'Quuxcheese Slice', [288, 13.2, 34, 11], { variant: 'crust=thin crisp;serving=1 slice;size=large', servingG: 89 }),
  row('quuxcheese-slice-medium-tc', 'Quuxcheese Slice', [202, 8.8, 21.7, 8.9], { variant: 'crust=thin crisp;serving=1 slice;size=medium', servingG: 67 }),
  row('pepperwump-slice-large-ht', 'Pepperwump Slice', [261, 12.4, 32.2, 9.2], { variant: 'crust=hand flumped;serving=1 slice;size=large', servingG: 86 }),
  row('pepperwump-slice-medium-tc', 'Pepperwump Slice', [171, 8.1, 20, 6.5], { variant: 'crust=thin crisp;serving=1 slice;size=medium', servingG: 56 }),
  row('glorpstick', 'Glorpstick', [151, 4.3, 22.9, 4.7], { servingG: 44 }),
  row('zentacular-cookie', 'The Zentacular Cookie Slice', [149, 2.2, 19.3, 7], { servingG: 36 }),
  row('classic-pepperwump-pizza', 'Classic Pepperwump Pizza', [3036, 122.9, 325.4, 138.1], { servingG: 1202 }),
]);

/** A chain whose name is a dish word of Zorblax (`Vexlund Melt`). */
const VEXLUND = chain('vexlund-zz', 'Vexlund', [
  row('glorp-burrito', 'Glorp Burrito', [441, 20.6, 41.1, 21.6], { servingG: 262 }),
]);

/** A chain whose name starts with a number word: spelled out it is the chain, a digit is a count. */
const SEVEN_ZORBS = chain('seven-zorbs-zz', 'Seven Zorbs', [
  row('quux-burger', 'Quux Burger', [782, 35, 64, 42.9], { servingG: 333 }),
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
