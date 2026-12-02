/**
 * Chipotle (US), a BUILDER: the ingredients of a burrito, bowl, salad, tacos or quesadilla as COMPONENTS with one portion per
 * slot the calculator offers, plus the sides and drinks as ITEMS. The only source is Chipotle's own nutrition calculator,
 * https://www.chipotle.com/nutrition-calculator, whose numbers come from services.chipotle.com (an Azure API Management key
 * plus a Kasada bot sensor), so no script can read it. On Diego's word it was read ONCE in Claude in Chrome (mobile repo s477,
 * 2026-12-01): the page's own in-memory menu state projected to a TSV whose sha256 the page computed. That TSV is this
 * adapter's only source; never run fetch-sources.ts for this chain (it would save the calculator's empty page shell under the
 * TSV's name, and the header check throws). The calculator's "Full Nutrition Facts" PDF is dated October 2024, older than
 * the freshness gate allows, so it is not a source; it is the SECOND source the spot checks compare against (R11).
 *
 * Rules this adapter applies (mobile repo s478 row CHAIN-CHIPOTLE, 2026-12-01):
 *  R1 The first line must be exactly HEADER (21 columns); every other line has 21 fields and a unique itemId, else throw.
 *  R2 The ten nutrition cells (kcal, kcal from fat, fat, sat fat, trans fat, sodium, carbs, fiber, sugar, protein) and the
 *     four % Daily Value cells are plain numbers >= 0, else throw (so a "< 1" never silently becomes a number: today there
 *     are none). The cholesterol column must be empty (the calculator serves none): cholesterolMg is null. Calories from
 *     fat and the % Daily Values are read and checked but the schema has no field for them; addedSugarG is null.
 *  R3 ABSENT, not zero. A row whose cells, zeros read as 0, fail the schema's own Atwater test (kcal >= ATWATER_MIN_KCAL
 *     and |kcal - (4P + 4C + 9F)| > max(ATWATER_ABS_TOLERANCE, ATWATER_REL_TOLERANCE x kcal)) is not a label: the
 *     calculator filled its calories and left the rest unfilled (the Extra / Half / Family rows, the large salsas, the
 *     Chili Lime combos: e.g. Extra Chicken, 360 kcal and 0 g protein). Its kcal stands and EVERY other field is null.
 *  R4 A sat fat or trans fat above the row's total fat is not a label value: that field is null (Spindrift Grapefruit).
 *  R5 PLACEHOLDERS. A row whose ten nutrition cells are all 0 is the calculator's "No rice" / "No drink" / Veggie /
 *     Cheese Only slot, or a drink it has no numbers for: dropped. Only ZERO_DECLARED types (bottled waters) keep a 0.
 *  R6 Each kept row is either a COMPONENT portion or an ITEM, by its itemType (TYPES); an unknown itemType throws.
 *     Component portions carry a slot label: an entree row (Burrito, Bowl, Salad, Quesadilla, "Tacos (3)") is its
 *     filling's 'regular'; a single-taco row ("Chicken Taco", Tacos) its 'taco' (one taco's share of the 3-taco order:
 *     the six classic fillings print exact thirds, 103.3 mg; the newer ones rounded near-thirds); KidsBYO 'kids'; KidsQuesadilla 'kids quesadilla'; ExtraProtein 'extra'; HalfPortion 'half';
 *     BYOProtein and Included 'family'; Rice and Beans 'regular', or 'family' at 24 oz; a name starting "Side of " is
 *     'side', "Large Side of " or "Large " is 'large'; Toppings 'regular'; Addon and the tortilla rows by id (ADDONS,
 *     TORTILLAS). The component is the filling (primaryFillingName) or the name less those words; "Cheese Only" is Cheese.
 *     CHEESE is labelled by the weight its row prints ('1 oz', '3 oz'), never 'regular': the Toppings row is 3 oz / 330 kcal
 *     where Chipotle's PDF prints 1 oz / 110 for a burrito, and the kids quesadilla's 1 oz row is that PDF row cell for cell.
 *     A cheese row without a weight in oz throws; the family meal's cheese (Included) stays 'family'.
 *  R7 DROPPED on purpose: ExtraPortion, a second extra table that disagrees with ExtraProtein on three fillings (a 4 oz
 *     regular panel where ExtraProtein prints the 8 oz extra); the rows in DROPS, each with its reason.
 *  R8 Rows landing on one component portion must agree: equal panels are one portion; a kcal-only row (R3) beside a full
 *     row of the same kcal is that row; anything else throws. grams is the portion's weight ("4 oz" -> 113.4 g, the
 *     avoirdupois ounce, one decimal) when the merged rows' non-null weights agree, else null; "0 oz", "fl oz", mL and
 *     "ct" are null, and so is a single-taco row's weight (five of the twelve print the whole 3-taco order's 4 oz).
 *  R9 Per filling, half kcal < regular kcal < extra kcal where present, else throw (a half carrying the regular panel is a
 *     copy, not a label: the two that do are in DROPS).
 *  R10 Items: the name as served (trailing spaces off). Side and Beverage rows are the kids meal's: "Kid's " leaves the
 *     name, variant menu=kids, key + "-kids". Drinks are volumes: servingG null. Key "chipotle-" + slugify(name) + suffix;
 *     a second row with the same key and the same panel is that item; a different panel throws. No availability marks.
 *  R11 sourceDate and generatedAt null (the calculator prints no date): freshness falls back to the read date. Spot checks,
 *     FULL label: six typed by hand from the October 2024 PDF's text (a SECOND, older source; cholesterol is not compared
 *     because the calculator serves none, and a PDF "< 1" is not compared), and one kcal-only PARSE check of R3.
 *  R12 COPIED. A row that carries another filling's numbers in every cell but its calories (Extra Pollo Asado prints Extra
 *     Chicken Tinga's: 43 g protein and 1290 mg sodium, where its own 4 oz row prints 29 g and 350 mg) keeps its kcal and
 *     every other field is null, as in R3. If a later read no longer shows the copy, the build throws: take the id out.
 * D3: nothing here is a source mark; chain rows carry none. Nothing imports the menu file.
 */
import type { ChainComponent, ChainItem, ComponentPortion, Panel } from '../../../src/lib/chains/snapshot';
import { ATWATER_ABS_TOLERANCE, ATWATER_MIN_KCAL, ATWATER_REL_TOLERANCE, PANEL_FIELDS } from '../../../src/lib/chains/snapshot';
import type { ChainAdapter } from '../lib/adapter';
import { panelOf, slugify } from '../lib/text';

export const HEADER = [
  'itemId', 'itemName', 'primaryFillingName', 'itemType', 'portion', 'tcal', 'calf', 'tfat', 'satu', 'tran', 'chol', 'sodi',
  'carb', 'fibe', 'suga', 'prot', 'vita', 'vitc', 'calc', 'iron', 'dietaryTags',
].join('\t');
const NUTRITION = ['tcal', 'calf', 'tfat', 'satu', 'tran', 'sodi', 'carb', 'fibe', 'suga', 'prot'] as const;
const DAILY_VALUES = ['vita', 'vitc', 'calc', 'iron'] as const;
export const GRAMS_PER_OZ = 28.349523125;

const ENTREES = new Set(['Burrito', 'Bowl', 'Salad', 'Quesadilla', 'Tacos']);
const SLOT_TYPES: Record<string, string> = {
  KidsBYO: 'kids', KidsQuesadilla: 'kids quesadilla', ExtraProtein: 'extra', HalfPortion: 'half', BYOProtein: 'family', Included: 'family',
};
const PREFIX_TYPES = new Set([
  'Toppings', 'Rice', 'Beans', 'Optional', 'Premium', 'Guac', 'Queso', 'CilantroLime', 'TomatoSalsa', 'CornSalsa', 'GreenSalsa', 'RedSalsa',
  'SideChicken', 'SideSteak', 'SideCarnitas', 'SideBarbacoa', 'SideSofritas', 'SideHoneyChicken', 'SideChickenTinga',
  'SideCrispyChicken', 'SidePolloAsado', 'SideSmokedSerranoSteak',
]);
const ITEM_TYPES = new Set(['Chips', 'ChipsGuac', 'ChipsSalsa', 'ChipsQueso', 'CLChipsGuac', 'CLChipsQueso', 'BYOChips']);
const KIDS_TYPES = new Set(['Side', 'Beverage']);
export const DRINK_TYPES = new Set([
  'Jarritos', 'Haymaker', 'Mineragua', 'Nantucket', 'Juice', 'BottledWater', 'SanPellegrino', 'Spindrift', 'TopoChico', 'MexCoke',
  'Honest', 'Moonshine', 'Huberts', 'Smart', 'Kiju', 'Milk', 'MexSprite', 'Coke', 'OpenWater', 'Poppi', 'Beverage',
]);
/** R5: the only itemTypes whose all-zero row is a declared zero. */
export const ZERO_DECLARED = new Set(['BottledWater', 'Smart', 'OpenWater']);
/** R6: the four Addon rows, by id: the portion each equals. */
export const ADDONS: Record<string, string> = { 'CMG-1034': 'regular', 'CMG-1207': 'regular', 'CMG-4134': 'side', 'CMG-5414': 'side' };
/** R6: the tortilla rows, by id: [component, portion]. */
export const TORTILLAS: Record<string, [string, string]> = {
  'CMG-4025': ['Flour Tortilla', 'burrito'], 'CMG-4026': ['Flour Tortilla', 'burrito'], 'CMG-5401': ['Flour Tortilla', 'taco'],
  'CMG-5404': ['Flour Tortilla', '2 tacos'], 'CMG-5501': ['Flour Tortilla', '3 oz'], 'CMG-5379': ['Flour Tortilla', 'family'],
  'CMG-5403': ['Crispy Corn Tortilla', '2 tacos'], 'CMG-5503': ['Crispy Corn Tortilla', '1.5 oz'],
};
/** R7: rows dropped by id, each with its reason. */
export const DROPS: Record<string, string> = {
  'CMG-5380': 'the family meal\'s Large Chips, the same row as item Large Chips (CMG-1016)',
  'CMG-5614': 'Half 1/2 Chipotle Honey Chicken carries the regular 4 oz panel (210 kcal), not a half',
  'CMG-5615': 'Half Chicken Tinga carries the regular 4 oz panel (200 kcal), not a half',
};
/** R12: rows that are a copy of another filling's row in every cell but the calories, by id: the row it copies. */
export const COPIED: Record<string, string> = { 'CMG-1140': 'CMG-1134' };

export type CalcRow = { id: string; name: string; filling: string; type: string; portion: string; panel: Panel; kcalOnly: boolean };

function numberOf(raw: string, where: string): number {
  if (!/^\d*\.?\d+$/.test(raw)) throw new Error(`chipotle-us: ${where} "${raw}" is not a plain number`);
  return Number(raw);
}

const samePanel = (a: Panel, b: Panel): boolean => PANEL_FIELDS.every((f) => a[f] === b[f]);

/** R12: a copied row keeps its calories only; an id that no longer shows the copy throws. */
function blankCopies(rows: CalcRow[]): void {
  for (const [id, from] of Object.entries(COPIED)) {
    const r = rows.find((q) => q.id === id);
    if (!r) continue;
    const source = rows.find((q) => q.id === from);
    if (!source || r.kcalOnly || !samePanel({ ...r.panel, kcal: null }, { ...source.panel, kcal: null })) {
      throw new Error(`chipotle-us: row ${id} no longer copies row ${from}: take it out of COPIED`);
    }
    r.panel = panelOf({ kcal: r.panel.kcal });
    r.kcalOnly = true;
  }
}

/** R1-R5, R12: the calculator's rows with their panels; placeholders dropped. */
export function readCalculator(tsv: string): CalcRow[] {
  const lines = tsv.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines[0] !== HEADER) throw new Error('chipotle-us: the header is not the 21-column calculator header');
  const cols = HEADER.split('\t');
  const ids = new Set<string>();
  const rows: CalcRow[] = [];
  for (const line of lines.slice(1)) {
    const f = line.split('\t');
    if (f.length !== cols.length) throw new Error(`chipotle-us: a line with ${f.length} fields: "${line}"`);
    const c = Object.fromEntries(cols.map((k, i) => [k, f[i]])) as Record<string, string>;
    if (ids.has(c.itemId)) throw new Error(`chipotle-us: itemId ${c.itemId} twice`);
    ids.add(c.itemId);
    const where = `row ${c.itemId}`;
    const n = Object.fromEntries(NUTRITION.map((k) => [k, numberOf(c[k], `${where} ${k}`)])) as Record<(typeof NUTRITION)[number], number>;
    for (const k of DAILY_VALUES) numberOf(c[k], `${where} ${k}`);
    if (c.chol !== '') throw new Error(`chipotle-us: ${where} chol "${c.chol}" (the calculator serves no cholesterol)`);
    if (NUTRITION.every((k) => n[k] === 0) && !ZERO_DECLARED.has(c.itemType)) continue;
    const estimate = 4 * n.prot + 4 * n.carb + 9 * n.tfat;
    const kcalOnly = n.tcal >= ATWATER_MIN_KCAL && Math.abs(n.tcal - estimate) > Math.max(ATWATER_ABS_TOLERANCE, ATWATER_REL_TOLERANCE * n.tcal);
    const panel = kcalOnly
      ? panelOf({ kcal: n.tcal })
      : panelOf({
        kcal: n.tcal, fatG: n.tfat, satFatG: n.satu > n.tfat ? null : n.satu, transFatG: n.tran > n.tfat ? null : n.tran,
        sodiumMg: n.sodi, carbsG: n.carb, fiberG: n.fibe, sugarG: n.suga, proteinG: n.prot,
      });
    rows.push({ id: c.itemId, name: c.itemName.trim(), filling: c.primaryFillingName.trim(), type: c.itemType, portion: c.portion, panel, kcalOnly });
  }
  blankCopies(rows);
  return rows;
}

function gramsOf(portion: string): number | null {
  const oz = portion.match(/^(\d*\.?\d+) oz$/);
  if (!oz || Number(oz[1]) === 0) return null;
  return Math.round(Number(oz[1]) * GRAMS_PER_OZ * 10) / 10;
}

const singleTaco = (r: CalcRow): boolean => r.type === 'Tacos' && !r.name.endsWith(' Tacos (3)');

const LABEL_PREFIXES: [RegExp, string][] = [[/^Large Side of /, 'large'], [/^Side of /, 'side'], [/^Large /, 'large']];

/** R6-R7: [component name, portion label] for a component row, 'item' for an item row, or null when dropped. */
export function slotOf(r: CalcRow): [string, string] | 'item' | null {
  if (DROPS[r.id]) return null;
  if (TORTILLAS[r.id]) return TORTILLAS[r.id];
  if (ITEM_TYPES.has(r.type) || KIDS_TYPES.has(r.type) || DRINK_TYPES.has(r.type)) return 'item';
  if (r.type === 'ExtraPortion') return null;
  const filling = r.filling === 'Cheese Only' ? 'Cheese' : r.filling;
  if ((filling || r.name) === 'Cheese' && r.type !== 'Included') {
    if (gramsOf(r.portion) === null) throw new Error(`chipotle-us: cheese row ${r.id} prints no weight in oz ("${r.portion}")`);
    return ['Cheese', r.portion];
  }
  if (ENTREES.has(r.type)) {
    if (singleTaco(r)) return [filling, 'taco'];
    return [filling, 'regular'];
  }
  if (SLOT_TYPES[r.type]) {
    const name = filling || r.name.replace(/^(Extra|Half( 1\/2)?|Large) /, '');
    if (r.type === 'Included' && r.name.startsWith('Large ')) throw new Error(`chipotle-us: row ${r.id} "${r.name}" is not in DROPS`);
    return [name, SLOT_TYPES[r.type]];
  }
  if (r.type === 'Addon') {
    const label = ADDONS[r.id];
    if (!label) throw new Error(`chipotle-us: Addon row ${r.id} is not in ADDONS`);
    return [r.name, label];
  }
  if (r.type === 'Tortilla' || r.type === 'Tortillas' || r.type === 'Option') throw new Error(`chipotle-us: tortilla row ${r.id} is not in TORTILLAS`);
  if (!PREFIX_TYPES.has(r.type)) throw new Error(`chipotle-us: row ${r.id} has an unknown itemType "${r.type}"`);
  for (const [re, label] of LABEL_PREFIXES) if (re.test(r.name)) return [r.name.replace(re, ''), label];
  if ((r.type === 'Rice' || r.type === 'Beans') && r.portion === '24 oz') return [r.name, 'family'];
  return [r.name, 'regular'];
}

type Slot = { name: string; label: string; rows: CalcRow[] };

function portionOf(s: Slot): ComponentPortion {
  const full = s.rows.filter((r) => !r.kcalOnly);
  const panels = (full.length > 0 ? full : s.rows).map((r) => r.panel);
  const where = `component ${s.name} portion "${s.label}" (rows ${s.rows.map((r) => r.id).join(', ')})`;
  if (panels.some((p) => !samePanel(p, panels[0]))) throw new Error(`chipotle-us: ${where} from rows that disagree`);
  if (s.rows.some((r) => r.panel.kcal !== panels[0].kcal)) throw new Error(`chipotle-us: ${where} from rows that disagree on kcal`);
  const weights = [...new Set(s.rows.filter((r) => !singleTaco(r)).map((r) => gramsOf(r.portion)).filter((g): g is number => g !== null))];
  return { label: s.label, grams: weights.length === 1 ? weights[0] : null, panel: panels[0], sourceId: 'calculator' };
}

/** R9: half < regular < extra, by kcal, for every component that has them. */
function checkOrder(c: ChainComponent): void {
  const kcal = (label: string): number | null => c.portions.find((p) => p.label === label)?.panel.kcal ?? null;
  const [half, regular, extra] = [kcal('half'), kcal('regular'), kcal('extra')];
  if (regular === null) return;
  if ((half !== null && half >= regular) || (extra !== null && extra <= regular)) {
    throw new Error(`chipotle-us: component ${c.key} portions half ${half} / regular ${regular} / extra ${extra} are out of order`);
  }
}

function itemOf(r: CalcRow): ChainItem {
  const kids = KIDS_TYPES.has(r.type);
  const name = kids ? r.name.replace(/^Kid's /, '') : r.name;
  const key = ['chipotle', slugify(name), ...(kids ? ['kids'] : [])].join('-');
  const servingG = DRINK_TYPES.has(r.type) ? null : gramsOf(r.portion);
  return { key, name, aliases: [], variant: kids ? 'menu=kids' : null, servingG, panel: r.panel, sourceId: 'calculator', parts: [] };
}

/** Typed by hand from the October 2024 PDF's text (page 2, "nutrition facts"), every compared field named; see R11. */
const PDF = 'Chipotle\'s US nutrition PDF (US-Nutrition-Facts-Paper-Menu-3-2025.pdf, printed OCT-2024, sha256 b1836d0f), page 2';
const SPOT: [string, string | null, [string, string, number][], Partial<Panel>, string][] = [
  ['chicken-burrito-build', null, [['flour-tortilla', 'burrito', 1], ['chicken', 'regular', 1], ['black-beans', 'regular', 1], ['fresh-tomato-salsa', 'regular', 1]],
    { kcal: 655, fatG: 17.5, satFatG: 3.5, transFatG: 0, sodiumMg: 1670, carbsG: 76, fiberG: 11, sugarG: 3, proteinG: 48 },
    `${PDF}, the rows Flour Tortilla (burrito), Chicken, Black Beans and Fresh Tomato Salsa summed by hand: a SECOND, older source`],
  ['chips-and-guacamole', 'chipotle-chips-and-guacamole', [],
    { kcal: 770, fatG: 47, satFatG: 7, transFatG: 0, sodiumMg: 760, carbsG: 81, fiberG: 13, sugarG: 2, proteinG: 9 },
    `${PDF}, the rows Chips (regular) and Guacamole (topping/side) summed by hand: a SECOND, older source`],
  ['barbacoa-regular', null, [['beef-barbacoa', 'regular', 1]],
    { kcal: 170, fatG: 7, satFatG: 2.5, transFatG: 0, sodiumMg: 530, carbsG: 2, fiberG: 1, sugarG: 0, proteinG: 24 },
    `${PDF}, the row Barbacoa: a SECOND, older source`],
  ['queso-blanco-large', null, [['queso-blanco', 'large', 1]],
    { kcal: 480, fatG: 37, satFatG: 23, transFatG: 1.5, sodiumMg: 980, carbsG: 14, sugarG: 5, proteinG: 20 },
    `${PDF}, the row Queso Blanco (large); its fiber "<1" is not compared: a SECOND, older source`],
  ['flour-tortilla-taco', null, [['flour-tortilla', 'taco', 1]],
    { kcal: 80, fatG: 2.5, satFatG: 0, transFatG: 0, sodiumMg: 160, carbsG: 13, sugarG: 0, proteinG: 2 },
    `${PDF}, the row Flour Tortilla (taco); its fiber "< 1" is not compared: a SECOND, older source`],
  ['cheese-1-oz', null, [['cheese', '1 oz', 1]],
    { kcal: 110, fatG: 8, satFatG: 5, transFatG: 0, sodiumMg: 190, carbsG: 1, fiberG: 0, sugarG: 0, proteinG: 6 },
    `${PDF}, the row Cheese (1 oz): a SECOND, older source`],
  ['extra-chicken', null, [['chicken', 'extra', 1]], { kcal: 360 },
    'https://www.chipotle.com/nutrition-calculator, the row CMG-1116 Extra Chicken (360 kcal, every other cell 0), typed by hand from the saved read of 2026-12-01: a PARSE check of R3, not a second source'],
];

const adapter: ChainAdapter = {
  chain: 'chipotle-us',
  chainName: 'Chipotle',
  country: 'US',
  route: 'chrome',
  sources: [{
    id: 'calculator', kind: 'chrome', url: 'https://www.chipotle.com/nutrition-calculator',
    landingUrl: 'https://www.chipotle.com/nutrition-calculator', file: 'chipotle-us.tsv',
  }],
  parse(bodies) {
    const slots = new Map<string, Slot>();
    const items = new Map<string, { item: ChainItem; row: CalcRow }>();
    for (const r of readCalculator(bodies.calculator ?? '')) {
      const slot = slotOf(r);
      if (slot === null) continue;
      if (slot === 'item') {
        const it = itemOf(r);
        const seen = items.get(it.key);
        if (seen && !samePanel(seen.item.panel, it.panel)) throw new Error(`chipotle-us: item ${it.key} comes from two different rows (${seen.row.id}, ${r.id})`);
        if (!seen) items.set(it.key, { item: it, row: r });
        continue;
      }
      const [name, label] = slot;
      const id = `${slugify(name)}|${label}`;
      const s = slots.get(id) ?? { name, label, rows: [] };
      s.rows.push(r);
      slots.set(id, s);
    }
    const components = new Map<string, ChainComponent>();
    for (const s of slots.values()) {
      const key = `chipotle-${slugify(s.name)}`;
      const c = components.get(key) ?? { key, name: s.name, removalKeys: [s.name.toLowerCase()], portions: [] };
      c.portions.push(portionOf(s));
      components.set(key, c);
    }
    for (const c of components.values()) checkOrder(c);
    return { items: [...items.values()].map((v) => v.item), components: [...components.values()] };
  },
  spotChecks: SPOT.map(([id, itemKey, adds, values, where]) => ({
    id, itemKey, removeComponentKeys: [],
    addParts: adds.map(([k, portionLabel, quantity]) => ({ componentKey: `chipotle-${k}`, portionLabel, quantity })),
    observed: panelOf(values), observedAt: '2026-12-01', where,
  })),
};

export default adapter;
