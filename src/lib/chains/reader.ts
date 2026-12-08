/**
 * The chain lane's pure reader (CHAIN-READER R1, s481): decide, from the TEXT THE USER TYPED for one item, whether
 * it names one of the loaded chains and one of that chain's dishes, and build the parse wire item from the chain's
 * own published row. Nothing here is wired into a route; the parse route's seat is a later row (R2, behind a flag).
 *
 * TYPED TEXT ONLY. `readChainLine()` takes the item's name as typed (`parseIngredientLine(rawText).name`) and never a
 * brand field, so a brand added by `fillRestaurantBrand()`, the brand re-assert or the AI normalizer cannot make it
 * fire: none of them edits rawText.
 *
 * WHAT FIRES. Only an `exact` (same token sequence) or `set` (same token set) match of the item name, after the
 * chain's own name is removed from both sides. `subset` (the menu name carries words the user did not type) is
 * reported and never fired: measured on 2026-12-05 it reaches catering trays (`chilis baby back ribs` -> 8,490 kcal)
 * and the wrong dish (`chipotle corn salsa` -> chips). Two or more distinct dishes is `ambiguous` and never fires.
 * A line that also names another restaurant chain is `other-chain` and never fires.
 *
 * TWO CHAINS IN ONE LINE (s481 CHIPOTLE-IN-NAME). `chipotle` is a chain and a dish word: 42 rows of 8 other menus print
 * it (`Honey Chipotle Crispy Crispers`, `Chipotle Philly`, `Chipotle Chicken Avo Melt`). A chain word printed inside one
 * of chain A's own dish names is a DISH WORD of A (`dishWords`, built from the menus, never a list), so it does not make a
 * line naming A `other-chain`. Every chain the line spells is tried in spelling order, and the first whose other chain
 * words are all its dish words is the line's chain: `subway chipotle philly` is Subway's, `chilis honey chipotle
 * crispers` Chili's. A loaded chain no brand list names (`panera`, `ihop`) is another chain too. `jersey mike's chipotle
 * cheese steak` stays `other-chain`: no Chipotle dish prints `jersey mike`. `chili` the food is never a chain: the
 * spelling is `chilis`, as typed.
 *
 * SIZE. Kids rows drop unless `kid` was typed; a typed size or variant wins; otherwise the row with no variant, then
 * the default size (`regular`, then `medium`); otherwise no fire (decision D-size, lead s481). A TYPED size must be the
 * row's own (s481 CHAIN-SIZE, `sizeNotOnRow()`): a leading size word parses as the unit (`large popeyes cajun fries` ->
 * unit `large`), so `chainLaneDecision()` reads it back into the name; Spanish `chico`/`mediano`/`grande` are read only
 * when the line found no dish with them in it (`Apple Grande`, `Topo Chico` are dishes); a size the menu does not have
 * falls through (`size-not-on-menu`), never the default row.
 *
 * WHOLE AND HALF (s481 PANERA-BARE-NAMES). Panera prints each sandwich, salad, Market Bowl and its dressing twice,
 * `size=whole` (`1 Sandwich`, `1 Salad`, `1 Bowl` in the guide's Serving Size column) and `size=half` (`1/2 Sandwich`):
 * a bare name is one of the dish, the whole, as every other chain's plain row is (`first watch monterey club`, not its
 * `(Half)` row). So `whole` is the last default size, `half a ...` bills 0.5 of the whole (the donut rule, Diego
 * 2026-12-05), `panera half ...` the printed half, and the unit `whole` names the whole row. A cup or a bowl of soup is
 * never guessed: a bare soup still falls through. Nor is a dressing: its whole row is the dressing of a whole salad
 * (`2 dressing cups`, already inside the salad's own panel) and its `1 dressing cup` is the half row, so a bare
 * `panera caesar dressing` names neither and falls through (`NO_WHOLE_DEFAULT`); a typed `whole` or `half` bills that row.
 *
 * SOUP WORDS (s481 PANERA-SOUP-WORDS). Panera prints each soup as a `size=cup` row (`1 Cup` in the guide's Serving Size
 * column) and a `size=bowl` row, with no `soup` in the name (`Broccoli Cheddar`), beside a bread bowl that prints it
 * (`Broccoli Cheddar Soup - Bread Bowl`). The parser makes `cup` a volume and `bowl` a count, so `a cup of panera
 * broccoli cheddar` and `2 bowls of ...` read no row. When the words name a vessel (the unit or the word `cup`, `bowl`),
 * the line is read again with the unit as a word and without `soup` and `in`, then with `soup`, adopting only a firing
 * hit on a row printed IN a vessel (`vesselOf()`: its own `size=cup|bowl`, or `bread bowl` in its name). The count is of
 * that vessel: `2 cups of ...` is two of the printed cup (Panera's cup IS one cup, so the amount and the size agree),
 * `half a cup of ...` half of it. A bare soup names no vessel and still falls through, as does `small` or `large` (Panera
 * prints no such size). A cup or bowl printed in a dish's NAME (`Cup of Clam Chowder`, `Chicken + Rice Bowl`) is no
 * vessel row and is never adopted this way.
 *
 * PIZZA (s481 SLICE-VS-PIE). Domino's prints each specialty pizza per printed FRACTION of a pie (`serving=1/5 pizza`
 * medium, `1/8` large and XL, `1/4` small; never a slice), Little Caesars prints whole pies. A fraction row fires only
 * when the words name the pie (`pizza`, `pie`, or the unit `whole`) and then bills N x the row (`pieFraction()`): a
 * typed `pizza` is read out of the line for that. A fraction row with no such word falls through (`pie-unsaid`), and a
 * slice always does: neither guide prints slices per pie. An explicit `serving` or a weight bills the printed row, as before.
 * s483 PIE-WORD: `pizza` names the dish, never how much of it. A bare `<name> pizza` (or `a`, `1`, `one`) falls through
 * (`pie-unsaid`); the pie is billed only when the words also name the amount: `pie`, `whole`, `entire` (or the unit
 * `whole`), the row's own printed size (`large`, `xl`), or a share below one (`half a ... pizza`). A count alone is no
 * amount (`2 ... pizza` is as often two slices), and a part word anywhere in the typed line (`slice`, `piece`) never names it.
 *
 * SHAREABLES (s481 SHARE-PLATTER). A row whose source prints "Serves a-b" (variant `serves=a-b`, Cheesecake Factory's
 * appetizers) is the WHOLE dish as printed. It fires only when the words name the order (`order`, `platter`, `whole`,
 * `entire`) or a share of it (a quantity below 1, `half of the ...`), and then bills that share of the whole dish
 * (`platterNamed`); a bare name, `1 serving` or a piece count falls through (`platter-unsaid`). No per-person panel is
 * derived from the range: the guide prints a per-guest kcal only, never the macros.
 *
 * PIECES (s481 PIECES). A row printed as ONE PIECE is named for that piece in the singular (`Breadstick`; the adapters
 * name a piece the source prints under a whole's name: `The Ultimate Chocolate Chip Cookie Slice`, `Kentucky Fried
 * Nugget`). A line that types that word in the plural with no count (`pizza hut breadsticks`) names some pieces, never
 * one, and no source prints how many: it falls through (`count-unsaid`, `pluralOfOnePiece()`). A typed count of 2 or
 * more bills that many pieces; the singular (`pizza hut breadstick`), `1 serving` and a weight bill as before.
 *
 * PIECES AND PACKS (s483 PIECE-VS-PACK). A PACK row prints a count and names what it counts in the plural (`8 ct Chick-fil-A
 * Nuggets`, `Classic Bone-In Wings (6 pcs)`, `packCount()`). A typed count of 2 or more (no unit, or `piece`; no number in the
 * words) that a pack of the line's dish prints is that pack, billed once (`8 chick fil a nuggets` -> the 8-ct pack). Otherwise a
 * count of ONE piece the chain also sells in packs falls through (`6 popeyes wings`: `Wing` x 6 or the 6-piece? `pack-printed`),
 * and so does one piece of a pack (`chick fil a nugget` is not the 8-ct `Chick-fil-A Nuggets`: `one-of-pack`). Pieces no pack
 * is printed for still bill per piece (`6 slim chickens buffalo wings`).
 *
 * VARIANT WORDS AND SLICES (s481 PIZZAHUT-SLICE-FIRE). A typed variant value (`hand tossed`, `thin n crispy`, `personal`,
 * `gluten free`) names the row's variant, never a dish word: when the words as typed match no dish exactly or as a set,
 * each row drops the typed words of its OWN variant values (a whole value, none of its words in the dish's name) and is
 * matched again (`withoutOwnValues()`). Among same-dish rows the one with the MOST typed values wins (`pickVariant()`), so
 * `large hand tossed` is the large hand-tossed row, never every large row plus every hand-tossed one. A size with no crust
 * (`pizza hut large cheese slice`) stays ambiguous: no crust is guessed. A row printed as ONE SLICE (`serving=1 slice`,
 * Pizza Hut) is what `a slice of ... pizza`, `2 slices of ...` and `... pizza slice` name: the line is read again without
 * `pizza`/`pie` (never the chain's own `pizza hut`) and with `slice`, adopting only a firing hit on a slice row, and the
 * unit `slice` then bills that many rows. A bare pizza still falls through: Pizza Hut prints no slices per pie.
 *
 * SANDWICHES (s481 SANDWICH-WHOLE). Domino's prints each sandwich per HALF (`serving=1/2 sandwich`, named `Italian (1/2
 * sandwich)`) and sells it whole, so the printed fraction is the ratio, as for a pie. A line that names the sandwich (`a
 * dominos italian sandwich`, `2 ... sandwiches`, `a whole dominos italian`) is read again with the printed `1/2 sandwich`,
 * adopting only a firing hit on such a row (`sandwichFraction()`), and bills N x the row as ONE sandwich: the option is
 * `1 sandwich`, so `half a ...` is 0.5 of it (the printed half) and `2 ...` two. `1 serving`, `1/2 sandwich` and a weight
 * bill the printed row as before; a plural with no count falls through (`count-unsaid`); a name without `sandwich` does too.
 * Every other half on the 31 menus is either sold beside its whole row (Panera, First Watch, ribs) or prints no whole
 * (Cheesecake Factory's `One-Half ... Sandwich` of Renee's Special): neither is read this way.
 *
 * FALL-THROUGH (`laneSkipReason()`): a removal clause (`no mayo`), a row whose protein, carbs or fat the chain does
 * not publish, a weight with no published grams, any volume, and a piece count of a pack no row prints (`16 nuggets`). A removal
 * the hit row PRINTS is no fall-through (s481 REMOVAL-CLAUSE, `removalPrinted()`): `panera farmhouse crunch salad no
 * almonds` bills `Farmhouse Crunch Salad - No Almonds` wherever the chain word sits. The
 * macros rule exists because the mobile card reads a null macro as 0 (`per100gFor()` in mobile
 * `src/lib/parsed-to-staged.ts`): a kcal-only row (154 Taco Bell rows) would show 0 g protein on screen.
 *
 * WIRE. `chainWireItem()` gives the parse wire's item shape (mobile `plans/v1/api-contract.md` §API Response Types
 * and "The parse wire and the staged card are on different scales"): `nutrition` and `grams` are the BILLED TOTAL,
 * `nutritionPer100g` is per 100 g, `servingOptions[].grams` is one serving. Sodium is GRAMS on the wire, so the
 * chain's milligrams are divided by 1,000. A field the chain does not publish stays null. With no published weight the
 * grams are a placeholder (kcal / 2, the FatSecret macros-only precedent) and the item says `portionEstimated: true`.
 * `source` is `'chain'` (decision D3, lead s481): the mobile renderer shows nothing for it.
 *
 * LOAD. `loadChainMenus()` reads every `*.json` in `chainMenusDir()` (`CHAIN_MENUS_DIR`, kept outside the public repo)
 * once per process and directory. It fails CLOSED: a missing or empty directory or any unreadable file gives an EMPTY
 * index (no chain ever fires) with `error` set and one warn.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ChainItem, ChainSnapshot, Panel } from './snapshot';
import { isRestaurantChain } from '../nlp/restaurant-brand-fill';
import { itemRemovalClause, bunBuildClause, stripSoloRemoval } from '../nlp/negated-part-drop';
import { parseIngredientLine } from '../parse/ingredient-line';
import { normalizeUnitToken } from '../parse/unit';
import { convertMass, type Unit } from '../units/unit-graph';

type MenuRow = { item: ChainItem; tokens: string[] };
export type ChainMenus = {
  bySlug: Map<string, ChainSnapshot>;
  rowsBySlug: Map<string, MenuRow[]>;
  spellings: Array<{ slug: string; tokens: string[] }>;
  /** By slug: another chain's word printed inside one of this chain's own dish names (`chipotle` for Chili's). */
  dishWords: Map<string, Set<string>>;
  /** The piece words: the singular `pieceHead()` of every PACK row on every menu (`packCount()`: `nugget`, `wing`, `roll`). */
  pieceWords: Set<string>;
  /** By slug: the rest of the chain's trading name (`ChainWords.nameTails`). */
  nameTails: ReadonlyMap<string, string>;
  error: string | null;
};

/** Extra spellings people type, by chain slug; the normalised chainName is always a spelling too. */
export const CHAIN_SPELLINGS: Record<string, string[]> = {
  'mcdonalds-us': ['mcdonalds', 'mcdonald', 'mcds', 'mcd', 'mcdonals', 'mc donalds', 'mc donald', 'mickey ds'],
  'chick-fil-a-us': ['chick fil a', 'chickfila', 'chick fila', 'chik fil a', 'chic fil a', 'chick fil as', 'chick fil', 'chickfilla', 'chick fill a'],
  'taco-bell-us': ['taco bell', 'tacobell', 'taco bells'],
  'taco-johns-us': ['taco johns', 'taco john', 'tacojohns'],
  'chipotle-us': ['chipotle'],
  'popeyes-us': ['popeyes', 'popeye'],
  'chilis-us': ['chilis'],
  'applebees-us': ['applebees', 'applebee'],
  'panda-express-us': ['panda express', 'pandaexpress'],
  'first-watch-us': ['first watch', 'firstwatch'],
  'slim-chickens-us': ['slim chickens', 'slim chicken', 'slimchickens'],
  // s481 CHAIN-SPELLINGS: the five chains with no entry, and the no-space and possessive forms (`taco bell's` normalises
  // to `taco bells`). None is in another chain's name or in any menu item's name, and none names another brand in the four
  // brand lists, OffFood or FoodMapping (seat-chain-spell, 2026-12-05). Left out: `panda` (OffFood `hello panda`, `panda`),
  // `moe` (OffFood `moe`; Moe's is `moes` once the apostrophe goes), `chipotles` (the pepper), `little caesar` (`a little
  // caesar salad` is English), `5 guys` (the parser reads the 5 as a count), `kentucky fried chicken` (a KFC item's name
  // holds it, so that row would re-key and `kfc nuggets meal` would fire the kids meal).
  'kfc-us': ['kfc', 'kfcs'],
  'moes-us': ['moes', 'moe s'],
  'little-caesars-us': ['little caesars', 'littlecaesars', 'little ceasars', 'little caesers', 'little ceasers'],
  'five-guys-us': ['five guys', 'fiveguys'],
  'del-taco-us': ['del taco', 'deltaco', 'del tacos'],
  // s481 CHAIN-ALIASES: 14 of the 15 menus with no entry (CAVA keeps its name), as people say them (`canes`, `papa john`,
  // `pollo loco`), plus no-space, possessive and misspelled forms; none is in another chain's dish name or another brand
  // (seat-aliases, 2026-12-06). Two rows re-key (`Cane's Sauce`, `Pollo Loco Sauce` -> `sauce`), so `readChainLine()` reads
  // a second own spelling out of the line.
  // Left out, each a food word or another brand: `jack` (Pepper Jack in 4 other menus, Monterey/Colby Jack, Jack Link's),
  // `cane` (cane sugar; 2 Panera rows), `papa` (Spanish potato, Papa Murphy's), `domino` (Domino Sugar), `pollo` (chicken;
  // Chipotle's Pollo Asado), `panera bread` (`bread` starts 2 Panera dish names: `panera bread portion croissant` stops firing),
  // `cavas` (the wine). Not typed in 365 days and no precedent: `cfa`, `jitb`, `tcf`, `maccas`.
  'raising-canes-us': ['raising canes', 'canes', 'raising cane', 'raisingcanes'],
  'papa-johns-us': ['papa johns', 'papa john', 'papajohns'],
  'dominos-us': ['dominos', 'dominoes'],
  'pizza-hut-us': ['pizza hut', 'pizzahut', 'pizza huts'],
  'jack-in-the-box-us': ['jack in the box', 'jack n the box', 'jack in box', 'jackinthebox'],
  'el-pollo-loco-us': ['el pollo loco', 'pollo loco', 'elpolloloco'],
  'cheesecake-factory-us': ['cheesecake factory', 'cheesecakefactory', 'cheesecake factorys'],
  'ihop-us': ['ihop', 'ihops', 'i hop'],
  'qdoba-us': ['qdoba', 'qdobas', 'q doba'],
  'subway-us': ['subway', 'subways'],
  'panera-us': ['panera', 'paneras'],
  'portillos-us': ['portillos', 'portillo'],
  'culvers-us': ['culvers', 'culver'],
  'arbys-us': ['arbys', 'arby', 'arbies'],
};
/**
 * The rest of a chain's trading name, typed after a spelling (`panera bread`), by slug (s481 PANERA-BREAD-SPELLING). Never a
 * spelling: `bread` starts two Panera dish names (s481 CHAIN-ALIASES). `readChainLine()` reads it out of the line only right
 * after the spelling and only when no row of the chain prints it before the next typed word (`Bread Bowl`, `Bread Portion`).
 */
const CHAIN_NAME_TAILS: ReadonlyMap<string, string> = new Map([['panera-us', 'bread']]);

/**
 * The words the reader knows about chains beyond their menus, by slug (s483 SYNTHETIC-MENUS): extra spellings and the
 * trading-name tail. Production always reads `CHAIN_WORDS`; the synthetic suites pass their own for invented chains.
 */
export type ChainWords = { spellings: Readonly<Record<string, readonly string[]>>; nameTails: ReadonlyMap<string, string> };
export const CHAIN_WORDS: ChainWords = { spellings: CHAIN_SPELLINGS, nameTails: CHAIN_NAME_TAILS };

const NUMBER_WORDS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  twelve: '12', twenty: '20', thirty: '30',
};
const COUNT_WORDS = new Set(['ct', 'count', 'piece', 'pieces', 'pc', 'pcs', 'pk', 'pack']);
const STOP = new Set(['a', 'an', 'the', 'of', 'from', 'at', 'and', 'with', 'w', 'order', 'serving', 'servings', 'my', 'some', 'original', 'side']);

export function normalise(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/['‘’`]/g, '').replace(/[&+]/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}

function singular(t: string): string {
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

export function tokens(s: string): string[] {
  return normalise(s).split(' ').filter(Boolean)
    .map(t => NUMBER_WORDS[t] ?? t)
    .map(t => (COUNT_WORDS.has(t) ? 'ct' : singular(t)))
    .filter(t => !STOP.has(t));
}

function findSpan(hay: string[], needle: string[]): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

export const SIZE_WORDS = new Set(['small', 'regular', 'medium', 'large', 'kid', 'kids']);
/** The default size when the user typed none (decision D-size: 'regular', then 'medium', then 'whole', else no fire). */
export const DEFAULT_SIZES = ['regular', 'medium', 'whole'];
/** Row-name words whose `size=whole` row is never the default (s481 PANERA-BARE-NAMES r2): a dressing's whole is two cups. */
const NO_WHOLE_DEFAULT = new Set(['dressing', 'vinaigrette']);
const wholeDefaultable = (i: ChainItem) => !tokens(i.name).some(t => NO_WHOLE_DEFAULT.has(t));
/** The sizes a typed word asks for (s481 CHAIN-SIZE). `kid` is the kids-menu axis, checked on its own. */
export const ASKED_SIZES: ReadonlySet<string> = new Set(['small', 'medium', 'large', 'regular']);
/** Words that name a whole pie (after `singular()`), s481 SLICE-VS-PIE. */
const PIE_WORDS: ReadonlySet<string> = new Set(['pizza', 'pie']);
/** Words that name the AMOUNT, a whole pie (after `singular()`), s483 PIE-WORD: `pizza` alone names only the dish. */
const WHOLE_PIE_WORDS: ReadonlySet<string> = new Set(['pie', 'whole', 'entire']);
/** Words that name a PART of a pie (after `singular()`), s483 PIE-WORD r2: read from the typed line, as the parser drops some. */
const PIE_PART_WORDS: ReadonlySet<string> = new Set(['slice', 'piece']);
/** Words that name a sandwich (after `singular()`, which reads `sandwiches` as `sandwiche`), s481 SANDWICH-WHOLE. */
const SANDWICH_WORDS: ReadonlySet<string> = new Set(['sandwich', 'sandwiche']);
/** Words that name the whole of a shareable (after `singular()`), s481 SHARE-PLATTER. */
const PLATTER_WORDS: ReadonlySet<string> = new Set(['order', 'platter', 'whole', 'entire']);
/** The vessels a row can be printed in as its own `size=` (s481 PANERA-SOUP-WORDS); `bread bowl` is read from the name. */
const VESSEL_SIZES: ReadonlySet<string> = new Set(['cup', 'bowl']);
/** Words a vessel line carries that the menu's vessel rows may not print (`... soup bowl`, `in a bread bowl`), after `singular()`. */
const VESSEL_FILLER: ReadonlySet<string> = new Set(['soup', 'in']);
/** Size words the parser lifts into `qualifiers` (src/lib/parse/qualifiers.ts); read back into the line, so `tall` or `xl` blocks the match. */
const SIZE_QUALIFIERS: ReadonlySet<string> = new Set(['small', 'medium', 'large', 'tall', 'jumbo', 'extra-large', 'xl']);
/** Spanish size words (after `singular()`), read only on a second pass: `grande` and `chico` are also dish words. A Map, so `constructor` is no key. */
export const SPANISH_SIZES: ReadonlyMap<string, string> = new Map([['chico', 'small'], ['chica', 'small'], ['mediano', 'medium'], ['mediana', 'medium'], ['grande', 'large']]);

/** The index over a set of snapshots: spellings longest first, each item's name tokens computed once. */
export function buildChainMenus(snaps: ChainSnapshot[], words: ChainWords = CHAIN_WORDS): ChainMenus {
  const bySlug = new Map<string, ChainSnapshot>();
  const spellings: ChainMenus['spellings'] = [];
  for (const snap of snaps) {
    bySlug.set(snap.chain, snap);
    const all = new Set([normalise(snap.chainName), ...(words.spellings[snap.chain] ?? [])]);
    for (const s of all) spellings.push({ slug: snap.chain, tokens: normalise(s).split(' ') });
  }
  spellings.sort((a, b) => b.tokens.length - a.tokens.length);
  const rowsBySlug = new Map<string, MenuRow[]>();
  for (const snap of snaps) {
    const own = spellings.filter(x => x.slug === snap.chain);
    rowsBySlug.set(snap.chain, snap.items.map(item => {
      // The item's name minus the chain's own name ("Chick-fil-A Nuggets" -> "nugget"), size words removed.
      let t = normalise(item.name).split(' ').filter(Boolean);
      for (const s of own) {
        const at = findSpan(t, s.tokens);
        if (at >= 0) { t = [...t.slice(0, at), ...t.slice(at + s.tokens.length)]; break; }
      }
      return { item, tokens: tokens(t.join(' ')).filter(x => !SIZE_WORDS.has(x)) };
    }));
  }
  // s481 CHIPOTLE-IN-NAME: every other chain's word printed inside a dish name, as a whole-word span of the name as printed.
  const dishWords = new Map<string, Set<string>>();
  for (const snap of snaps) {
    const words = new Set<string>();
    for (const item of snap.items) {
      const t = normalise(item.name).split(' ').filter(Boolean);
      for (let i = 0; i < t.length; i++) {
        const w = chainWordAt(t.slice(i, i + 4), spellings, snap.chain);
        if (w) words.add(w);
      }
    }
    dishWords.set(snap.chain, words);
  }
  const pieceWords = new Set<string>();
  for (const snap of snaps) for (const item of snap.items) if (packCount(item) != null) pieceWords.add(singular(pieceHead(item)));
  return { bySlug, rowsBySlug, spellings, dishWords, pieceWords, nameTails: words.nameTails, error: null };
}

/**
 * The count a row's NAME prints (s483 PIECE-VS-PACK): `8 ct Chick-fil-A Nuggets` 8, `Classic Bone-In Wings (6 pcs)` 6,
 * `Chicken Tenders (3)` 3, `(3) Original Buttermilk Pancakes` 3, `Egg Roll (1 pc.)` 1; null when it prints none.
 */
function printedCount(item: ChainItem): number | null {
  const m = /(?:^|[\s(])(\d+)\s*(?:pc|pcs|piece|pieces|ct|count|pack|pk)\b|\((\d+)\)/i.exec(item.name);
  const n = Number(m?.[1] ?? m?.[2]);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * The noun a row counts (s483 PIECE-VS-PACK): the last word of the name's first " - " part, cut at a comma, `w/` or `with`,
 * parentheses, counts and size words dropped. `Classic Bone-In Wings (6 pcs)` -> `wings`, `Original Chicken Tenders, 4 Piece`
 * -> `tenders`, `Tenders - Classic Or Spicy (3 pcs)` -> `tenders`, `Wing` -> `wing`. `pluralOfOnePiece()` keeps its own head.
 */
function pieceHead(item: ChainItem): string {
  const part = item.name.split(' - ')[0].split(',')[0].split(/\s(?:w\/|with\b)/i)[0].replace(/\([^)]*\)/g, ' ');
  return normalise(part).split(' ').filter(w => w && !/^\d+$/.test(w) && !COUNT_WORDS.has(w) && !SIZE_WORDS.has(w)).pop() ?? '';
}

/**
 * The printed count of a PACK row: one that prints a count AND names what it counts in the plural (`8 ct Chick-fil-A Nuggets`,
 * `Classic Bone-In Wings (6 pcs)`, `Fortune Cookies (1 pc)`); null otherwise. A count printed beside a singular head counts
 * something else (`5 Ct Nuggets Kid's Meal`, `North Atlantic Cod Dinner, 2 Piece`, `Tacos al Carbón (3)`), so that row is no pack.
 */
function packCount(item: ChainItem): number | null {
  const h = pieceHead(item);
  return h && singular(h) !== h ? printedCount(item) : null;
}

/**
 * The chain word `g` STARTS with: its shortest leading span that is a restaurant chain (`isRestaurantChain()`) or another
 * loaded chain's spelling, never chain `slug`'s own; null when it starts with none.
 */
function chainWordAt(g: string[], spellings: ChainMenus['spellings'], slug: string): string | null {
  for (let k = 1; k <= g.length; k++) {
    const h = g.slice(0, k).join(' ');
    if (spellings.some(s => s.slug === slug && s.tokens.join(' ') === h)) return null;
    if (isRestaurantChain(h) || spellings.some(s => s.slug !== slug && s.tokens.join(' ') === h)) return h;
  }
  return null;
}

/**
 * Where the menus live (s483 MENUS-PRIVATE, Diego 2026-12-07 "option b"): `CHAIN_MENUS_DIR`, a directory OUTSIDE the
 * public repo. Until the DELETE row removes them, an unset variable still means the repo's own `chains/menus`.
 */
export function chainMenusDir(): string {
  const dir = (process.env.CHAIN_MENUS_DIR ?? '').trim();
  return dir !== '' ? dir : path.join(process.cwd(), 'chains', 'menus');
}
const loaded = new Map<string, ChainMenus>();
/**
 * Read every `<dir>/*.json` once per process. Fails closed: a missing or EMPTY directory or any bad file gives an empty
 * index with `error` set (no chain ever fires), and one `chain_menus.load_failed` warn per directory and process.
 */
export function loadChainMenus(dir: string = chainMenusDir()): ChainMenus {
  const key = path.resolve(dir);
  const hit = loaded.get(key);
  if (hit) return hit;
  let menus: ChainMenus;
  try {
    const snaps = fs.readdirSync(key).filter(n => n.endsWith('.json')).sort()
      .map(f => JSON.parse(fs.readFileSync(path.join(key, f), 'utf8')) as ChainSnapshot);
    if (snaps.length === 0) throw new Error(`no chain menus in ${key}`);
    for (const s of snaps) {
      if (typeof s?.chain !== 'string' || typeof s.chainName !== 'string' || !Array.isArray(s.items)) {
        throw new Error(`not a chain snapshot: ${String(s?.chain)}`);
      }
    }
    menus = buildChainMenus(snaps);
  } catch (e) {
    menus = { ...buildChainMenus([]), error: e instanceof Error ? e.message : String(e) };
    console.warn(JSON.stringify({ level: 'warn', msg: 'chain_menus.load_failed', error: menus.error }));
  }
  loaded.set(key, menus);
  return menus;
}
/** Tests only: forget every loaded directory. */
export function clearChainMenusCache(): void { loaded.clear(); }

export type ChainDecision =
  | { kind: 'hit'; slug: string; item: ChainItem; strategy: 'exact' | 'set' | 'subset' }
  | { kind: 'ambiguous'; slug: string; candidates: ChainItem[] }
  | { kind: 'no-item'; slug: string; phrase: string[] }
  | { kind: 'no-chain' }
  | { kind: 'other-chain'; slug: string; other: string };

const sizeOf = (i: ChainItem): string | null => {
  const v = /(?:^|;)size=([^;]+)/.exec(i.variant ?? '')?.[1];
  if (v) return v;
  return normalise(i.name).split(' ').find(t => SIZE_WORDS.has(t)) ?? null;
};
/** The vessel a row is printed in: its own `size=cup|bowl`, else `bread bowl` when its name says so, else null (s481 PANERA-SOUP-WORDS). */
const vesselOf = (i: ChainItem): string | null => {
  const s = /(?:^|;)size=([^;]+)/.exec(i.variant ?? '')?.[1];
  if (s && VESSEL_SIZES.has(s)) return s;
  return findSpan(tokens(i.name), ['bread', 'bowl']) >= 0 ? 'bread bowl' : null;
};
/** Name minus size words: rows equal on it differ only by size. */
const baseName = (i: ChainItem) => normalise(i.name).split(' ').filter(t => !SIZE_WORDS.has(t)).join(' ');

/** N when the row is a printed 1/N of a pie (`serving=1/5 pizza` -> 5), else null. Only the chain's printed fraction, never a slice count. */
export function pieFraction(item: ChainItem): number | null {
  const n = Number(/(?:^|;)serving=1\/(\d+) pizza(?:;|$)/.exec(item.variant ?? '')?.[1]);
  return Number.isInteger(n) && n >= 2 ? n : null;
}

/** N when the row is a printed 1/N of a sandwich (`serving=1/2 sandwich` -> 2, Domino's), else null (s481 SANDWICH-WHOLE). */
export function sandwichFraction(item: ChainItem): number | null {
  const n = Number(/(?:^|;)serving=1\/(\d+) sandwich(?:;|$)/.exec(item.variant ?? '')?.[1]);
  return Number.isInteger(n) && n >= 2 ? n : null;
}

/** True when the words carry every word of the row's own printed size (`size=large`, `size=xl`), s483 PIE-WORD. */
function sizeNamed(item: ChainItem, typed: string[]): boolean {
  const v = tokens(/(?:^|;)size=([^;]+)/.exec(item.variant ?? '')?.[1] ?? '');
  return v.length > 0 && v.every(t => typed.includes(t));
}

/** True when the chain prints the row as ONE SLICE (`serving=1 slice`, Pizza Hut), s481 PIZZAHUT-SLICE-FIRE. */
export function isSliceRow(item: ChainItem): boolean {
  return /(?:^|;)serving=1 slice(?:;|$)/.test(item.variant ?? '');
}

/** `read`'s words minus those whose singular is in `drop`, never a word of a chain's own spelling (`pizza` in `pizza hut`). */
function dropWords(read: string, drop: ReadonlySet<string>, menus: ChainMenus): string[] {
  const t = normalise(read).split(' ').filter(Boolean);
  const keep = new Set<number>();
  for (const s of menus.spellings) {
    const at = findSpan(t, s.tokens);
    if (at >= 0) for (let i = at; i < at + s.tokens.length; i++) keep.add(i);
  }
  return t.filter((w, i) => keep.has(i) || !drop.has(singular(w)));
}

/** The printed "Serves a[-b]" of a shareable (`serves=2-4` -> '2-4'), else null. */
export function servesOf(item: ChainItem): string | null {
  return /(?:^|;)serves=(\d+(?:-\d+)?)(?:;|$)/.exec(item.variant ?? '')?.[1] ?? null;
}

const isKidsRow = (i: ChainItem) => /menu=kids/.test(i.variant ?? '') || normalise(i.name).split(' ').some(t => t === 'kid' || t === 'kids');

/**
 * True when the typed words ask for a size this row is not (s481 CHAIN-SIZE): `kid` needs a kids row; one asked size
 * needs the row's own size, where `regular` also takes a row with no size (the menu's plain row is its regular); two
 * different asked sizes never fire. `typed` is `tokens()` of the line as read.
 */
export function sizeNotOnRow(item: ChainItem, typed: string[]): boolean {
  if (typed.includes('kid') && !isKidsRow(item)) return true;
  const asked = [...new Set(typed.filter(t => ASKED_SIZES.has(t)))];
  if (asked.length === 0) return false;
  if (asked.length > 1) return true;
  const has = sizeOf(item);
  return !(has === asked[0] || (asked[0] === 'regular' && has == null));
}

/** Same-base rows: drop kids rows unless typed, prefer a variant/size the user typed, else the null variant, else the default size. */
function pickVariant(cands: ChainItem[], typed: string[]): ChainItem[] {
  const typedSet = new Set(typed);
  let c = cands.filter(i => !/menu=kids/.test(i.variant ?? '') || typedSet.has('kid'));
  // `serves=` is the printed count of a shareable, not a variant to choose by (s481 SHARE-PLATTER).
  const own = (i: ChainItem) => (i.variant ?? '').split(';').filter(kv => kv && !kv.startsWith('serves='));
  const said = (kv: string) => { const v = tokens(kv.split('=')[1] ?? ''); return v.length > 0 && v.every(t => typedSet.has(t)); };
  // How many of the row's own values the words name; the rows naming the MOST win (s481 PIZZAHUT-SLICE-FIRE).
  const score = (i: ChainItem) => own(i).filter(said).length || (sizeOf(i) != null && typedSet.has(sizeOf(i)!) ? 1 : 0);
  const best = Math.max(0, ...c.map(score));
  const named = best > 0 ? c.filter(i => score(i) === best) : [];
  if (named.length) c = named;
  // Then the rows whose every value but the printed amount was typed (`personal pan` is the menu's, not the express kiosk's).
  const whole = best > 0 ? c.filter(i => own(i).some(said) && own(i).every(kv => kv.startsWith('serving=') || said(kv))) : [];
  if (whole.length) c = whole;
  const plain = c.filter(i => own(i).length === 0 && sizeOf(i) == null);
  if (plain.length) return plain;
  if (c.length > 1) for (const d of DEFAULT_SIZES) { const m = c.filter(i => sizeOf(i) === d && (d !== 'whole' || wholeDefaultable(i))); if (m.length === 1) return m; }
  return c;
}

/**
 * `typed` minus each run of words that is one of the row's OWN variant values (`hand tossed` for `crust=hand tossed`,
 * `thin n crispy` beside `Crispy Cup Pepperoni`), s481 PIZZAHUT-SLICE-FIRE. `serving=` and `serves=` are amounts, never
 * read; size words are already out of `typed`, so a value of size words only (`kids`, `large`) removes nothing.
 */
function withoutOwnValues(row: MenuRow, typed: string[]): string[] {
  let out = typed;
  for (const kv of (row.item.variant ?? '').split(';')) {
    const [k, v] = kv.split('=');
    if (!v || k === 'serving' || k === 'serves') continue;
    const vt = tokens(v).filter(t => !SIZE_WORDS.has(t));
    const at = vt.length ? findSpan(out, vt) : -1;
    if (at >= 0) out = [...out.slice(0, at), ...out.slice(at + vt.length)];
  }
  return out;
}

export function matchItem(slug: string, phrase: string[], menus: ChainMenus): ChainDecision {
  if (phrase.length === 0) return { kind: 'no-item', slug, phrase };
  const rows = menus.rowsBySlug.get(slug) ?? [];
  const key = (t: string[]) => t.join(' ');
  const typedAll = phrase;
  const bare = phrase.filter(t => !SIZE_WORDS.has(t));
  if (bare.length === 0) return { kind: 'no-item', slug, phrase: typedAll };
  const decide = (cands: MenuRow[], strategy: 'exact' | 'set' | 'subset'): ChainDecision | null => {
    if (!cands.length) return null;
    const names = new Set(cands.map(r => baseName(r.item)));
    const picked = names.size === 1 ? pickVariant(cands.map(r => r.item), typedAll) : cands.map(r => r.item);
    return picked.length === 1 ? { kind: 'hit', slug, item: picked[0], strategy } : { kind: 'ambiguous', slug, candidates: picked };
  };
  const e = decide(rows.filter(r => key(r.tokens) === key(bare)), 'exact');
  if (e) return e;
  const ps = new Set(bare);
  // Same token SET on both sides: a row that repeats a word (`Sunjoy (1/2 Sweet Tea, 1/2 Lemonade)`) must not count it twice (s481 CHAIN-SIZE).
  const s = decide(rows.filter(r => new Set(r.tokens).size === ps.size && r.tokens.every(t => ps.has(t))), 'set');
  if (s) return s;
  // s481 PIZZAHUT-SLICE-FIRE: no dish as typed, so read the row's own typed variant values out of the words, row by row.
  const own = rows.map(r => ({ r, rest: withoutOwnValues(r, bare) })).filter(x => x.rest.length < bare.length);
  const ve = decide(own.filter(x => key(x.r.tokens) === key(x.rest)).map(x => x.r), 'exact');
  if (ve) return ve;
  const vs = decide(own.filter(x => new Set(x.r.tokens).size === new Set(x.rest).size && x.r.tokens.every(t => x.rest.includes(t))).map(x => x.r), 'set');
  if (vs) return vs;
  const sub = rows.filter(r => bare.every(t => r.tokens.includes(t)));
  if (sub.length) {
    const min = Math.min(...sub.map(r => r.tokens.length));
    const d = decide(sub.filter(r => r.tokens.length === min), 'subset');
    if (d) return d;
  }
  return { kind: 'no-item', slug, phrase: bare };
}

/**
 * Another restaurant chain named in the rest of the line (`jersey mike's chipotle cheese steak`), or null. A loaded chain's
 * spelling counts as a chain (`panera`); a chain word that is one of chain `slug`'s dish words does not (s481 CHIPOTLE-IN-NAME).
 */
export function otherChainIn(rest: string[], slug: string, menus: ChainMenus): string | null {
  const same = menus.spellings.filter(s => s.slug === slug).map(s => s.tokens.join(' '));
  const dish = menus.dishWords.get(slug);
  for (let n = 4; n >= 1; n--) for (let i = 0; i + n <= rest.length; i++) {
    const g = rest.slice(i, i + n).join(' ');
    if (same.some(x => g === x || g.startsWith(x + ' '))) continue;
    const w = chainWordAt(rest.slice(i, i + n), menus.spellings, slug);
    if (w && !dish?.has(w)) return g;
  }
  return null;
}

/** True when `text` spells chain `slug` (any of its spellings, as a whole-token span). The route's typed-text guard (R2). */
export function chainSpelledIn(text: unknown, slug: string, menus: ChainMenus): boolean {
  if (typeof text !== 'string') return false;
  const t = normalise(text).split(' ').filter(Boolean);
  return menus.spellings.some(s => s.slug === slug && findSpan(t, s.tokens) >= 0);
}

/**
 * True when `t[i]` is the rest of chain `slug`'s trading name (`CHAIN_NAME_TAILS`) and no row of the chain prints it before
 * `t[i + 1]`: `panera bread broccoli cheddar soup bowl` names Panera's bowl, while `panera bread bowl ...` and `panera bread
 * portion croissant` keep `bread` as the dish's own word (s481 PANERA-BREAD-SPELLING).
 */
function nameTailAt(t: string[], i: number, slug: string, menus: ChainMenus): boolean {
  const w = menus.nameTails.get(slug);
  if (!w || i >= t.length || singular(t[i]) !== w) return false;
  if (i + 1 >= t.length) return true;
  const pair = [w, singular(t[i + 1])];
  return !(menus.rowsBySlug.get(slug) ?? []).some(r => findSpan(normalise(r.item.name).split(' ').map(singular), pair) >= 0);
}

/** The negators a menu prints a removal row with (`Farmhouse Crunch Salad - No Almonds`, `Crispers without Sauce`), s481 REMOVAL-CLAUSE. */
const PRINTED_NEGATORS: ReadonlySet<string> = new Set(['no', 'without']);

/**
 * True when the hit row PRINTS the removal clause the line carries (s481 REMOVAL-CLAUSE): the clause, with the chain's own
 * spelling and trading-name tail read out (`no almonds panera bread`), is a printed negator and the words right after one
 * in the row's name (`Farmhouse Crunch Salad - No Almonds`). That row IS the dish without the part, so it bills as printed
 * wherever the chain word sits. Any other removal still falls through: a part the row does not print, or prints elsewhere
 * (`... hash browns no bacon` is not `Hash Brown Scramble Bowl w/ Bacon - no hash browns`), and a negator no menu prints
 * (`minus`, `w/o`, `hold the`, `sin`).
 */
function removalPrinted(item: ChainItem, clause: string, slug: string, menus: ChainMenus): boolean {
  let t = normalise(clause).split(' ').filter(Boolean);
  for (const s of menus.spellings) {
    if (s.slug !== slug) continue;
    for (let k = findSpan(t, s.tokens); k >= 0; k = findSpan(t, s.tokens)) {
      const end = k + s.tokens.length;
      t = [...t.slice(0, k), ...t.slice(end + (nameTailAt(t, end, slug, menus) ? 1 : 0))];
    }
  }
  if (!PRINTED_NEGATORS.has(t[0] ?? '')) return false;
  const part = tokens(t.slice(1).join(' ')).filter(x => !SIZE_WORDS.has(x));
  const row = tokens(item.name).filter(x => !SIZE_WORDS.has(x));
  return part.length > 0 && [...PRINTED_NEGATORS].some(n => findSpan(row, [n, ...part]) >= 0);
}

/** `name` is `parseIngredientLine(rawText).name` when the line parsed, else rawText. Never a brand field. */
export function readChainLine(name: string, menus: ChainMenus): ChainDecision {
  const t = normalise(name).split(' ').filter(Boolean);
  // s481 CHIPOTLE-IN-NAME: each chain spelled in the line is tried, in spelling order; the first with no other chain wins.
  const tried = new Set<string>();
  let first: ChainDecision | null = null;
  for (const s of menus.spellings) {
    if (tried.has(s.slug)) continue;
    const at = findSpan(t, s.tokens);
    if (at < 0) continue;
    tried.add(s.slug);
    const end = at + s.tokens.length;
    let rest = [...t.slice(0, at), ...t.slice(end + (nameTailAt(t, end, s.slug, menus) ? 1 : 0))];
    // s481 CHAIN-ALIASES: a chain named twice (`raising canes canes sauce`) is named once. `buildChainMenus()` read the
    // shorter spelling out of the row's name (`Cane's Sauce` -> `sauce`), so every other own spelling leaves the line too.
    for (const o of menus.spellings) {
      if (o.slug !== s.slug) continue;
      for (let k = findSpan(rest, o.tokens); k >= 0; k = findSpan(rest, o.tokens)) rest = [...rest.slice(0, k), ...rest.slice(k + o.tokens.length)];
    }
    const other = otherChainIn(rest, s.slug, menus);
    if (!other) return matchItem(s.slug, tokens(rest.join(' ')), menus);
    if (!first) first = { kind: 'other-chain', slug: s.slug, other };
  }
  return first ?? { kind: 'no-chain' };
}

/**
 * True when the typed words carry, in the PLURAL, the row's HEAD noun printed in the SINGULAR (`breadsticks` for
 * `Breadstick - Cheese`, `nuggets` for `Kentucky Fried Nugget`): the line counts pieces of a one-piece row without
 * saying how many (s481 PIECES). The head is the last word of the name's first " - " segment, parentheses dropped, so a
 * plural modifier names the dish, not a count (`fajitas` for `Fajita Shrimp`). The chain's own spelling (`dominos`,
 * `chilis`) and the size words (`kids`) are never a count.
 */
export function pluralOfOnePiece(item: ChainItem, read: string, slug: string, menus: ChainMenus): boolean {
  let typed = normalise(read).split(' ').filter(Boolean);
  for (const s of menus.spellings) {
    if (s.slug !== slug) continue;
    const at = findSpan(typed, s.tokens);
    if (at >= 0) { typed = [...typed.slice(0, at), ...typed.slice(at + s.tokens.length)]; break; }
  }
  // A name that prints a count above one (`Vegetable Spring Roll (2 rolls)`, `8 ct Nuggets`) is the pack, never one piece.
  if (/\b(?:[2-9]|\d{2,})\b/.test(normalise(item.name))) return false;
  const head = normalise(item.name.split(' - ')[0].replace(/\([^)]*\)/g, ' ')).split(' ').filter(Boolean).pop();
  return !!head && singular(head) === head && typed.some(w => w !== head && !SIZE_WORDS.has(w) && singular(w) === head);
}

/**
 * True when the row is ONE piece (its name prints no count above one and its `pieceHead()` is singular: `Wing`) and the chain
 * also prints a pack of 2 or more of that piece (`packCount()`: `Classic Bone-In Wings (6 pcs)`), kids rows aside (s483 PIECE-VS-PACK): a typed count may
 * then name pieces or packs, and the menu does not say which.
 */
function packOfPiecePrinted(item: ChainItem, slug: string, menus: ChainMenus): boolean {
  const h = pieceHead(item);
  const n = printedCount(item);
  if (!h || (n ?? 1) > 1 || (n == null && singular(h) !== h)) return false;
  return (menus.rowsBySlug.get(slug) ?? []).some(r => r.item !== item && !isKidsRow(r.item) && (packCount(r.item) ?? 0) >= 2
    && singular(pieceHead(r.item)) === singular(h));
}

/**
 * True when the words name ONE piece of a row printed as a pack of pieces (s483 PIECE-VS-PACK): the row's `pieceHead()` is
 * the plural of a piece word (`pieceWords`: `Chick-fil-A Nuggets`, the 8-ct; `BBQ Caesar Wings`), and the words carry it
 * only in the singular (`chick fil a nugget`), with no number in them. One piece is not printed: fall through.
 */
function onePieceOfPack(item: ChainItem, read: string, slug: string, menus: ChainMenus): boolean {
  const h = pieceHead(item);
  const one = singular(h);
  if (!h || one === h || !menus.pieceWords.has(one)) return false;
  let typed = normalise(read).split(' ').filter(Boolean);
  for (const s of menus.spellings) {
    if (s.slug !== slug) continue;
    const at = findSpan(typed, s.tokens);
    if (at >= 0) { typed = [...typed.slice(0, at), ...typed.slice(at + s.tokens.length)]; break; }
  }
  return typed.includes(one) && !typed.some(w => w !== one && singular(w) === one) && !typed.some(w => /^\d+$/.test(w));
}

/** Strategies the lane may fire on. `subset` is measured, never fired. */
export const FIRING_STRATEGIES: ReadonlySet<string> = new Set(['exact', 'set']);

export const CHAIN_ID_PREFIX = 'chain_';
const CHAIN_ID_RE = /^chain_([a-z0-9-]+-[a-z]{2})_([a-z0-9-]+)$/;
export function chainFoodId(slug: string, key: string): string { return `${CHAIN_ID_PREFIX}${slug}_${key}`; }
export function parseChainFoodId(id: string): { slug: string; key: string } | null {
  const m = CHAIN_ID_RE.exec(id);
  return m ? { slug: m[1], key: m[2] } : null;
}

/** Grams of ONE item: the chain's own weight, else the placeholder kcal / 2 (the FatSecret macros-only precedent). */
export function unitGrams(item: ChainItem): { grams: number; estimated: boolean } {
  if (item.servingG != null && item.servingG > 0) return { grams: item.servingG, estimated: false };
  return { grams: Math.max(1, (item.panel.kcal ?? 0) / 2), estimated: true };
}

const hasMacros = (p: Panel) => p.kcal != null && p.proteinG != null && p.carbsG != null && p.fatG != null;

/**
 * Why a hit must still fall through to today's pipeline, or null. `unitKind` is `normalizeUnitToken(unit).kind`.
 *  - removal: the line carries a removal clause (`no mayo`) the hit row does not print (`removalPrinted()`, s481 REMOVAL-CLAUSE).
 *  - macros-unpublished: the chain publishes no protein, carbs or fat for the row (the card would show 0 g).
 *  - measured-no-grams / measured-volume: a weight with no published grams to convert it, or any volume.
 *  - piece-count: `four nuggets` counts pieces of an item the chain sells as a pack (its name is plural).
 */
export function laneSkipReason(item: ChainItem, qty: number, unitKind: string | null, removal: boolean): string | null {
  if (removal) return 'removal';
  if (!hasMacros(item.panel)) return 'macros-unpublished';
  if ((unitKind === 'mass' || unitKind === 'volume') && !(item.servingG && item.servingG > 0)) return 'measured-no-grams';
  if (unitKind === 'volume') return 'measured-volume';
  const head = normalise(item.name).split(' ').filter(t => !SIZE_WORDS.has(t)).pop() ?? '';
  if (qty > 1 && Number.isInteger(qty) && head.endsWith('s') && !head.endsWith('ss')) return 'piece-count';
  return null;
}

export type ChainWireItem = {
  rawText: string;
  foodName: string;
  brandName: string;
  foodId: string;
  source: 'chain';
  matchConfidence: number;
  servingConfidence: number;
  quantity: number;
  unit: string;
  grams: number;
  nutrition: { calories: number; protein: number; carbs: number; fat: number; fiber: number | null; sugar: number | null; sodium: number | null };
  nutritionPer100g: { kcal100: number; protein100: number; carbs100: number; fat100: number; fiber100: number | null; sugar100: number | null; sodium100: number | null };
  servingOptions: Array<{ label: string; grams: number; type: 'weight' | 'count'; isDefault: boolean }>;
  portionEstimated?: true;
};

const r1 = (v: number) => Number(v.toFixed(1));
const r2 = (v: number) => Number(v.toFixed(2));
/** The variant's values after the name: `Coleslaw (regular)`, `Latte (oat, medium, iced)`. */
export function chainDisplayName(item: ChainItem, wholePie = false): string {
  // A whole pie drops the printed fraction (`MeatZZa (hand tossed, medium)`, never `1/5 pizza` on a 5/5 pie).
  // `serves=` never shows: the guide's name carries no count, and a shareable fires only as the whole order (s481 SHARE-PLATTER).
  // A value the name already prints is not shown again, compared as the reader reads words (`normalise()`, whole words):
  // `Boneless Chicken (3 pieces)`, `Barq’s Root Beer, Large`, `Chipotle Philly Wrap`, never `… (3 pieces) (3 pieces)`,
  // `…, Large (large)` or `… Wrap (wrap)` (s481 CHAIN-COUNT-DISPLAY). Display only: keys, variants and matching never read it.
  // A whole sandwich drops the printed part from the NAME too (`Italian`, never `Italian (1/2 sandwich)`), s481 SANDWICH-WHOLE.
  const part = wholePie ? /(?:^|;)serving=([^;]+)/.exec(item.variant ?? '')?.[1] : undefined;
  const name = part ? item.name.replace(` (${part})`, '') : item.name;
  const said = ` ${normalise(name)} `;
  const vals = (item.variant ?? '').split(';').filter(Boolean).filter(kv => !(wholePie && kv.startsWith('serving=')) && !kv.startsWith('serves='))
    .map(kv => kv.split('=')[1] ?? '').filter(Boolean)
    .filter(v => !normalise(v) || !said.includes(` ${normalise(v)} `));
  return vals.length ? `${name} (${vals.join(', ')})` : name;
}

/**
 * The parse wire item for a fired hit. `qty` and `unit` are what the route bills (`parsed.qty`, `parsed.unit ?? ''`).
 * Returns null for a row `laneSkipReason()` refuses on its panel or its unit (a defensive repeat, never a fire).
 */
export function chainWireItem(args: { rawText: string; slug: string; item: ChainItem; qty: number; unit: string; menus: ChainMenus; pie?: number }): ChainWireItem | null {
  const { rawText, slug, item, qty, unit, menus } = args;
  // `pie`: the row is 1/pie of a pie and the words named the whole pie (s481 SLICE-VS-PIE); one serving is then the pie.
  const pie = args.pie ?? 1;
  const p0 = item.panel;
  if (p0.kcal == null || p0.proteinG == null || p0.carbsG == null || p0.fatG == null) return null;
  const norm = unit ? normalizeUnitToken(unit) : null;
  if (norm?.kind === 'volume') return null;
  const ug0 = unitGrams(item);
  const ug = { grams: ug0.grams * pie, estimated: ug0.estimated };
  const p1 = (v: number | null) => (v == null ? null : v * pie);
  let grams: number;
  let factor: number;
  if (norm?.kind === 'mass') {
    if (ug.estimated) return null;
    grams = convertMass(qty, norm.unit as Unit, 'g');
    factor = grams / ug.grams;
  } else {
    grams = qty * ug.grams;
    factor = qty;
  }
  const p = { kcal: p0.kcal * pie, proteinG: p0.proteinG * pie, carbsG: p0.carbsG * pie, fatG: p0.fatG * pie,
    fiberG: p1(p0.fiberG), sugarG: p1(p0.sugarG), sodiumMg: p1(p0.sodiumMg) };
  const per100 = 100 / ug.grams;
  const scaled = (v: number | null, scale: number, round: (n: number) => number) => (v == null ? null : round(v * scale));
  // The chain publishes MILLIGRAMS; the wire carries GRAMS (api-contract "sodium is grams-or-null on every branch").
  const sodiumG = p.sodiumMg == null ? null : p.sodiumMg / 1000;
  const servingOptions: ChainWireItem['servingOptions'] = [{ label: pie > 1 ? (sandwichFraction(item) ? '1 sandwich' : '1 pizza') : servesOf(item) ? '1 order' : '1 serving', grams: r1(ug.grams), type: 'count', isDefault: true }];
  if (!ug.estimated) {
    servingOptions.push({ label: '100 g', grams: 100, type: 'weight', isDefault: false });
    servingOptions.push({ label: '1 oz', grams: convertMass(1, 'oz', 'g'), type: 'weight', isDefault: false });
  }
  return {
    rawText,
    foodName: chainDisplayName(item, pie > 1),
    brandName: menus.bySlug.get(slug)?.chainName ?? slug,
    foodId: chainFoodId(slug, item.key),
    source: 'chain',
    // An exact menu match of the chain's own row. The client's badge reads structure, never this number.
    matchConfidence: 1,
    servingConfidence: 1,
    quantity: qty,
    unit,
    grams: r1(grams),
    nutrition: {
      calories: r1(p.kcal * factor),
      protein: r1(p.proteinG * factor),
      carbs: r1(p.carbsG * factor),
      fat: r1(p.fatG * factor),
      fiber: scaled(p.fiberG, factor, r1),
      sugar: scaled(p.sugarG, factor, r1),
      sodium: scaled(sodiumG, factor, v => Number(v.toFixed(3))),
    },
    nutritionPer100g: {
      kcal100: r2(p.kcal * per100),
      protein100: r2(p.proteinG * per100),
      carbs100: r2(p.carbsG * per100),
      fat100: r2(p.fatG * per100),
      fiber100: scaled(p.fiberG, per100, r2),
      sugar100: scaled(p.sugarG, per100, r2),
      sodium100: scaled(sodiumG, per100, v => Number(v.toFixed(4))),
    },
    servingOptions,
    ...(ug.estimated ? { portionEstimated: true as const } : {}),
  };
}

export type ChainLaneResult = {
  decision: ChainDecision;
  qty: number;
  unit: string;
  name: string;
  removal: string;
  skip: string | null;
  fires: boolean;
  wire: ChainWireItem | null;
};

/**
 * The whole lane decision for one typed line: parse it as the route does (`parsed.qty`, `parsed.unit ?? ''`), read the
 * chain and the dish, apply the fall-through rules and build the wire item. The replay and the route seat (R2) call
 * this one function, so what the replay measures is what the route would run.
 */
export function chainLaneDecision(rawText: string, menus: ChainMenus): ChainLaneResult {
  const p = parseIngredientLine(rawText);
  // The count the route BILLS, `qty x multiplier` (s481 SERVING-WORDS): `Half a big mac` parses as qty 1 x multiplier 0.5.
  const qty = (p?.qty ?? 1) * (p?.multiplier ?? 1);
  const unit = p?.unit ?? '';
  const name = p?.name ?? rawText;
  const removal = itemRemovalClause(rawText)?.clause ?? bunBuildClause(rawText)?.clause ?? stripSoloRemoval(rawText)?.clause ?? '';
  const nu = unit ? normalizeUnitToken(unit) : null;
  // s481 CHAIN-SIZE: the parser lifts a typed size out of the name, as the unit (`large popeyes cajun fries` -> unit `large`)
  // or as a qualifier (`chick fil a small coca cola` -> qualifiers ['small']). Read it back, so it picks the row of that
  // size exactly as `popeyes large cajun fries` does, and bill a plain count of the sized row.
  const sizeUnit = nu?.kind === 'count' && ASKED_SIZES.has(nu.unit) ? nu.unit : null;
  const lifted = (p?.qualifiers ?? []).filter(q => SIZE_QUALIFIERS.has(q));
  let read = [...(sizeUnit ? [sizeUnit] : []), ...lifted, name].join(' ');
  let decision = readChainLine(read, menus);
  if (decision.kind === 'no-item') {
    // Spanish sizes only when the words as typed found no dish: `taco johns apple grande` is a dish, `popeyes cajun fries grande` a size.
    const words = normalise(read).split(' ').filter(Boolean);
    const es = words.map(w => SPANISH_SIZES.get(singular(w)) ?? w);
    if (es.some((w, i) => w !== words[i])) {
      const again = readChainLine(es.join(' '), menus);
      if (again.kind === 'hit') { read = es.join(' '); decision = again; }
    }
  }
  // s481 SLICE-VS-PIE: the words name a whole pie (`dominos meatzza pizza`, `a whole dominos meatzza`). Menu fraction rows
  // carry no `pizza` word, so read the line again without it, adopting only a firing hit on a fraction row.
  // An explicit `serving` is the printed serving (1/5 of a medium) and a weight is a weight: neither is the pie (refute-slice).
  const wholeUnit = nu?.kind === 'count' && nu.unit === 'whole';
  const servingUnit = nu?.kind === 'count' && nu.unit === 'serving';
  const pieWord = wholeUnit || tokens(read).some(t => PIE_WORDS.has(t) || WHOLE_PIE_WORDS.has(t));
  const pieTyped = !servingUnit && pieWord;
  if (pieWord && decision.kind !== 'hit') {
    const again = readChainLine(normalise(read).split(' ').filter(w => !PIE_WORDS.has(singular(w)) && !WHOLE_PIE_WORDS.has(singular(w))).join(' '), menus);
    if (again.kind === 'hit' && FIRING_STRATEGIES.has(again.strategy) && pieFraction(again.item) != null) decision = again;
  }
  // s481 SHARE-PLATTER: a shareable fires only when the words name the order or a share of it. `platter` is no menu
  // word, so a line that names it is read again without it, adopting only a firing hit on a shareable row.
  const typedWords = normalise(rawText).split(' ').filter(Boolean).map(singular);
  const platterWord = typedWords.some(w => PLATTER_WORDS.has(w));
  const platterNamed = !servingUnit && (platterWord || qty < 1);
  if (platterWord && decision.kind !== 'hit') {
    const again = readChainLine(normalise(read).split(' ').filter(w => !PLATTER_WORDS.has(singular(w))).join(' '), menus);
    if (again.kind === 'hit' && FIRING_STRATEGIES.has(again.strategy) && servesOf(again.item) != null) decision = again;
  }
  // s481 PIZZAHUT-SLICE-FIRE: `a slice of pizza hut large hand tossed pepperoni pizza`, `... pepperoni pizza slice`. A slice
  // row's name ends in `Slice` and carries no `pizza`: read the line again without `pizza`/`pie` and with `slice`,
  // adopting only a firing hit on a row printed as one slice. A bare pizza names no slice and is never read this way.
  const sliceUnit = nu?.kind === 'count' && nu.unit === 'slice';
  if ((sliceUnit || tokens(read).includes('slice')) && !(decision.kind === 'hit' && isSliceRow(decision.item))) {
    const words = dropWords(read, PIE_WORDS, menus);
    const again = readChainLine([...words, ...(words.some(w => singular(w) === 'slice') ? [] : ['slice'])].join(' '), menus);
    if (again.kind === 'hit' && FIRING_STRATEGIES.has(again.strategy) && isSliceRow(again.item)) decision = again;
  }
  const sliceOfRow = sliceUnit && decision.kind === 'hit' && isSliceRow(decision.item);
  // s481 SANDWICH-WHOLE: `a dominos italian sandwich`, `2 ... sandwiches`, `a whole dominos italian`. The row is named for the
  // printed half (`Italian (1/2 sandwich)`): read the line again with that part, adopting only a firing hit on a half row.
  const sandwichWord = tokens(read).some(t => SANDWICH_WORDS.has(t));
  let sandwichRead = false;
  // Words that already type the printed half or a serving (`2 dominos italian 1/2 sandwiches`, `2 halves of a ...`,
  // `... sandwich 1 serving`) are never read as the whole: they fall through as before (refute-sandwich).
  const partTyped = /(?:^|\s)(?:1\/2|½|half|halves|servings?)(?:\s|$)/.test(read.toLowerCase()) || /^hal(?:f|ves)$/.test(normalise(unit));
  if ((sandwichWord || wholeUnit) && !(decision.kind === 'hit' && FIRING_STRATEGIES.has(decision.strategy)) && !partTyped) {
    const again = readChainLine([...dropWords(read, SANDWICH_WORDS, menus), '1/2 sandwich'].join(' '), menus);
    if (again.kind === 'hit' && FIRING_STRATEGIES.has(again.strategy) && sandwichFraction(again.item) != null) { decision = again; sandwichRead = true; }
  }
  // s481 PANERA-SOUP-WORDS: `a cup of panera broccoli cheddar`, `2 bowls of ...`, `... soup bowl`, `... in a bread bowl`. Read
  // the line again with the unit as a word, without `soup`/`in`, then with `soup`, adopting only a firing hit on a vessel row.
  // A bread bowl only when the words say `bread bowl` together: `panera bread ... bowl` and `... bowl with bread` name none (refute-panerasoup),
  // on every read (s481 PANERA-BREAD-SPELLING: `panera mac and cheese bowl with bread` is a SET match of `Mac & Cheese - Bread Bowl`).
  const breadBowlTyped = findSpan(normalise(read).split(' ').map(singular), ['bread', 'bowl']) >= 0;
  const vesselUnit = (nu?.kind === 'volume' || nu?.kind === 'count') && VESSEL_SIZES.has(nu.unit) ? nu.unit : null;
  if ((vesselUnit || tokens(read).some(t => VESSEL_SIZES.has(t))) && !(decision.kind === 'hit' && FIRING_STRATEGIES.has(decision.strategy))) {
    const words = [...(vesselUnit ? [vesselUnit] : []), ...dropWords(read, VESSEL_FILLER, menus)];
    for (const w of [words, [...words, 'soup']]) {
      const again = readChainLine(w.join(' '), menus);
      const v = again.kind === 'hit' ? vesselOf(again.item) : null;
      if (again.kind === 'hit' && FIRING_STRATEGIES.has(again.strategy) && v != null && (v !== 'bread bowl' || breadBowlTyped)) { decision = again; break; }
    }
  }
  // s483 PIECE-VS-PACK: `8 chick fil a nuggets`, `6 popeyes classic bone-in wings`. A typed count of 2 or more (no unit, or
  // `piece`) is read again with the count as a menu prints it, adopting only a firing hit on a PACK row of that very count
  // (`packCount()`); that row then bills once.
  // Words that already print a count (`2 del taco caramel cheesecake bites (2 pc.)`) count orders of that row, as before.
  const pieceUnit = nu?.kind === 'count' && nu.unit === 'piece';
  const countTyped = Number.isInteger(qty) && qty >= 2 && (!unit || pieceUnit) && !tokens(read).some(t => /^\d+$/.test(t)) ? qty : null;
  let packRead = false;
  if (countTyped != null) {
    for (const w of [`${countTyped} ct ${read}`, `${countTyped} ${read}`]) {
      const again = readChainLine(w, menus);
      if (again.kind === 'hit' && FIRING_STRATEGIES.has(again.strategy) && packCount(again.item) === countTyped) { decision = again; packRead = true; break; }
    }
  }
  if (decision.kind !== 'hit') return { decision, qty, unit, name, removal, skip: null, fires: false, wire: null };
  // A count unit other than `serving` or a size (`slice`, `piece`) names a portion the row may not be: fall through (refute-reader-r2).
  const pie = pieFraction(decision.item);
  // s483 PIE-WORD: the words name the pie's AMOUNT, not only the dish (`pizza`): a share below one is a bare share (no unit);
  // a count of 2 or more is not (`2 ... pizza`, `8 ... pizza` read as slices as often), and a typed part word never is
  // (`2 ... pizza pieces`, `a large slice of ...`, `half a ... pizza slice`: the parser drops some of them from the name).
  // The wire keeps `pieTyped`: a weight bills its grams either way, and a weight never reads `pie-unsaid`.
  const pieNamed = pieTyped && !typedWords.some(w => PIE_PART_WORDS.has(w))
    && (wholeUnit || (!unit && qty > 0 && qty < 1) || tokens(read).some(t => WHOLE_PIE_WORDS.has(t)) || sizeNamed(decision.item, tokens(read)));
  // The words named the whole sandwich (an explicit `serving` is the printed half, as for a pie).
  const sandwich = sandwichRead && !servingUnit ? sandwichFraction(decision.item) : null;
  const shareable = servesOf(decision.item) != null;
  // s481 PIECES: `pizza hut breadsticks` names some sticks, never one; only a typed count of 2 or more bills them.
  const countUnsaid = !pie && !shareable && !servingUnit && nu?.kind !== 'mass' && !(Number.isInteger(qty) && qty >= 2)
    && (pluralOfOnePiece(decision.item, read, decision.slug, menus) || (sandwich != null && qty === 1 && tokens(read).includes('sandwiche')));
  // `a slice` / `2 slices` of a row printed as one slice is that many rows (s481 PIZZAHUT-SLICE-FIRE).
  // `a whole panera caesar salad` names the printed whole (s481 PANERA-BARE-NAMES), as `a whole` names a pie or a sandwich.
  const wholeRow = wholeUnit && sizeOf(decision.item) === 'whole';
  // `a cup of` / `2 bowls of` a row printed in that vessel counts the vessel (s481 PANERA-SOUP-WORDS); a count of vessels is never pieces.
  const vessel = vesselOf(decision.item);
  const vesselRow = vesselUnit != null && vessel === vesselUnit;
  const skip = nu?.kind === 'count' && nu.unit !== 'serving' && !sizeUnit && !vesselRow && !(wholeUnit && (pie || shareable || sandwich || wholeRow)) && !sliceOfRow && !packRead ? 'unit-not-a-serving'
    : pie && !pieNamed && !servingUnit && nu?.kind !== 'mass' ? 'pie-unsaid'
    : shareable && !platterNamed ? 'platter-unsaid'
    : sizeNotOnRow(decision.item, tokens(read)) ? 'size-not-on-menu'
    : vessel === 'bread bowl' && !breadBowlTyped && FIRING_STRATEGIES.has(decision.strategy) ? 'bread-bowl-unsaid'
    : countUnsaid ? 'count-unsaid'
    // s483 PIECE-VS-PACK: a count of one piece the chain also sells in packs (`6 popeyes wings`), and one piece of a pack.
    : countTyped != null && !packRead && packOfPiecePrinted(decision.item, decision.slug, menus) ? 'pack-printed'
    : countTyped == null && nu?.kind !== 'mass' && onePieceOfPack(decision.item, read, decision.slug, menus) ? 'one-of-pack'
    // `2 orders of ...` counts orders, never pieces: the piece-count rule reads qty 1 for a named shareable.
    : laneSkipReason(decision.item, shareable || vessel != null || packRead ? 1 : qty, nu && !sizeUnit && !wholeUnit && !vesselRow && !packRead ? nu.kind : null,
      removal !== '' && !removalPrinted(decision.item, removal, decision.slug, menus));
  const orderUnit = shareable && /^orders?$/.test(normalise(unit));
  const wire = !skip && FIRING_STRATEGIES.has(decision.strategy)
    ? chainWireItem({ rawText, slug: decision.slug, item: decision.item, qty: packRead ? 1 : qty, unit: sizeUnit || wholeUnit || orderUnit || sliceOfRow || vesselRow || packRead ? '' : unit, menus, pie: (pieTyped ? pie : null) ?? sandwich ?? 1 })
    : null;
  return { decision, qty, unit, name, removal, skip, fires: wire != null, wire };
}
