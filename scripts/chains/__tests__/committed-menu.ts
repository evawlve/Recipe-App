import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChainSnapshot } from '../../../src/lib/chains/snapshot';
import { HAVE_REAL_MENUS, REAL_MENUS } from '../../../src/lib/chains/__tests__/real-menus';

export { HAVE_REAL_MENUS, REAL_MENUS, describeRealMenus, itRealMenus } from '../../../src/lib/chains/__tests__/real-menus';

/**
 * One REAL chain menu for an adapter suite (s483 MENUS-PRIVATE R2): `<CHAIN_MENUS_DIR>/<chain>.json`, gated as the reader's
 * suites are (`real-menus.ts`): CI has no menus and skips every block that reads one. With no menus it is an EMPTY snapshot,
 * so a skipped block's describe-time reads (`snap.components.flatMap(...)`) still load; its tests never run.
 */
export const committedMenu = (chain: string): ChainSnapshot => (HAVE_REAL_MENUS
  ? JSON.parse(readFileSync(join(REAL_MENUS, `${chain}.json`), 'utf8')) as ChainSnapshot
  : { schemaVersion: 1, chain, chainName: chain, country: 'US', route: 'pdf', sources: [], components: [], items: [], spotChecks: [] });
