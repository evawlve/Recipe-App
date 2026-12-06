/**
 * CHAIN-WATCH (s481): does a chain's own source still say what its committed snapshot says? One line per chain, read-only.
 *
 * Nothing else re-reads a chain's source after its row merges, and two facts make a plain re-fetch of `url` blind
 * (s481 refute-chains7 MAJOR-1): a PDF chain's `contentHash` is the sha256 of the pdf-text TSV, not of the PDF, and a
 * new revision of a guide usually lands at a NEW url that only the chain's landing page names (Moe's "..._R4.pdf",
 * Five Guys "...-September-2026.pdf", Del Taco "nutritional-11-2026.pdf"). So for every chain this module:
 *  W1 Plans at most WATCH_MAX_GETS_PER_CHAIN GETs: the landing page of a 'pdf' source first (when it is not itself a
 *     source: only a PDF moves to a new url per revision; a Nutritionix 'menu-latest' url never does), then the sources;
 *     a chain with more sources than the budget reads as many as fit, rotated by the week number, and reads PARTIAL
 *     unless something it read is CHANGED or UNREACHABLE: a SAME needs every source read (Taco Bell, 8 pages, s481 refute).
 *  W2 Fetches the way `polite-fetch.ts` does (its User-Agent, timeout and gap, redirects NOT followed), through injected
 *     deps, so the rules are unit-tested offline. A route-'chrome' chain, or a menu with no adapter, gets no request
 *     and reads WALLED: a wall is listed for a person, never worked around.
 *  W3 Turns each body into what the adapter hashed (a 'pdf' source through the injected pdf-text converter) and
 *     compares its sha256 with the committed `contentHash`. Equal: SAME.
 *  W4 Bytes moved: re-runs the adapter's own `parse()` (and its sourceDate / generatedAt hooks) on the new bodies and
 *     compares the items and components of the sources it read, key by key, with the committed ones. Same data reads
 *     SAME ("bytes moved, data same"; a moved sourceDate / generatedAt is then a note: a re-collect would refresh dates
 *     only); different data is CHANGED with counts, and the moved dates join it. A parse that throws on a full read
 *     is CHANGED (the adapter would refuse it too).
 *  W5 The landing page names the source's file (its url's last path segment): linked. It no longer names it but names
 *     other files of the same extension: CHANGED, listing them (a new revision, or an allergen chart: a person reads
 *     it). It names no such file: a note, never a verdict (a landing page that builds its links in a script names
 *     nothing to a plain GET: Popeyes, measured 2026-12-05). A landing that names the old file AND a new one is not
 *     seen: the old url still answers, so W3 reads SAME until the chain takes it down.
 * A 3xx on a source is CHANGED (moved, with its Location); any other non-200 or a network error on a source is
 * UNREACHABLE; a landing that fails is a note (only its revision check is lost).
 * It never writes a menu: the caller only prints lines.
 */
import type { ChainItem, ChainComponent, ChainSnapshot, ChainSource } from '../../../src/lib/chains/snapshot';
import { canonicalJson } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from './adapter';
import { sha256 } from './adapter';
import { CHAIN_FETCH_GAP_MS, CHAIN_FETCH_TIMEOUT_MS, CHAIN_USER_AGENT } from './polite-fetch';

export const WATCH_MAX_GETS_PER_CHAIN = 2;
const WEEK_MS = 7 * 24 * 3600 * 1000;

export type Verdict = 'SAME' | 'CHANGED' | 'PARTIAL' | 'UNREACHABLE' | 'WALLED' | 'NO-MENU';

export type WatchResponse = { status: number; location: string | null; lastModified: string | null; etag: string | null; body: Buffer };

export type WatchDeps = {
  get: (url: string, init: { headers: Record<string, string>; redirect: 'manual'; signal: AbortSignal }) => Promise<WatchResponse>;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
  /** A 'pdf' source's bytes -> the pdf-text TSV the adapter hashed (scripts/chains/pdf-text.ts `pdfToTsv`). */
  pdfToTsv: (pdf: Buffer) => Promise<string>;
  /** Called once per GET, for --save; never touches the repo. */
  record?: (chain: string, role: string, url: string, res: WatchResponse | null) => void;
};

export type ChainTarget = { chain: string; adapter: ChainAdapter | null; snapshot: ChainSnapshot | null };
export type WatchLine = { chain: string; verdict: Verdict; detail: string; gets: number };

/** Every chain the repo knows: each adapter in ADAPTERS and each committed menu, by slug, sorted. No hand list. */
export function watchTargets(adapters: Record<string, ChainAdapter>, menus: Record<string, ChainSnapshot>): ChainTarget[] {
  const slugs = [...new Set([...Object.keys(adapters), ...Object.keys(menus)])].sort();
  return slugs.map((chain) => ({ chain, adapter: adapters[chain] ?? null, snapshot: menus[chain] ?? null }));
}

export type Get = { role: 'landing' | 'source'; url: string; source: ChainSource | null };

/** W1: a 'pdf' source's landing (if it is not a source url) first, then the sources, cut to the budget with a weekly rotation. */
export function planGets(snap: ChainSnapshot, now: Date, budget = WATCH_MAX_GETS_PER_CHAIN): Get[] {
  const urls = new Set(snap.sources.map((s) => s.url));
  const landings = [...new Set(snap.sources.filter((s) => s.kind === 'pdf').map((s) => s.landingUrl)
    .filter((u): u is string => !!u && !urls.has(u)))];
  const plan: Get[] = landings.slice(0, budget).map((url) => ({ role: 'landing' as const, url, source: null }));
  const room = budget - plan.length;
  const srcs = [...snap.sources].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (room >= srcs.length) return [...plan, ...srcs.map((s) => ({ role: 'source' as const, url: s.url, source: s }))];
  const start = (Math.floor(now.getTime() / WEEK_MS) * Math.max(room, 1)) % srcs.length;
  const picked = Array.from({ length: Math.max(room, 0) }, (_, i) => srcs[(start + i) % srcs.length]);
  return [...plan, ...picked.map((s) => ({ role: 'source' as const, url: s.url, source: s }))];
}

/** The last path segment of a url, without its query: the file name a landing page links. */
export function fileOf(url: string): string {
  const path = new URL(url).pathname;
  return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1));
}

function extOf(file: string): string | null {
  const m = file.match(/(\.[a-z0-9]+(?:\.gz)?)$/i);
  return m ? m[1].toLowerCase() : null;
}

/** W5: 'linked', 'unseen', or the other same-extension file names the landing carries instead (sorted, at most 3). */
export function landingNames(html: string, sourceUrl: string): 'linked' | 'unseen' | string[] {
  const file = fileOf(sourceUrl);
  const text = html.replace(/&amp;/g, '&').replace(/\\\//g, '/');
  if (text.includes(file) || text.includes(encodeURI(file))) return 'linked';
  const ext = extOf(file);
  if (!ext || ext === '.html') return 'unseen';
  const re = new RegExp(`[A-Za-z0-9_%.\\-]+${ext.replace(/\./g, '\\.')}(?![A-Za-z0-9])`, 'gi');
  const others = [...new Set((text.match(re) ?? []).map((f) => decodeURIComponent(f)))].filter((f) => f !== file).sort();
  return others.length > 0 ? others.slice(0, 3) : 'unseen';
}

function stripUndefined<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** W4: keyed diff of the items and components of the sources read. Returns null when nothing differs. */
export function dataDiff(committed: ChainSnapshot, parsed: { items: ChainItem[]; components: ChainComponent[] }, read: Set<string>): string | null {
  const side = (items: ChainItem[], comps: ChainComponent[]) => {
    const m = new Map<string, string>();
    for (const it of items) if (read.has(it.sourceId)) m.set(`item:${it.key}`, canonicalJson(stripUndefined(it)));
    for (const c of comps) {
      const portions = c.portions.filter((p) => read.has(p.sourceId));
      if (portions.length > 0) m.set(`component:${c.key}`, canonicalJson(stripUndefined({ ...c, portions })));
    }
    return m;
  };
  const before = side(committed.items, committed.components);
  const after = side(parsed.items, parsed.components);
  const n = { added: 0, removed: 0, changed: 0 };
  for (const [k, v] of before) { const a = after.get(k); if (a === undefined) n.removed += 1; else if (a !== v) n.changed += 1; }
  for (const k of after.keys()) if (!before.has(k)) n.added += 1;
  if (n.added + n.removed + n.changed === 0) return null;
  return `data: +${n.added} -${n.removed} ~${n.changed} of ${before.size} rows`;
}

function oneLine(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').slice(0, 120);
}

/** One chain, start to verdict. Never throws: an unexpected error is UNREACHABLE with its message. */
export async function watchChain(t: ChainTarget, deps: WatchDeps, first: { value: boolean }, budget = WATCH_MAX_GETS_PER_CHAIN): Promise<WatchLine> {
  if (!t.snapshot) return { chain: t.chain, verdict: 'NO-MENU', detail: 'adapter without a committed menu: nothing to compare', gets: 0 };
  if (!t.adapter) return { chain: t.chain, verdict: 'WALLED', detail: 'no adapter (a Chrome pass writes this menu): not fetched', gets: 0 };
  if (t.snapshot.route === 'chrome') return { chain: t.chain, verdict: 'WALLED', detail: 'route chrome: not fetched', gets: 0 };
  const changed: string[] = [];
  const dates: string[] = [];
  const failed: string[] = [];
  const notes: string[] = [];
  const bodies: Record<string, string> = {};
  let gets = 0;
  let bytesMoved = false;
  let partial = false;
  try {
    const landingHtml = new Map<string, string>();
    const plan = planGets(t.snapshot, deps.now(), budget);
    const planned = plan.filter((g) => g.source).map((g) => (g.source as ChainSource).id).sort();
    for (const g of plan) {
      const who = g.source ? `source ${g.source.id}` : 'landing';
      if (!first.value) await deps.sleep(CHAIN_FETCH_GAP_MS);
      first.value = false;
      gets += 1;
      let res: WatchResponse;
      try {
        res = await deps.get(g.url, { headers: { 'User-Agent': CHAIN_USER_AGENT }, redirect: 'manual', signal: AbortSignal.timeout(CHAIN_FETCH_TIMEOUT_MS) });
      } catch (e) {
        deps.record?.(t.chain, g.source ? g.source.id : 'landing', g.url, null);
        (g.source ? failed : notes).push(`${who}: ${oneLine(e)}`);
        continue;
      }
      deps.record?.(t.chain, g.source ? g.source.id : 'landing', g.url, res);
      if (!g.source) {
        if (res.status === 200) landingHtml.set(g.url, res.body.toString('utf8'));
        else notes.push(`landing: HTTP ${res.status}, revision check skipped`);
        continue;
      }
      if (res.status >= 300 && res.status < 400) { changed.push(`${who} moved: HTTP ${res.status} -> ${res.location ?? '?'}`); continue; }
      if (res.status !== 200) { failed.push(`${who}: HTTP ${res.status}`); continue; }
      const s = g.source;
      const text = s.kind === 'pdf' ? await deps.pdfToTsv(res.body) : res.body.toString('utf8');
      bodies[s.id] = text;
      if (s.url === s.landingUrl) landingHtml.set(s.url, text);
      if (s.contentHash !== null && sha256(text) === s.contentHash) continue;
      bytesMoved = true;
      for (const [hook, was] of [['sourceDate', s.sourceDate], ['generatedAt', s.generatedAt]] as const) {
        const fn = t.adapter[hook];
        if (!fn) continue;
        let now: string | null;
        try { now = fn(s.id, text); } catch (e) { changed.push(`${who} ${hook}: ${oneLine(e)}`); continue; }
        if (now !== was) dates.push(`${who} ${hook} ${was ?? 'null'} -> ${now ?? 'null'}`);
      }
    }
    for (const s of t.snapshot.sources) {
      const html = s.landingUrl && s.landingUrl !== s.url ? landingHtml.get(s.landingUrl) : undefined;
      if (html === undefined) continue;
      const named = landingNames(html, s.url);
      if (Array.isArray(named)) changed.push(`landing no longer names ${fileOf(s.url)}; it names ${named.join(', ')}`);
      else if (named === 'unseen') notes.push(`landing names no ${fileOf(s.url)}`);
    }
    const read = new Set(Object.keys(bodies));
    if (bytesMoved) {
      let diff: string | null = null;
      let parsed = false;
      try { diff = dataDiff(t.snapshot, t.adapter.parse(bodies), read); parsed = true; } catch (e) {
        if (read.size === t.snapshot.sources.length) changed.push(`parse throws: ${oneLine(e)}`);
        else partial = true;
      }
      if (diff) changed.push(diff, ...dates);
      else if (parsed) notes.push('bytes moved, data same', ...dates);
      else if (partial) notes.push(`bytes moved; data not compared: read ${[...read].sort().join(',')} of ${t.snapshot.sources.length} sources (full read: --only ${t.chain} --budget ${t.snapshot.sources.length})`, ...dates);
    }
    if (planned.length < t.snapshot.sources.length) {
      partial = true;
      if (!bytesMoved) notes.push(`read ${planned.join(',')} of ${t.snapshot.sources.length} this week (rotation)`);
    }
  } catch (e) {
    failed.push(`watch error: ${oneLine(e)}`);
  }
  const verdict: Verdict = changed.length > 0 ? 'CHANGED' : failed.length > 0 ? 'UNREACHABLE' : partial ? 'PARTIAL' : 'SAME';
  const detail = [...new Set([...changed, ...failed, ...notes])].join('; ') || 'bytes same';
  return { chain: t.chain, verdict, detail, gets };
}

/** Every chain in order, one line each, and a summary line. Sequential: one request at a time across the whole run. */
export async function watchAll(targets: ChainTarget[], deps: WatchDeps, budget = WATCH_MAX_GETS_PER_CHAIN): Promise<{ lines: WatchLine[]; summary: string }> {
  const first = { value: true };
  const lines: WatchLine[] = [];
  for (const t of targets) lines.push(await watchChain(t, deps, first, budget));
  const verdicts: Verdict[] = ['SAME', 'CHANGED', 'PARTIAL', 'UNREACHABLE', 'WALLED', 'NO-MENU'];
  const counts = verdicts.map((v) => `${v}=${lines.filter((l) => l.verdict === v).length}`).join(' ');
  const summary = `# chain-watch v1 at=${deps.now().toISOString()} chains=${lines.length} ${counts} gets=${lines.reduce((a, l) => a + l.gets, 0)}`;
  return { lines, summary };
}

export function formatLine(l: WatchLine): string {
  return `${l.chain}\t${l.verdict}\t${l.detail}`;
}
