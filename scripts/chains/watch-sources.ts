/**
 * CHAIN-WATCH: re-read every chain's own source and compare it with its menu in `CHAIN_MENUS_DIR` (s483 MENUS-PRIVATE R2); the
 * rules are `lib/watch.ts`'s header. Every adapter in `adapters/index.ts` and every menu there is a chain: no list here.
 *   npx ts-node --project tsconfig.scripts.json --transpile-only scripts/chains/watch-sources.ts [--only <chain>] [--budget <n>] [--save <dir>] [--from <dir>]
 *  --budget <n>  GETs per chain, 1..8 (default WATCH_MAX_GETS_PER_CHAIN = 2; 8 is the adapters' own CHAIN_FETCH_MAX_SOURCES).
 *  --save <dir>  keep each response (body + status + Last-Modified / ETag) in a new, empty dir OUTSIDE the repo (refused inside).
 *  --from <dir>  replay a --save dir: no network at all (re-judges a run after a rule change).
 * Verdicts: SAME / CHANGED / PARTIAL / UNREACHABLE / WALLED / NO-MENU, one line per chain, then a summary line.
 * Exit 0 whatever the verdicts (a CHANGED is news for a person, not a failure); exit 2 only on a usage error. It writes
 * no menu, no snapshot and nothing in the repo, and it never commits.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChainSnapshot } from '../../src/lib/chains/snapshot';
import { ADAPTERS } from './adapters';
import { argValue } from './cli-io';
import type { WatchDeps, WatchResponse } from './lib/watch';
import { CHAIN_FETCH_MAX_SOURCES } from './lib/polite-fetch';
import { assertOutsideRepo, readMenusDir } from './lib/menus-dir';
import { WATCH_MAX_GETS_PER_CHAIN, formatLine, watchAll, watchTargets } from './lib/watch';

type Saved = { chain: string; role: string; url: string; status: number | null; location: string | null; lastModified: string | null; etag: string | null; file: string | null };

function readMenus(dir: string): Record<string, ChainSnapshot> {
  const out: Record<string, ChainSnapshot> = {};
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    out[f.slice(0, -'.json'.length)] = JSON.parse(readFileSync(join(dir, f), 'utf8')) as ChainSnapshot;
  }
  return out;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const only = argValue(args, '--only');
  const save = argValue(args, '--save');
  const from = argValue(args, '--from');
  const budget = Number(argValue(args, '--budget') ?? WATCH_MAX_GETS_PER_CHAIN);
  if (!Number.isInteger(budget) || budget < 1 || budget > CHAIN_FETCH_MAX_SOURCES) { console.error('--budget takes 1..8'); process.exit(2); }
  if (save && from) { console.error('--save and --from exclude each other'); process.exit(2); }
  if (save) {
    try { assertOutsideRepo(save, '--save'); } catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(2); }
    if (existsSync(save) && readdirSync(save).length > 0) { console.error(`${save} is not empty`); process.exit(2); }
    mkdirSync(save, { recursive: true });
  }
  const menus = readMenus(readMenusDir());
  let targets = watchTargets(ADAPTERS, menus);
  if (only) targets = targets.filter((t) => t.chain === only);
  if (targets.length === 0) { console.error(`no chain "${only ?? ''}"`); process.exit(2); }

  const saved: Saved[] = [];
  const replayed = from ? (JSON.parse(readFileSync(join(from, 'run.json'), 'utf8')) as { at: string; gets: Saved[] }) : null;
  const replay = replayed?.gets ?? [];
  const at = replayed ? new Date(replayed.at) : new Date();
  const deps: WatchDeps = {
    get: async (url, init): Promise<WatchResponse> => {
      if (from) {
        const r = replay.find((s) => s.url === url);
        if (!r || r.status === null) throw new Error(`not in the replayed run: ${url}`);
        return { status: r.status, location: r.location, lastModified: r.lastModified, etag: r.etag, body: r.file ? readFileSync(join(from, r.file)) : Buffer.alloc(0) };
      }
      const res = await fetch(url, init);
      return {
        status: res.status,
        location: res.headers.get('location'),
        lastModified: res.headers.get('last-modified'),
        etag: res.headers.get('etag'),
        body: Buffer.from(await res.arrayBuffer()),
      };
    },
    sleep: (ms) => (from ? Promise.resolve() : new Promise((r) => setTimeout(r, ms))),
    now: () => at,
    pdfToTsv: async (pdf) => (await import('./pdf-text')).pdfToTsv(pdf),
    record: (chain, role, url, res) => {
      if (!save) return;
      const file = res ? `${chain}__${role}.body` : null;
      if (res && file) writeFileSync(join(save, file), res.body);
      saved.push({ chain, role, url, status: res?.status ?? null, location: res?.location ?? null, lastModified: res?.lastModified ?? null, etag: res?.etag ?? null, file });
    },
  };
  const { lines, summary } = await watchAll(targets, deps, budget);
  for (const l of lines) console.log(formatLine(l));
  console.log(summary);
  if (save) writeFileSync(join(save, 'run.json'), `${JSON.stringify({ at: at.toISOString(), gets: saved }, null, 2)}\n`);
}

main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(2); });
