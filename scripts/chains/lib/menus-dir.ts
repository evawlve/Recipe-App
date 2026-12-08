/**
 * Where the chain scripts read and write the chain menus (s483 MENUS-PRIVATE R2, Diego 2026-12-07 "option b": the menus leave
 * the public repo and are kept privately).
 *  - READ: `readMenusDir()` resolves exactly as the reader's `chainMenusDir()` (src/lib/chains/reader.ts) does: a trimmed
 *    `CHAIN_MENUS_DIR`, else `<cwd>/chains/menus` until the DELETE row removes that fallback. `menus-dir.test.ts` pins the
 *    two equal, so they cannot drift.
 *  - WRITE: `menusDirForWrite()` has NO fallback. `CHAIN_MENUS_DIR` must be set, absolute and an existing directory, outside
 *    every work tree of THIS repository (the shared checkout and each worktree share one git directory) and outside the
 *    current directory's work tree (`assertOutsideRepo()`). So a builder run can never write a chain's menu into the repo
 *    again. A chain page body (`fetch-sources.ts --out`, `watch-sources.ts --save`) and a reformatted menu
 *    (`format-snapshot.ts`) are refused there the same way. A private repository of its own is fine.
 * File-system reads only; no network.
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

/** The repo this file belongs to (scripts/chains/lib -> the repo root). */
const OWN_REPO = resolve(__dirname, '..', '..', '..');

/** As `chainMenusDir()` in src/lib/chains/reader.ts: a trimmed CHAIN_MENUS_DIR, else `<cwd>/chains/menus`. */
export function readMenusDir(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  const dir = (env.CHAIN_MENUS_DIR ?? '').trim();
  return dir !== '' ? dir : join(cwd, 'chains', 'menus');
}

/**
 * `p` resolved through symlinks as far as it exists (a file not yet written resolves through its directory). `.native`, so a
 * case-insensitive disk (macOS) gives the path's own letter case: `/Users/diego/dev/recipe-app` is the shared checkout too.
 */
function real(p: string): string {
  const abs = resolve(p);
  if (existsSync(abs)) return realpathSync.native(abs);
  const up = dirname(abs);
  return up === abs ? abs : join(real(up), relative(up, abs));
}

/** The nearest ancestor of `p` (or `p`) holding a `.git` entry (a repo's directory or a worktree's file), else null. */
export function workTreeOf(p: string): string | null {
  let d = real(p);
  for (;;) {
    if (existsSync(join(d, '.git'))) return d;
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
}

/** The git directory a work tree shares with its repository: `<root>/.git`, or a worktree's `commondir`. */
export function commonGitDir(root: string): string | null {
  const g = join(root, '.git');
  if (!existsSync(g)) return null;
  if (statSync(g).isDirectory()) return real(g);
  const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(g, 'utf8'));
  if (!m) return null;
  const gitdir = resolve(root, m[1].trim());
  const cd = join(gitdir, 'commondir');
  return real(existsSync(cd) ? resolve(gitdir, readFileSync(cd, 'utf8').trim()) : gitdir);
}

const within = (p: string, root: string): boolean => {
  const r = relative(root, p);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

/**
 * Throws when `p` sits in a work tree of THIS repository (any checkout or worktree of it), in the tree this file runs from
 * (with or without a `.git`: a Syncthing copy of the repo has none of its own), or in the current directory's work tree:
 * chain menus and chain pages are never written there.
 */
export function assertOutsideRepo(p: string, what: string, cwd: string = process.cwd()): void {
  const target = real(p);
  const own = workTreeOf(OWN_REPO);
  const ownGit = own ? commonGitDir(own) : null;
  const tree = workTreeOf(target);
  const cwdTree = workTreeOf(cwd);
  const ours = tree != null && ownGit != null && commonGitDir(tree) === ownGit;
  const self = within(target, real(OWN_REPO));
  if (ours || self || (cwdTree != null && within(target, cwdTree))) {
    throw new Error(`${what} ${p} is inside the git work tree ${ours ? tree : self ? real(OWN_REPO) : cwdTree}: chain menus and chain pages are kept outside the public repo`);
  }
}

/** The directory a chain script WRITES menus to: CHAIN_MENUS_DIR, absolute, existing, outside the repo. No fallback. */
export function menusDirForWrite(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  const dir = (env.CHAIN_MENUS_DIR ?? '').trim();
  if (dir === '') throw new Error('CHAIN_MENUS_DIR is unset: name the private chain-menus directory (never the repo)');
  if (!isAbsolute(dir)) throw new Error(`CHAIN_MENUS_DIR must be an absolute path, not ${dir}`);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`CHAIN_MENUS_DIR ${dir} is not a directory`);
  assertOutsideRepo(dir, 'CHAIN_MENUS_DIR', cwd);
  return dir;
}

/** The menu file of `chain` to read (`--check`, the watcher) and to write (the builder). */
export const menuFileForRead = (chain: string, env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string =>
  join(readMenusDir(env, cwd), `${chain}.json`);
export const menuFileForWrite = (chain: string, env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string =>
  join(menusDirForWrite(env, cwd), `${chain}.json`);
