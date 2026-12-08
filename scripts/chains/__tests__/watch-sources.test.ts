import { readdirSync } from 'node:fs';
import type { ChainAdapter } from '../lib/adapter';
import { sha256 } from '../lib/adapter';
import { CHAIN_FETCH_GAP_MS, CHAIN_USER_AGENT } from '../lib/polite-fetch';
import type { WatchDeps, WatchResponse } from '../lib/watch';
import { WATCH_MAX_GETS_PER_CHAIN, fileOf, landingNames, planGets, watchAll, watchChain, watchTargets } from '../lib/watch';
import { ADAPTERS } from '../adapters';
import { HAVE_REAL_MENUS, REAL_MENUS } from './committed-menu';
import type { ChainItem, ChainSnapshot, ChainSource } from '../../../src/lib/chains/snapshot';

const NOW = new Date('2026-12-06T02:00:00.000Z');
const panel = (kcal: number) => ({ kcal, proteinG: 1, carbsG: 1, fatG: 1, satFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 0, fiberG: 0, sugarG: 0, addedSugarG: null });
const item = (key: string, kcal: number, sourceId = 'page'): ChainItem => ({ key, name: key, aliases: [], variant: null, servingG: null, panel: panel(kcal), sourceId, parts: [] });

/** A body "a=100;b=200" parses to items a and b; "throw" throws; the date hook reads "date=YYYY-MM-DD". */
const parseBody = (body: string, sourceId: string): ChainItem[] => {
  if (body.includes('throw')) throw new Error('layout moved');
  return body.split(';').filter((p) => /^[a-z]+=\d+$/.test(p)).map((p) => item(p.split('=')[0], Number(p.split('=')[1]), sourceId));
};
const adapterOf = (over: Partial<ChainAdapter> = {}): ChainAdapter => ({
  chain: 'tiny-us', chainName: 'Tiny', country: 'US', route: 'html-table',
  sources: [{ id: 'page', kind: 'html-table', url: 'https://tiny.test/n', landingUrl: null, file: 'n.html' }],
  sourceDate: (_id, body) => body.match(/date=(\d{4}-\d{2}-\d{2})/)?.[1] ?? null,
  parse: (bodies) => ({ items: Object.entries(bodies).flatMap(([id, b]) => parseBody(b, id)), components: [] }),
  spotChecks: [],
  ...over,
});
const COMMITTED = 'a=100;b=200;date=2026-11-01';
const source = (over: Partial<ChainSource> = {}): ChainSource => ({
  id: 'page', kind: 'html-table', url: 'https://tiny.test/n', landingUrl: null, sourceDate: '2026-11-01', generatedAt: null,
  fetchedAt: '2026-11-20', contentHash: sha256(COMMITTED), ...over,
});
const snapOf = (sources: ChainSource[] = [source()], items: ChainItem[] = [item('a', 100), item('b', 200)]): ChainSnapshot => ({
  schemaVersion: 1, chain: 'tiny-us', chainName: 'Tiny', country: 'US', route: sources[0].kind, sources, components: [], items, spotChecks: [],
});
const ok = (body: string, status = 200, location: string | null = null): WatchResponse => ({ status, location, lastModified: null, etag: null, body: Buffer.from(body) });

function fakeDeps(pages: Record<string, WatchResponse | Error>) {
  const calls: { url: string; ua: string; redirect: string }[] = [];
  const sleeps: number[] = [];
  const deps: WatchDeps = {
    get: async (url, init) => {
      calls.push({ url, ua: init.headers['User-Agent'], redirect: init.redirect });
      const r = pages[url];
      if (r instanceof Error) throw r;
      if (!r) throw new Error(`unexpected GET ${url}`);
      return r;
    },
    sleep: async (ms) => { sleeps.push(ms); },
    now: () => NOW,
    pdfToTsv: async (pdf) => `tsv:${pdf.toString('utf8')}`,
  };
  return { deps, calls, sleeps };
}
const run = async (adapter: ChainAdapter | null, snap: ChainSnapshot | null, pages: Record<string, WatchResponse | Error>) => {
  const f = fakeDeps(pages);
  const line = await watchChain({ chain: 'tiny-us', adapter, snapshot: snap }, f.deps, { value: true });
  return { line, ...f };
};

describe('watchTargets: every adapter and every committed menu, no hand list', () => {
  it('covers each key of ADAPTERS and each menu in CHAIN_MENUS_DIR (none in CI), once, sorted', () => {
    const menus = HAVE_REAL_MENUS ? readdirSync(REAL_MENUS).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : [];
    const fake = Object.fromEntries(menus.map((m) => [m, snapOf()]));
    const slugs = watchTargets(ADAPTERS, fake).map((t) => t.chain);
    expect(slugs).toEqual([...new Set([...Object.keys(ADAPTERS), ...menus])].sort());
    expect(Object.keys(ADAPTERS).every((k) => slugs.includes(k))).toBe(true);
  });
  it('pairs a menu with no adapter as adapter null, and an adapter with no menu as snapshot null', () => {
    const t = watchTargets({ 'tiny-us': adapterOf() }, { 'walled-us': snapOf() });
    expect(t.map((x) => [x.chain, !!x.adapter, !!x.snapshot])).toEqual([['tiny-us', true, false], ['walled-us', false, true]]);
  });
});

describe('planGets', () => {
  it('reads a pdf source landing first, and never a non-pdf landing', () => {
    const pdf = snapOf([source({ kind: 'pdf', url: 'https://t.test/g-R4.pdf', landingUrl: 'https://t.test/menu' })]);
    expect(planGets(pdf, NOW).map((g) => `${g.role}:${g.url}`)).toEqual(['landing:https://t.test/menu', 'source:https://t.test/g-R4.pdf']);
    const nix = snapOf([source({ kind: 'nutritionix', landingUrl: 'https://t.test/nutrition' })]);
    expect(planGets(nix, NOW).map((g) => g.role)).toEqual(['source']);
  });
  it('does not fetch a landing that is itself a source', () => {
    const kfc = snapOf([source({ id: 'calc', kind: 'pdf', url: 'https://cdn.test/1-0-2.json.gz', landingUrl: 'https://t.test/p' }), source({ id: 'p', url: 'https://t.test/p', landingUrl: 'https://t.test/p' })]);
    expect(planGets(kfc, NOW).map((g) => g.url)).toEqual(['https://cdn.test/1-0-2.json.gz', 'https://t.test/p']);
  });
  it(`never plans more than ${WATCH_MAX_GETS_PER_CHAIN} GETs, and the weekly rotation reaches every source within a cycle`, () => {
    const many = snapOf('abcdefgh'.split('').map((c) => source({ id: c, url: `https://t.test/${c}` })));
    const seen = new Set<string>();
    for (let w = 0; w < 4; w += 1) {
      const plan = planGets(many, new Date(NOW.getTime() + w * 7 * 86400000));
      expect(plan.length).toBe(WATCH_MAX_GETS_PER_CHAIN);
      for (const g of plan) seen.add(g.url);
    }
    expect(seen.size).toBe(8);
  });
});

describe('fileOf / landingNames', () => {
  const url = 'https://assets.test/x/y/MOES_Nutrition_Chart_2026_R4.pdf?v=1';
  it('takes the last path segment without the query', () => expect(fileOf(url)).toBe('MOES_Nutrition_Chart_2026_R4.pdf'));
  it('linked: plain, html-escaped and JSON-escaped hrefs', () => {
    expect(landingNames('<a href="https://assets.test/x/y/MOES_Nutrition_Chart_2026_R4.pdf">', url)).toBe('linked');
    expect(landingNames('{"u":"https:\\/\\/assets.test\\/MOES_Nutrition_Chart_2026_R4.pdf"}', url)).toBe('linked');
  });
  it('lists the other same-extension files when the recorded one is gone', () => {
    expect(landingNames('<a href="/a/MOES_Nutrition_Chart_2026_R5.pdf">x</a><a href="/Allergen-2025.pdf">', url)).toEqual(['Allergen-2025.pdf', 'MOES_Nutrition_Chart_2026_R5.pdf']);
  });
  it('unseen: no file of that extension at all (a script-built page)', () => expect(landingNames('<div id="root"></div>', url)).toBe('unseen'));
});

describe('watchChain verdicts', () => {
  it('SAME, bytes same: one GET with the program UA, redirects not followed, no sleep before the first', async () => {
    const r = await run(adapterOf(), snapOf(), { 'https://tiny.test/n': ok(COMMITTED) });
    expect([r.line.verdict, r.line.detail, r.line.gets]).toEqual(['SAME', 'bytes same', 1]);
    expect(r.calls).toEqual([{ url: 'https://tiny.test/n', ua: CHAIN_USER_AGENT, redirect: 'manual' }]);
    expect(r.sleeps).toEqual([]);
  });
  it('SAME, bytes moved but data same (a page rebuilt around the same menu)', async () => {
    const r = await run(adapterOf(), snapOf(), { 'https://tiny.test/n': ok(`${COMMITTED};<!-- build 9 -->`) });
    expect([r.line.verdict, r.line.detail]).toEqual(['SAME', 'bytes moved, data same']);
  });
  it('SAME with a note when only the printed date moved', async () => {
    const r = await run(adapterOf(), snapOf(), { 'https://tiny.test/n': ok('a=100;b=200;date=2026-12-01') });
    expect([r.line.verdict, r.line.detail]).toEqual(['SAME', 'bytes moved, data same; source page sourceDate 2026-11-01 -> 2026-12-01']);
  });
  it('CHANGED with counts, and the moved date rides along', async () => {
    const r = await run(adapterOf(), snapOf(), { 'https://tiny.test/n': ok('a=110;c=5;date=2026-12-01') });
    expect([r.line.verdict, r.line.detail]).toEqual(['CHANGED', 'data: +1 -1 ~1 of 2 rows; source page sourceDate 2026-11-01 -> 2026-12-01']);
  });
  it('CHANGED when the adapter cannot parse a full read', async () => {
    const r = await run(adapterOf(), snapOf(), { 'https://tiny.test/n': ok('throw') });
    expect([r.line.verdict, r.line.detail]).toEqual(['CHANGED', 'parse throws: layout moved']);
  });
  it('CHANGED (moved) on a 3xx, never followed', async () => {
    const r = await run(adapterOf(), snapOf(), { 'https://tiny.test/n': ok('', 301, 'https://tiny.test/new') });
    expect([r.line.verdict, r.line.detail, r.calls.length]).toEqual(['CHANGED', 'source page moved: HTTP 301 -> https://tiny.test/new', 1]);
  });
  it('UNREACHABLE on a 403 and on a network error', async () => {
    expect((await run(adapterOf(), snapOf(), { 'https://tiny.test/n': ok('', 403) })).line).toMatchObject({ verdict: 'UNREACHABLE', detail: 'source page: HTTP 403' });
    expect((await run(adapterOf(), snapOf(), { 'https://tiny.test/n': new Error('ECONNRESET') })).line).toMatchObject({ verdict: 'UNREACHABLE', detail: 'source page: ECONNRESET' });
  });
  it('WALLED (no GET) for a chrome route and for a menu with no adapter; NO-MENU for an adapter with no menu', async () => {
    const chrome = await run(adapterOf({ route: 'chrome' }), snapOf([source({ kind: 'chrome' })]), {});
    const noAdapter = await run(null, snapOf(), {});
    const noMenu = await run(adapterOf(), null, {});
    expect([chrome.line.verdict, noAdapter.line.verdict, noMenu.line.verdict]).toEqual(['WALLED', 'WALLED', 'NO-MENU']);
    expect(chrome.calls.length + noAdapter.calls.length + noMenu.calls.length).toBe(0);
  });
});

describe('watchChain on a pdf source', () => {
  const PDF = 'https://cdn.test/files/Guide-R4.pdf';
  const LANDING = 'https://chain.test/nutrition';
  const pdfSnap = snapOf([source({ kind: 'pdf', url: PDF, landingUrl: LANDING, contentHash: sha256(`tsv:${COMMITTED}`) })]);
  const pdfAdapter = adapterOf({ route: 'pdf', parse: (b) => ({ items: parseBody((b.page ?? '').replace(/^tsv:/, ''), 'page'), components: [] }) });
  it('hashes the pdf-text TSV, not the PDF bytes, and sleeps the program gap between GETs', async () => {
    const r = await run(pdfAdapter, pdfSnap, { [LANDING]: ok('<a href="/files/Guide-R4.pdf">'), [PDF]: ok(COMMITTED) });
    expect([r.line.verdict, r.line.detail, r.line.gets]).toEqual(['SAME', 'bytes same', 2]);
    expect(r.sleeps).toEqual([CHAIN_FETCH_GAP_MS]);
  });
  it('CHANGED when the landing names a new revision instead, even though the old url still answers', async () => {
    const r = await run(pdfAdapter, pdfSnap, { [LANDING]: ok('<a href="/files/Guide-R5.pdf">'), [PDF]: ok(COMMITTED) });
    expect([r.line.verdict, r.line.detail]).toEqual(['CHANGED', 'landing no longer names Guide-R4.pdf; it names Guide-R5.pdf']);
  });
  it('a landing that fails or names no pdf is a note, never the verdict', async () => {
    expect((await run(pdfAdapter, pdfSnap, { [LANDING]: ok('', 403), [PDF]: ok(COMMITTED) })).line).toMatchObject({ verdict: 'SAME', detail: 'landing: HTTP 403, revision check skipped' });
    expect((await run(pdfAdapter, pdfSnap, { [LANDING]: ok('<div id="app"></div>'), [PDF]: ok(COMMITTED) })).line).toMatchObject({ verdict: 'SAME', detail: 'landing names no Guide-R4.pdf' });
  });
});

describe('a chain read in part', () => {
  const ids = ['a', 'b', 'c'];
  const strict = adapterOf({
    sourceDate: undefined,
    sources: ids.map((id) => ({ id, kind: 'html-json' as const, url: `https://t.test/${id}`, landingUrl: null, file: `${id}.html` })),
    parse: (bodies) => {
      for (const id of ids) if (bodies[id] === undefined) throw new Error(`${id}: not found`);
      return { items: ids.flatMap((id) => parseBody(bodies[id], id)), components: [] };
    },
  });
  const snap = snapOf(ids.map((id) => source({ id, kind: 'html-json', url: `https://t.test/${id}`, contentHash: sha256(`${id}=1`) })), ids.map((id) => item(id, 1, id)));
  it('PARTIAL when bytes moved and the parse needs sources it did not read', async () => {
    const pages = Object.fromEntries(ids.map((id) => [`https://t.test/${id}`, ok(`${id}=1;v=2`)]));
    const r = await run(strict, snap, pages);
    expect(r.line.verdict).toBe('PARTIAL');
    expect(r.line.gets).toBe(WATCH_MAX_GETS_PER_CHAIN);
    expect(r.line.detail).toMatch(/^bytes moved; data not compared: read .+ of 3 sources \(full read: --only tiny-us --budget 3\)$/);
  });
  it('PARTIAL with a rotation note when the sources it read are byte-identical: a SAME needs every source', async () => {
    const pages = Object.fromEntries(ids.map((id) => [`https://t.test/${id}`, ok(`${id}=1`)]));
    expect((await run(strict, snap, pages)).line).toMatchObject({ verdict: 'PARTIAL' });
    expect((await run(strict, snap, pages)).line.detail).toMatch(/^read [a-c],[a-c] of 3 this week \(rotation\)$/);
  });
});

describe('watchAll', () => {
  it('one line per chain in order, one sleep between every two GETs across chains, and a summary', async () => {
    const f = fakeDeps({ 'https://tiny.test/n': ok(COMMITTED) });
    const two = { ...adapterOf(), chain: 'tiny-us' };
    const { lines, summary } = await watchAll(watchTargets({ 'tiny-us': two, 'zz-us': { ...two, chain: 'zz-us' } }, { 'tiny-us': snapOf(), 'zz-us': snapOf(), 'aa-us': snapOf() }), f.deps);
    expect(lines.map((l) => `${l.chain} ${l.verdict}`)).toEqual(['aa-us WALLED', 'tiny-us SAME', 'zz-us SAME']);
    expect(f.sleeps).toEqual([CHAIN_FETCH_GAP_MS]);
    expect(summary).toBe('# chain-watch v1 at=2026-12-06T02:00:00.000Z chains=3 SAME=2 CHANGED=0 PARTIAL=0 UNREACHABLE=0 WALLED=1 NO-MENU=0 gets=2');
  });
});
