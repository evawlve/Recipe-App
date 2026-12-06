/**
 * Every chain's adapter, by chain slug. A chain whose JSON a Chrome pass writes itself (McDonald's) has no entry: that
 * JSON is normalised with `format-snapshot.ts`. A Chrome pass that saves the page's table (Panda Express) or its menu state
 * (Chipotle) has an adapter.
 */
import type { ChainAdapter } from '../lib/adapter';
import applebees from './applebees-us';
import arbys from './arbys-us';
import cava from './cava-us';
import cheesecakeFactory from './cheesecake-factory-us';
import chickFilA from './chick-fil-a-us';
import chilis from './chilis-us';
import chipotle from './chipotle-us';
import culvers from './culvers-us';
import delTaco from './del-taco-us';
import dominos from './dominos-us';
import elPolloLoco from './el-pollo-loco-us';
import firstWatch from './first-watch-us';
import fiveGuys from './five-guys-us';
import ihop from './ihop-us';
import jackInTheBox from './jack-in-the-box-us';
import kfc from './kfc-us';
import littleCaesars from './little-caesars-us';
import moes from './moes-us';
import pandaExpress from './panda-express-us';
import panera from './panera-us';
import papaJohns from './papa-johns-us';
import pizzaHut from './pizza-hut-us';
import popeyes from './popeyes-us';
import portillos from './portillos-us';
import qdoba from './qdoba-us';
import raisingCanes from './raising-canes-us';
import slimChickens from './slim-chickens-us';
import subway from './subway-us';
import tacoBell from './taco-bell-us';
import tacoJohns from './taco-johns-us';

export const ADAPTERS: Record<string, ChainAdapter> = {
  [applebees.chain]: applebees,
  [arbys.chain]: arbys,
  [cava.chain]: cava,
  [cheesecakeFactory.chain]: cheesecakeFactory,
  [chickFilA.chain]: chickFilA,
  [chilis.chain]: chilis,
  [chipotle.chain]: chipotle,
  [culvers.chain]: culvers,
  [delTaco.chain]: delTaco,
  [dominos.chain]: dominos,
  [elPolloLoco.chain]: elPolloLoco,
  [firstWatch.chain]: firstWatch,
  [fiveGuys.chain]: fiveGuys,
  [ihop.chain]: ihop,
  [jackInTheBox.chain]: jackInTheBox,
  [kfc.chain]: kfc,
  [littleCaesars.chain]: littleCaesars,
  [moes.chain]: moes,
  [pandaExpress.chain]: pandaExpress,
  [panera.chain]: panera,
  [papaJohns.chain]: papaJohns,
  [pizzaHut.chain]: pizzaHut,
  [popeyes.chain]: popeyes,
  [portillos.chain]: portillos,
  [qdoba.chain]: qdoba,
  [raisingCanes.chain]: raisingCanes,
  [slimChickens.chain]: slimChickens,
  [subway.chain]: subway,
  [tacoBell.chain]: tacoBell,
  [tacoJohns.chain]: tacoJohns,
};
