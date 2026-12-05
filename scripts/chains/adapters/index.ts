/**
 * Every chain's adapter, by chain slug. A chain whose JSON a Chrome pass writes itself (McDonald's) has no entry: that
 * JSON is normalised with `format-snapshot.ts`. A Chrome pass that saves the page's table (Panda Express) or its menu state
 * (Chipotle) has an adapter.
 */
import type { ChainAdapter } from '../lib/adapter';
import applebees from './applebees-us';
import arbys from './arbys-us';
import chickFilA from './chick-fil-a-us';
import chilis from './chilis-us';
import chipotle from './chipotle-us';
import elPolloLoco from './el-pollo-loco-us';
import firstWatch from './first-watch-us';
import ihop from './ihop-us';
import pandaExpress from './panda-express-us';
import popeyes from './popeyes-us';
import slimChickens from './slim-chickens-us';
import tacoBell from './taco-bell-us';
import tacoJohns from './taco-johns-us';

export const ADAPTERS: Record<string, ChainAdapter> = {
  [applebees.chain]: applebees,
  [arbys.chain]: arbys,
  [chickFilA.chain]: chickFilA,
  [chilis.chain]: chilis,
  [chipotle.chain]: chipotle,
  [elPolloLoco.chain]: elPolloLoco,
  [firstWatch.chain]: firstWatch,
  [ihop.chain]: ihop,
  [pandaExpress.chain]: pandaExpress,
  [popeyes.chain]: popeyes,
  [slimChickens.chain]: slimChickens,
  [tacoBell.chain]: tacoBell,
  [tacoJohns.chain]: tacoJohns,
};
