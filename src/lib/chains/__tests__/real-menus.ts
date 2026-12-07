import * as fs from 'fs';
import { chainMenusDir } from '../reader';

/**
 * The REAL chain menus for regression suites (s483 MENUS-PRIVATE): `chainMenusDir()`. The menus leave the public repo, so
 * CI has none and every suite that needs them is SKIPPED there; the private runner sets `CHAIN_MENUS_DIR` to the private
 * copy and runs them. A directory with no `*.json` counts as absent. Synthetic menus (`menus-dir.test.ts`) always run.
 */
export const REAL_MENUS = chainMenusDir();
export const HAVE_REAL_MENUS = fs.existsSync(REAL_MENUS) && fs.readdirSync(REAL_MENUS).some(f => f.endsWith('.json'));
export const describeRealMenus: jest.Describe = HAVE_REAL_MENUS ? describe : describe.skip;
export const itRealMenus: jest.It = HAVE_REAL_MENUS ? it : it.skip;
