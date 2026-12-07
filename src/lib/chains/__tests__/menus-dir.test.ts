import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { chainLaneDecision, chainMenusDir, clearChainMenusCache, loadChainMenus } from '../reader';
import type { ChainItem, ChainSnapshot } from '../snapshot';

// s483 MENUS-PRIVATE: the menus live in CHAIN_MENUS_DIR, outside the public repo. Every menu here is SYNTHETIC: an
// invented chain with invented items and numbers, written to a temp directory. No real chain's row is in this file.
const item = (key: string, name: string, kcal: number): ChainItem => ({
  key, name, aliases: [], variant: null, servingG: 200, sourceId: 's', parts: [],
  panel: { kcal, proteinG: 20, carbsG: 40, fatG: 15, satFatG: 5, transFatG: 0, cholesterolMg: 50, sodiumMg: 900, fiberG: 2, sugarG: 6, addedSugarG: null },
});
const snap: ChainSnapshot = {
  schemaVersion: 1, chain: 'zorblax-grill-us', chainName: 'Zorblax Grill', country: 'US', route: 'pdf',
  sources: [], components: [], spotChecks: [], items: [item('zorblax-quux-stack', 'Quux Stack', 610), item('zorblax-frobble-wrap', 'Frobble Wrap', 430)],
};
const synthetic = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'menus-dir-'));
  fs.writeFileSync(path.join(dir, `${snap.chain}.json`), JSON.stringify(snap));
  return dir;
};
const fire = (line: string): string => {
  const r = chainLaneDecision(line, loadChainMenus());
  return r.wire ? `${r.wire.foodId} ${r.wire.nutrition.calories}` : r.decision.kind;
};

describe('the chain menus come from CHAIN_MENUS_DIR (s483 MENUS-PRIVATE)', () => {
  const saved = process.env.CHAIN_MENUS_DIR;
  let warn: jest.SpyInstance;
  beforeEach(() => { clearChainMenusCache(); warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
  afterEach(() => {
    warn.mockRestore();
    clearChainMenusCache();
    if (saved === undefined) delete process.env.CHAIN_MENUS_DIR; else process.env.CHAIN_MENUS_DIR = saved;
  });
  it('reads the directory the variable names, at call time', () => {
    const dir = synthetic();
    process.env.CHAIN_MENUS_DIR = dir;
    expect(chainMenusDir()).toBe(dir);
    expect(loadChainMenus().error).toBeNull();
    expect(fire('zorblax grill quux stack')).toBe('chain_zorblax-grill-us_zorblax-quux-stack 610');
    expect(warn).not.toHaveBeenCalled();
  });
  it('a variable naming a missing or an empty directory fails closed with one warn', () => {
    process.env.CHAIN_MENUS_DIR = path.join(os.tmpdir(), 'no-such-private-chain-menus');
    expect(loadChainMenus().bySlug.size).toBe(0);
    expect(fire('zorblax grill quux stack')).toBe('no-chain');
    process.env.CHAIN_MENUS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'menus-dir-empty-'));
    const empty = loadChainMenus();
    expect([empty.bySlug.size, /no chain menus/.test(String(empty.error))]).toEqual([0, true]);
    loadChainMenus();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0][0])).toContain('chain_menus.load_failed');
  });
  it('a blank variable is unset', () => {
    process.env.CHAIN_MENUS_DIR = '  ';
    expect(chainMenusDir()).toBe(path.join(process.cwd(), 'chains', 'menus'));
  });
});
