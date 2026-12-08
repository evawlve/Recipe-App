import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { chainMenusDir } from '../../../src/lib/chains/reader';
import { assertOutsideRepo, commonGitDir, menuFileForRead, menuFileForWrite, menusDirForWrite, readMenusDir, workTreeOf } from '../lib/menus-dir';

// s483 MENUS-PRIVATE R2: the chain scripts read the menus where the reader does and never write chain content into the repo.
const REPO = resolve(__dirname, '..', '..', '..');
const env = (dir?: string): NodeJS.ProcessEnv => (dir === undefined ? {} : { CHAIN_MENUS_DIR: dir });

describe('menus-dir: reads resolve as the reader does', () => {
  const saved = process.env.CHAIN_MENUS_DIR;
  afterEach(() => { if (saved === undefined) delete process.env.CHAIN_MENUS_DIR; else process.env.CHAIN_MENUS_DIR = saved; });
  it('equals chainMenusDir() for unset, blank, padded and set values', () => {
    for (const v of [undefined, '', '   ', '/somewhere/private/menus', '  /padded/menus  ']) {
      if (v === undefined) delete process.env.CHAIN_MENUS_DIR; else process.env.CHAIN_MENUS_DIR = v;
      expect([v, readMenusDir()]).toEqual([v, chainMenusDir()]);
    }
  });
  it('names one file per chain under that directory', () => {
    expect(menuFileForRead('zorblax-zz', env('/p/menus'), '/r')).toBe('/p/menus/zorblax-zz.json');
    expect(menuFileForRead('zorblax-zz', env(), '/r')).toBe('/r/chains/menus/zorblax-zz.json');
  });
});

describe('menus-dir: a write never lands in the repo', () => {
  let outside: string;
  beforeAll(() => { outside = mkdtempSync(join(tmpdir(), 'menus-dir-')); });
  afterAll(() => rmSync(outside, { recursive: true, force: true }));

  it('this file runs inside a git work tree (the guard has a repo to refuse)', () => {
    expect(workTreeOf(__dirname)).toBe(workTreeOf(REPO));
    expect(workTreeOf(REPO)).not.toBeNull();
  });
  it('refuses an unset, blank or relative CHAIN_MENUS_DIR: no fallback for writes', () => {
    expect(() => menusDirForWrite(env(), REPO)).toThrow(/unset/);
    expect(() => menusDirForWrite(env('  '), REPO)).toThrow(/unset/);
    expect(() => menusDirForWrite(env('chains/menus'), outside)).toThrow(/absolute/);
  });
  it('refuses a directory that does not exist or is a file', () => {
    expect(() => menusDirForWrite(env(join(outside, 'nope')), outside)).toThrow(/not a directory/);
    writeFileSync(join(outside, 'f'), '');
    expect(() => menusDirForWrite(env(join(outside, 'f')), outside)).toThrow(/not a directory/);
  });
  it('refuses the repo itself and any directory under it, from any cwd', () => {
    // Existing directories only: `chains/menus` is gone once the DELETE row lands (the next test refuses it as a path).
    for (const d of [REPO, join(REPO, 'scripts', 'chains'), join(REPO, 'scripts', 'chains', '..', '..', 'src')]) {
      for (const cwd of [REPO, outside]) expect(() => menusDirForWrite(env(d), cwd)).toThrow(/inside the git work tree/);
    }
  });
  it('accepts an absolute directory outside every work tree, and names the chain file in it', () => {
    expect(menusDirForWrite(env(outside), outside)).toBe(outside);
    expect(menuFileForWrite('zorblax-zz', env(outside), outside)).toBe(join(outside, 'zorblax-zz.json'));
  });
  it('refuses a raw or saved directory inside the repo, even one not yet created', () => {
    expect(() => assertOutsideRepo(join(REPO, 'tmp-raw-never-created'), '--out', outside)).toThrow(/--out .* inside the git work tree/);
    expect(() => assertOutsideRepo(join(REPO, 'chains', 'menus', 'x.json'), 'the menu file', outside)).toThrow(/inside the git work tree/);
    expect(() => assertOutsideRepo(join(REPO, 'chains', 'menus'), 'CHAIN_MENUS_DIR', outside)).toThrow(/inside the git work tree/);
    expect(() => assertOutsideRepo(join(outside, 'raw'), '--out', outside)).not.toThrow();
  });
  it('refuses the main checkout from a worktree of it (a no-op when this IS the main checkout, as in CI)', () => {
    const main = dirname(commonGitDir(workTreeOf(REPO)!)!);
    if (main === workTreeOf(REPO)) return;
    for (const cwd of [REPO, outside]) expect(() => assertOutsideRepo(join(main, 'chains', 'menus'), 'CHAIN_MENUS_DIR', cwd)).toThrow(/inside the git work tree/);
  });
  it('refuses the main checkout spelled in another letter case (a case-insensitive disk only; a no-op on Linux CI)', () => {
    const main = dirname(commonGitDir(workTreeOf(REPO)!)!);
    const lower = main.toLowerCase();
    if (lower === main || !existsSync(lower)) return;
    for (const cwd of [REPO, outside]) expect(() => assertOutsideRepo(join(lower, 'chains', 'menus'), 'CHAIN_MENUS_DIR', cwd)).toThrow(/inside the git work tree/);
  });
  it('refuses a directory inside the CURRENT directory\'s work tree, and allows another repository\'s', () => {
    const other = join(outside, 'other-repo');
    mkdirSync(join(other, '.git'), { recursive: true });
    mkdirSync(join(other, 'menus'));
    expect(() => assertOutsideRepo(join(other, 'menus'), 'CHAIN_MENUS_DIR', outside)).not.toThrow();
    expect(() => assertOutsideRepo(join(other, 'menus'), 'CHAIN_MENUS_DIR', other)).toThrow(/inside the git work tree/);
  });
});

describe('menus-dir: every chain CLI goes through it', () => {
  // A claim about the CLI SOURCES (they have no unit of their own): each one that writes a file guards the target with
  // menus-dir, and none names the repo's old menus path.
  const dir = resolve(__dirname, '..');
  // Code only: a header that names `menuFileForWrite()` is no call (block and line comments are stripped first).
  const code = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const clis = readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => [f, code(readFileSync(join(dir, f), 'utf8'))] as const);
  it('each CLI that writes imports a menus-dir guard; none joins chains/menus itself', () => {
    const writers = clis.filter(([, src]) => /writeFileSync\(/.test(src)).map(([f]) => f);
    expect(writers).toEqual(['build-snapshot.ts', 'fetch-sources.ts', 'format-snapshot.ts', 'watch-sources.ts']);
    expect(writers.filter((f) => !/from '\.\/lib\/menus-dir'/.test(clis.find(([g]) => g === f)![1]) || !/(menuFileForWrite|assertOutsideRepo)\(/.test(clis.find(([g]) => g === f)![1]))).toEqual([]);
    expect(clis.filter(([, src]) => /'chains',\s*'menus'|chains\/menus'/.test(src)).map(([f]) => f)).toEqual([]);
  });
});
