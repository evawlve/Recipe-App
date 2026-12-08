import * as fs from 'fs';
import * as path from 'path';
import {
  CHAIN_WORDS, buildChainMenus, chainDisplayName, chainFoodId, chainLaneDecision, chainSpelledIn, clearChainMenusCache,
  loadChainMenus, normalise, parseChainFoodId, pieFraction, readChainLine, servesOf,
} from '../reader';
import { isRestaurantChain } from '../../nlp/restaurant-brand-fill';
import { detectBrandInQuery } from '../../mapping/brand-detector';
import { checkAtwater } from '../snapshot';
import { SYNTH, SYNTH_SNAPSHOTS, SYNTH_WORDS, chain, item } from './synthetic-menus';

// s483 SYNTHETIC-MENUS, the UNBRANDED read and the rules of the fixture itself. The invented chains are in no brand list,
// so here the parser strips qualifiers and unit hints as it does for any unbranded line; `synthetic-branded.test.ts` reads
// the same menus the way a real chain's line is read. Every name and number here is invented.

const REPO = path.join(__dirname, '..', '..', '..', '..');
const fire = (line: string) => {
  const r = chainLaneDecision(line, SYNTH);
  return r.wire ? `${r.wire.foodId.replace(/^chain_[a-z-]+-zz_/, '')} ${r.wire.quantity} ${r.wire.nutrition.calories}` : `${r.decision.kind}${r.skip ? ':' + r.skip : ''}`;
};

describe('the synthetic menus are invented and test-only', () => {
  const words = new Set<string>();
  for (const s of SYNTH_SNAPSHOTS) words.add(normalise(s.chainName));
  for (const list of Object.values(SYNTH_WORDS.spellings)) for (const w of list) words.add(w);
  it('no invented chain name or spelling is a brand, a restaurant chain or a real chain\'s spelling', () => {
    const real = new Set(Object.values(CHAIN_WORDS.spellings).flat());
    const hits = [...words].filter(w => detectBrandInQuery(w).isBranded || isRestaurantChain(w) || real.has(w));
    expect([words.size, hits]).toEqual([11, []]);
  });
  it('every invented slug ends in -zz, and no real slug does', () => {
    expect(SYNTH_SNAPSHOTS.map(s => s.chain).filter(c => !c.endsWith('-zz'))).toEqual([]);
    expect(Object.keys(CHAIN_WORDS.spellings).filter(c => c.endsWith('-zz'))).toEqual([]);
  });
  it('no file outside a __tests__ directory imports them, and the loader never reads a .ts file', () => {
    const importers: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|tsx|js)$/.test(e.name) && !p.includes(`${path.sep}__tests__${path.sep}`) && /synthetic-menus/.test(fs.readFileSync(p, 'utf8'))) importers.push(p);
      }
    };
    for (const d of ['src', 'scripts']) walk(path.join(REPO, d));
    expect(importers).toEqual([]);
    clearChainMenusCache();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const m = loadChainMenus(__dirname);
    expect([m.bySlug.size, m.error?.startsWith('no chain menus in ')]).toEqual([0, true]);
    warn.mockRestore();
    clearChainMenusCache();
  });
});

describe('the production chain words reach their chain on an invented menu (CHAIN-SPELLINGS, CHAIN-ALIASES, BREAD-SPELLING)', () => {
  // One invented dish under each REAL slug: the table is walked, no real menu is read.
  const slugs = Object.keys(CHAIN_WORDS.spellings);
  const menus = buildChainMenus(slugs.map(slug => chain(slug, slug, [item('quux-stack', 'Quux Stack', 400)])));
  it('every spelling reads its own chain and fires the invented dish', () => {
    const off: string[] = [];
    for (const slug of slugs) {
      for (const sp of CHAIN_WORDS.spellings[slug]) {
        const d = readChainLine(`${sp} quux stack`, menus);
        if (!(d.kind === 'hit' && d.slug === slug)) off.push(`${slug}:${sp}:${d.kind}`);
      }
    }
    expect(off).toEqual([]);
  });
  it('the possessive and run-together forms people type reach their chain (a list of its own: the walk above only reads the table)', () => {
    const off: string[] = [];
    for (const [typed, slug] of [["taco bell's", 'taco-bell-us'], ["chick-fil-a's", 'chick-fil-a-us'], ['tacojohns', 'taco-johns-us'],
      ['pandaexpress', 'panda-express-us'], ['firstwatch', 'first-watch-us'], ['slimchickens', 'slim-chickens-us'], ["kfc's", 'kfc-us'],
      ['littlecaesars', 'little-caesars-us'], ['deltaco', 'del-taco-us'], ["del taco's", 'del-taco-us'], ["ihop's", 'ihop-us'],
      ["subway's", 'subway-us'], ["panera's", 'panera-us'], ["qdoba's", 'qdoba-us'], ["pizza hut's", 'pizza-hut-us']]) {
      const d = readChainLine(`${typed} quux stack`, menus);
      if (!(d.kind === 'hit' && d.slug === slug)) off.push(typed);
    }
    expect(off).toEqual([]);
  });
  it('every spelling people type still reaches its chain (a PINNED copy of the table: dropping an alias is red here, not only on the real menus)', () => {
    const PINNED: Record<string, string> = {
      'mcdonalds-us': 'mcdonalds|mcdonald|mcds|mcd|mcdonals|mc donalds|mc donald|mickey ds',
      'chick-fil-a-us': 'chick fil a|chickfila|chick fila|chik fil a|chic fil a|chick fil as|chick fil|chickfilla|chick fill a',
      'taco-bell-us': 'taco bell|tacobell|taco bells',
      'taco-johns-us': 'taco johns|taco john|tacojohns',
      'chipotle-us': 'chipotle',
      'popeyes-us': 'popeyes|popeye',
      'chilis-us': 'chilis',
      'applebees-us': 'applebees|applebee',
      'panda-express-us': 'panda express|pandaexpress',
      'first-watch-us': 'first watch|firstwatch',
      'slim-chickens-us': 'slim chickens|slim chicken|slimchickens',
      'kfc-us': 'kfc|kfcs',
      'moes-us': 'moes|moe s',
      'little-caesars-us': 'little caesars|littlecaesars|little ceasars|little caesers|little ceasers',
      'five-guys-us': 'five guys|fiveguys',
      'del-taco-us': 'del taco|deltaco|del tacos',
      'raising-canes-us': 'raising canes|canes|raising cane|raisingcanes',
      'papa-johns-us': 'papa johns|papa john|papajohns',
      'dominos-us': 'dominos|dominoes',
      'pizza-hut-us': 'pizza hut|pizzahut|pizza huts',
      'jack-in-the-box-us': 'jack in the box|jack n the box|jack in box|jackinthebox',
      'el-pollo-loco-us': 'el pollo loco|pollo loco|elpolloloco',
      'cheesecake-factory-us': 'cheesecake factory|cheesecakefactory|cheesecake factorys',
      'ihop-us': 'ihop|ihops|i hop',
      'qdoba-us': 'qdoba|qdobas|q doba',
      'subway-us': 'subway|subways',
      'panera-us': 'panera|paneras',
      'portillos-us': 'portillos|portillo',
      'culvers-us': 'culvers|culver',
      'arbys-us': 'arbys|arby|arbies',
    };
    const off: string[] = [];
    for (const [slug, list] of Object.entries(PINNED)) {
      for (const sp of list.split('|')) {
        const d = readChainLine(`${sp} quux stack`, menus);
        if (!(d.kind === 'hit' && d.slug === slug)) off.push(`${slug}:${sp}`);
      }
    }
    expect([Object.keys(PINNED).length, off]).toEqual([slugs.length, []]);
  });
  it('every multi-word first spelling has its no-space form', () => {
    const missing = slugs.filter(s => {
      const first = CHAIN_WORDS.spellings[s][0];
      return first.includes(' ') && !CHAIN_WORDS.spellings[s].includes(first.replace(/ /g, ''));
    });
    expect(missing).toEqual([]);
  });
  it('every trading-name tail is read out after its chain\'s spelling', () => {
    const off: string[] = [];
    for (const [slug, tail] of CHAIN_WORDS.nameTails) {
      const d = readChainLine(`${CHAIN_WORDS.spellings[slug][0]} ${tail} quux stack`, menus);
      if (!(d.kind === 'hit' && d.slug === slug && d.strategy === 'exact')) off.push(slug);
    }
    expect([CHAIN_WORDS.nameTails.size, off]).toEqual([1, []]);
  });
  it('a food word or another brand is never read as a chain', () => {
    for (const line of ['panda glorp chicken', 'hello panda quux', 'moe quux', '2 chipotles in adobo', 'a little caesar salad',
      'little caesar glorp bread', 'kentucky fried chicken quux stack', '5 guys quux stack', 'guys pizza', 'del monte peaches',
      'pepper jack cheese', 'monterey jack', 'jack links beef jerky', '1 tsp cane sugar', 'a candy cane', 'domino brown sugar',
      'papas fritas', 'arroz con pollo', 'pollo asado', 'cfa quux', 'jitb quux', 'maccas quux stack', 'chili cheese fries', 'bowl of chili']) {
      expect([line, chainLaneDecision(line, menus).decision.kind]).toEqual([line, 'no-chain']);
    }
  });
});

describe('synthetic: the unbranded read', () => {
  it('a size the parser lifts into qualifiers is read back, and one the menu does not have blocks the match', () => {
    for (const [l, r] of [['zorblax small fizzwater', 'fizzwater-small 1 158'], ['zorblax fizzwater large', 'fizzwater-large 1 313'],
      ['large zorblax glorp fries', 'glorp-fries-large 1 311'], ['zorblax xl fizzwater', 'no-item'], ['medium zorblax glorp fries', 'hit:size-not-on-menu']]) {
      expect([l, fire(l)]).toEqual([l, r]);
    }
  });
  it('the reader alone: spellings, the dish words and the piece words are built from the menus', () => {
    expect([...SYNTH.dishWords].filter(([, w]) => w.size > 0).map(([s, w]) => `${s}:${[...w].join(',')}`)).toEqual(['zorblax-zz:vexlund']);
    expect([...SYNTH.pieceWords].sort()).toEqual(['bit', 'bite', 'finger', 'snibbet', 'tender', 'wing']);
    expect(readChainLine('zorblax vexlund melt', SYNTH)).toMatchObject({ kind: 'hit', slug: 'zorblax-zz', strategy: 'exact' });
    expect(readChainLine('vexlund melt from zorblax', SYNTH)).toMatchObject({ kind: 'hit', slug: 'zorblax-zz' });
    expect(readChainLine('zorblax zorby sauce', SYNTH)).toMatchObject({ kind: 'hit', slug: 'zorblax-zz', strategy: 'exact' });
    expect(readChainLine('quelvory bread mumblebean bowl', SYNTH)).toMatchObject({ kind: 'hit', slug: 'quelvory-zz' });
    expect(readChainLine('quelvory whole wumpus dressing', SYNTH)).toMatchObject({ kind: 'hit', strategy: 'set', item: expect.objectContaining({ key: 'dressing-wumpus-whole' }) });
    expect(readChainLine('glorp stack', SYNTH)).toEqual({ kind: 'no-chain' });
  });
  it('chainSpelledIn finds a spelling as whole tokens only', () => {
    expect(chainSpelledIn('Two Zorblax glorp stacks and a fizzwater', 'zorblax-zz', SYNTH)).toBe(true);
    expect(chainSpelledIn("a zorblax's glorp stack", 'zorblax-zz', SYNTH)).toBe(true);
    expect(chainSpelledIn('a glorp stack', 'zorblax-zz', SYNTH)).toBe(false);
    expect(chainSpelledIn('zorblaxland cookies', 'zorblax-zz', SYNTH)).toBe(false);
    expect(chainSpelledIn(undefined, 'zorblax-zz', SYNTH)).toBe(false);
  });
  it('every synthetic key round-trips as a chain food id, and every panel passes the Atwater check', () => {
    expect(SYNTH_SNAPSHOTS.flatMap(checkAtwater)).toEqual([]);
    const bad = SYNTH_SNAPSHOTS.flatMap(s => s.items.filter(i => {
      const back = parseChainFoodId(chainFoodId(s.chain, i.key));
      return !back || back.slug !== s.chain || back.key !== i.key;
    }).map(i => i.key));
    expect(bad).toEqual([]);
  });
  it('pieFraction, servesOf and the card name read only what the row prints', () => {
    expect(pieFraction(item('a', 'A', 1, { variant: 'crust=hand flumped;serving=1/8 pizza;size=large' }))).toBe(8);
    for (const v of ['serving=1/2 sandwich', 'serving=1 dish', 'serving=1/4 of tots', 'size=large', null]) expect([v, pieFraction(item('c', 'C', 1, { variant: v }))]).toEqual([v, null]);
    expect(servesOf(item('a', 'A', 1, { variant: 'diet=gluten free;serves=2' }))).toBe('2');
    for (const v of ['serving=1/5 pizza', 'size=large', 'menu=kids', null]) expect([v, servesOf(item('c', 'C', 1, { variant: v }))]).toEqual([v, null]);
    expect(chainDisplayName(item('a', 'Mini Glorps', 1, { variant: 'size=mini' }))).toBe('Mini Glorps');
    expect(chainDisplayName(item('b', 'Minimal Glorps', 1, { variant: 'size=mini' }))).toBe('Minimal Glorps (mini)');
    expect(chainDisplayName(item('c', 'Glorp Tots (4 pieces)', 1, { variant: 'serving=4 pieces;size=large' }))).toBe('Glorp Tots (4 pieces) (large)');
    expect(chainDisplayName(item('e', 'Megazza', 1, { variant: 'crust=thin;serving=1/8 pizza' }), true)).toBe('Megazza (thin)');
  });
});
