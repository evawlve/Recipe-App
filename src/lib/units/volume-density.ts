/**
 * volume-density.ts — THE owner of "how many grams is one ml of this food".
 *
 * WHY THIS EXISTS
 * ---------------
 * This rule existed in THREE hand-copied places, and only one of them was
 * correct:
 *
 *   - the OFF path in `mapIngredientWithFallback()` — had the `isPaste` tier
 *   - the FDC path in the same file       — did NOT
 *   - `buildFatSecretResult()`            — did NOT
 *
 * The paste tier was added because the dry-goods default badly undercounts
 * dense spreads; its own comment reads "2 tbsp peanut butter is ~32g, not 15g".
 * That fix landed in one copy. The other two kept billing `15ml × 0.5 = 7.5 g`
 * for a tablespoon of peanut butter.
 *
 * It stayed invisible because of WHO WINS. The FatSecret lane reached the
 * reranker on only 16.9% of queries (measured 2026-08-01 over 249 already-asked
 * lines), so the broken copies were rarely the ones billing. Fixing the
 * pre-rerank lane starvation raises that to ~53% and the divergence surfaces
 * immediately: `1 tbsp peanut butter` 16 g → 7.5 g, `1 cup greek yogurt`
 * 250 g → 120 g. The gate caught it on 73 of 250 already-asked queries.
 *
 * So the defect this module closes is not "the FatSecret path is wrong". It is
 * "the same rule is maintained in three places", which guarantees that the next
 * correction lands in one of them.
 *
 * ONE OWNER, THREE CALLERS since 2026-08-17 (lane B1a). `buildFatSecretResult()`,
 * `buildOffResult()` and `buildFdcResult()` all resolve the DENSITY RULE here;
 * the inline hand-copies are gone. Do not read the existence of an owner as
 * evidence the callers use it — count them:
 *   grep -rn "volume-density" src/ | grep -v __tests__
 *
 * WHAT THE CALLERS STILL OWN, and why. Each caller keeps its OWN set of unit
 * SPELLINGS and hands it to `pickVolumeUnits()`. That is deliberate: the map a
 * caller builds is the GATE on whether a line enters its volume branch at all
 * (`unit && volumeToGrams[unit]`), so a spelling this module happens to carry
 * would re-route traffic that reaches a different branch today. Spellings are a
 * separate axis from "how many grams is one ml" and are not settled here — with
 * ONE named exception: `LARGE_VOLUME_UNIT_SPELLINGS` below (lane B1b,
 * 2026-08-17) is exported so the three gates admit the litre/pint/quart/gallon
 * family in lockstep; each gate still spreads it into its own list.
 *
 * A caveat on FDC, first measured 2026-08-02 and re-measured 2026-08-17, worth
 * carrying because it is the opposite of what the code reads like: FDC's density
 * fallback has NEVER billed a live query. Of 8,200 `volume_unit` events, ZERO
 * have an FDC winner — all 8,200 are `openfoodfacts`, because
 * `findOwnFdcVolumeServing()` and `insertFdcAiServing()` absorb every FDC volume
 * request ahead of it (`fdc_label_volume` 2,134, `fdc_volume_cached` 632,
 * `fdc_volume_ai` 318, density fallback 0). So converging FDC was a near-free
 * deletion of a latent landmine, not a repair of live billing; the live
 * population is entirely OFF's. Re-derive:
 *   SELECT "servingTier", count(*) FROM "MappingEventLog"
 *   WHERE "servingTier" LIKE '%volume%' GROUP BY 1;
 *   SELECT "source",      count(*) FROM "MappingEventLog"
 *   WHERE "servingTier" = 'volume_unit' GROUP BY 1;
 *
 * Note also that OFF and FDC both stamp the SAME tier string `volume_unit`, so
 * the event log cannot attribute a wrong gram bill to a lane. That is how the
 * FDC copy stayed divergent unseen. It is now attributable a different way — the
 * FDC branch reaches that tier only when both rungs above it declined, and the
 * lane is readable off `source` — so splitting the tier string was NOT bundled
 * with the convergence; it would move a classification set every instrument
 * keys on.
 *
 * Re-derive the divergence:
 *   grep -rn "isPaste" src/            # 1 file: this one
 *
 * NOT A DENSITY MODEL. Any change to the NUMBERS is a separate PR with its own
 * winner-gate run, because grams feed the save gates and the cached row.
 *
 * PROVENANCE, corrected 2026-08-02 — an earlier version of this header claimed
 * the constants were "the OFF path's constants verbatim". That is FALSE for
 * `ml`, `floz` and `fl oz`. `cup`/`tbsp`/`tsp` came from OFF; `ml`/`floz` came
 * from FDC, which is what `buildFatSecretResult()` already did before the move,
 * so nothing regressed — but the header was asserting agreement that does not
 * exist.
 *
 * THE ml/floz DISAGREEMENT IS STILL OPEN, and `buildOffResult()` still pins its
 * own flat `ml: 1` / `floz: 30` rather than this module's scaled values. B1a
 * measured the OFF↔owner delta cell-for-cell over 12 foods x 23 unit keys: every
 * cup/tbsp/tsp/dash/pinch cell agrees for every volume class, and `ml`/`floz`/
 * `fl oz` are the ONLY family that differs — for volume-class SOLIDS only, where
 * this module scales by `solidDensity` and OFF does not. So converging it is a
 * CONSTANT change, not a de-duplication, and it is not free in either direction:
 *   - this module is right about `240 ml flour`, which OFF bills at 240 g while
 *     billing the same volume as `1 cup flour` at 127.2 g — 1.89x apart, from a
 *     density it computed one line earlier;
 *   - and wrong about `250 ml red bull`, because the classifier missed cola,
 *     beer, coffee and energy drinks, so a water-density beverage classified
 *     SOLID and would bill 125 g instead of 250 g. Those 2 events are the ONLY
 *     ml/floz traffic in the entire live `volume_unit` population (8,200 events:
 *     cup 5,533, tbsp 2,059, tsp 606, ml 2, floz 0 — measured 2026-08-17 by
 *     bucketing `rawLine`; re-derive with the query in that report).
 * The fix belongs on the CLASSIFICATION side, not the scaling side, and it got
 * its own commit: `BEVERAGE_RE` below (lane B1b). That does NOT close the ml/floz
 * convergence — the classifier now reaches a drink NAMED as one, and the literal
 * string `Red Bull` carries no such token, so the pin in
 * `mapping/__tests__/volume-density-convergence.test.ts` is still live.
 *
 * Re-derive the cell-level diff by executing both tables over the same inputs:
 *   `resolveVolumeGrams()` vs the pinned literals in `buildOffResult()`.
 */

import {
    inferCategoryFromName,
    categoryDensity,
    DRY_GRANULE_DENSITY_CATEGORIES,
} from './density';

/** Millilitres per volume unit. The unit tables in the callers were identical
 *  except that one spelled `cup` 240 and another 240 — kept at 240. */
export const VOLUME_UNIT_ML: Record<string, number> = {
    'cup': 240, 'cups': 240,
    'tbsp': 15, 'tablespoon': 15, 'tablespoons': 15,
    'tsp': 5, 'teaspoon': 5, 'teaspoons': 5,
    'ml': 1, 'milliliter': 1, 'milliliters': 1,
    'floz': 30, 'fl oz': 30,
    // Large volume units, added 2026-08-17 (lane B1b). Same millilitres as
    // `VOLUME_IN_ML` in `src/lib/parse/unit.ts`. `normalizeUnitToken()` emits
    // the SHORT forms (`l`, `pint`, `quart`, `gallon`); the long forms reach
    // `parsed.unit` only through the AI-parse arm (raw model string) and
    // `litre(s)`, which the tokenizer does not know, arrives raw via the
    // partitive-"of" path ("1 litre of milk"). Every spelling is a key here so
    // both arms resolve to the same number.
    'l': 1000, 'liter': 1000, 'liters': 1000, 'litre': 1000, 'litres': 1000,
    'pint': 473.176, 'pints': 473.176,
    'quart': 946.353, 'quarts': 946.353,
    'gallon': 3785.41, 'gallons': 3785.41,
};
Object.setPrototypeOf(VOLUME_UNIT_ML, null); // s483 PROTO-KEY: a user word never reads an inherited key

/**
 * The spellings lane B1b (2026-08-17) admitted to every volume branch at once —
 * `buildOffResult()`, `buildFdcResult()` (both via their `*_VOLUME_UNIT_SPELLINGS`
 * gates in `mapping/serving/hydration-lane.ts`) and `buildFatSecretResult()`
 * (which gates on `VOLUME_UNIT_ML` directly). Exported so the three gates cannot
 * drift on this family; each gate still spreads it into its OWN list, so the
 * per-caller ownership of spellings described in the header stands.
 *
 * Why these and only these: `normalizeUnitToken()` emits `l`/`pint`/`quart`/
 * `gallon`, and before this every one of them fell past every branch to a flat
 * 100 g — `1 gallon of milk` billed 100 g live (38x under; measured 2026-08-17).
 * `serving`/`portion`/`mg`/`kilograms`/`milliliter(s)` are deliberately NOT here:
 * the first two need a per-lane answer (OFF routes them through
 * PACKAGE_LIKE_UNITS, FDC does not) and the rest are a separate decision.
 */
export const LARGE_VOLUME_UNIT_SPELLINGS: readonly string[] = [
    'l', 'liter', 'liters', 'litre', 'litres',
    'pint', 'pints',
    'quart', 'quarts',
    'gallon', 'gallons',
];

/** Foods that pour. ~1 g/ml. */
const LIQUID_RE = /broth|stock|water|juice|milk|sauce|vinegar|oil|syrup/i;

/**
 * DRINKABLE BEVERAGES — the second half of "foods that pour", added 2026-08-17
 * (lane B1b) because `LIQUID_RE` above names nine tokens and none of them is a
 * drink anyone orders.
 *
 * THE MEASUREMENT. Classify the 314 seeds the coverage corpus itself labels
 * `sodas-energy` / `coffee-tea` / `alcohol` and `LIQUID_RE` calls 32 of them
 * liquid — 10.2% recall, so 89.5% of drinkable foods were billed at the
 * dry-goods 0.5 g/ml and `1 cup coffee` came to 120 g. This vocabulary takes
 * that to 153 of 314 (48.7%). Measured 2026-08-17; re-derive by running
 * `resolveVolumeGrams()` over column 3 of
 * `scripts/eval/coverage-corpus-2026-08-08.tsv`, grouped by column 1.
 *
 * WHY IT IS A SECOND REGEX AND NOT MORE TOKENS IN THE FIRST. `LIQUID_RE`
 * matches unanchored substrings, which is why `water` classifies WATERMELON and
 * `oil` classifies BOILED anything. Adding `\b` to those tokens is a behaviour
 * change in the opposite direction on live `cup` traffic, so it is not bundled
 * here. Keeping the new vocabulary separate — and checking it LAST, after both
 * existing tiers — is what makes this change provably one-directional: a name
 * that is `liquid` or `paste` today keeps its class and its grams, and the only
 * transition this commit can produce is `solid` -> `beverage`.
 *
 * NOT A DENSITY CHANGE. `beverage` bills the LIQUID numbers, cell for cell; the
 * separate class name exists so the two populations stay independently
 * countable (same reason `bare_name_sibling_serving_tight` is its own tier), not
 * because it is worth a different g/ml. The module header's rule stands: moving
 * a NUMBER is a separate PR.
 *
 * PRECISION, measured over the other 3,788 corpus seeds. 100 of them change
 * class. 97 are unambiguously drinkable (coffee, tea, soda, wine, kombucha,
 * protein shakes, kefir); the other three are `agave nectar`, `beer cheese dip`
 * and `root beer float`, which are not drinks but ARE ~1 g/ml, so the move is
 * right in direction and wrong in kind — recorded rather than excluded, because
 * a guard for them would cost more precision elsewhere than it buys. ZERO of the
 * 3,788 move in the wrong direction. The shapes below are the ones that had to
 * be excluded by hand; they are pinned in
 * `__tests__/beverage-classification.test.ts`:
 *   - `shake` is two chain names before it is a drink ("Shake Shack Crinkle Cut
 *     Fries", "Steak n Shake Chili"), so it is admitted only in the three
 *     compound forms or at the END of a name. Tail-anchoring is used HERE and
 *     nowhere else: as a general head-noun rule it is refuted — that is warm
 *     screen rule D3, which flags branded grocery on its flavour word.
 *   - distilled spirits are absent outright. They name solids as flavour words
 *     ("Bourbon Street Chicken", "Penne Vodka", "Whiskey River BBQ Burger"), and
 *     at ~0.94 g/ml a 40% ABV spirit is not the 1.0 class anyway. Fermented
 *     drinks (beer/wine/cider/sake, ~0.99) are in.
 *   - `soda` excludes `baking soda`. Note the exclusion COSTS accuracy and is
 *     kept anyway: baking soda is ~0.92 g/ml, so calling it a drink would have
 *     billed it better than the 0.5 it keeps. Do not "fix" this back.
 *   - `cocoa` is admitted only as `hot cocoa`; cocoa POWDER is a 0.55 g/ml dry
 *     solid that the category override already handles.
 *
 * WHAT IT STILL MISSES, and no vocabulary can reach: brand-only names. 161 of
 * the 314 drink seeds stay solid and they are almost all brands — `bud light`,
 * `heineken`, `mountain dew`, `white claw`, `celsius`, `cabernet sauvignon`.
 * Note this module classifies the MATCHED RECORD's name, not the query, and OFF
 * record names are fuller than corpus seeds ("Energy Drink", "Pale Ale"), so
 * 48.7% is a floor on seeds rather than an estimate on records [reasoning, not
 * measured — it needs the live index]. The mechanism that would reach brands is
 * not a longer list: `OffFood.packageQuantityUnit == 'ml'` says the SKU is sold
 * by volume, which is a data-side answer to the same question. It is not built
 * here because it needs a signature that carries hydrate data into this module
 * and FDC/FatSecret have no equivalent field. Re-derive its reach first:
 *   SELECT count(*) FILTER (WHERE "packageQuantityUnit" = 'ml'), count(*)
 *   FROM "OffFood" WHERE "packageQuantity" IS NOT NULL;
 */
const BEVERAGE_RE = new RegExp([
    // Coffee bar.
    '\\b(?:coffees?|espressos?|lattes?|cappuccinos?|americanos?|macchiatos?',
    '|mochas?|cortados?|frappuccinos?|frappes?|brew)\\b',
    // Tea bar.
    '|\\b(?:teas?|chai|kombucha|yerba mate)\\b',
    // Soft drinks and mixers.
    '|\\b(?:colas?|lemonades?|limeades?|seltzers?|tonic|nectar)\\b',
    '|(?<!baking )\\bsodas?\\b',
    // Drinkable by name.
    '|\\b(?:drinks?|beverages?|smoothies?|horchata|lassi|kefir|eggnog)\\b',
    '|\\bhot (?:chocolate|cocoa)\\b',
    '|\\b(?:protein|meal replacement|milk) ?shakes?\\b|\\bshakes?$',
    // Fermented alcohol only — see PRECISION above.
    '|\\b(?:beers?|ales?|lagers?|pilsners?|stouts?|ciders?|wines?',
    '|champagne|prosecco|sake)\\b',
].join(''), 'i');

/**
 * POURABLE DAIRY AND COLA BRAND NAMES — the third slice of "foods that pour"
 * (route 5, 2026-10-17). Neither LIQUID_RE nor BEVERAGE_RE reaches `half and
 * half`, `heavy / whipping / light cream` or a cola brand name, so they billed
 * the dry 0.5 g/ml: `a tablespoon of half and half` 7.5 g, `1 cup of coke` 120 g
 * (live, x12). They pour at ~1 g/ml like the rest of the class.
 *
 * THE MEASUREMENT. Over the 4,102-seed coverage corpus 23 move, ALL solid ->
 * beverage; over the 2,094 distinct candidate names of the record-side census
 * 69 move, 0 false. The "Zero Sugar" names go 204 -> 240 g/cup (the base read
 * the sugar density), not x2.
 *
 * WHY THE LAST SLOT. Like BEVERAGE_RE this is checked after liquid and paste,
 * so only `solid` -> `beverage` can move and NO NUMBER moves (the module
 * header's rule): the beverage class bills exactly what `liquid` bills.
 *
 * WHY `creamer` IS ABSENT. Powdered creamers carry the same name as liquid
 * ones: `Cofee creamer` is 500 kcal/100 g, and billing it at 1 g/ml took it
 * 600 -> 1200 kcal in the r0 cut.
 *
 * WHY `single` / `double` cream ARE ABSENT. `Double Cream Brie` and `Double
 * Cream Gouda` are cheeses.
 *
 * THE EXCLUDE LIST blocks the made-up false positives the tokens would
 * otherwise sweep in: Coke Glazed Ham, Dr Pepper Ribs, Sprite Gummies, Heavy
 * Cream Biscuits, Half and Half Pizza (and ice cream, pie, cake, powdered).
 *
 * PRE-EXISTING TRAPS THE CENSUS SURFACED, NOT FIXED HERE: "...Powdered Coffee
 * Creamer" already bills 1 g/ml through BEVERAGE_RE's `coffee`; "Ultra
 * Pasteurized" reads PASTE (the `paste` substring); "Coke Float" reads the oats
 * density (`oat` in "Float").
 */
const POUR_EXTRA_RE = /\bhalf[\s-]*(?:and|&|n'?|'n'?)[\s-]*half\b|\b(?:heavy|whipping|light|table)\s+cream\b|\b(?:coke|pepsi|sprite|dr\.?\s*pepper|mountain dew|fanta|7\s*up)\b/i;
const POUR_EXTRA_EXCLUDE_RE = /\b(?:powder(?:ed)?|ice cream|whipped|float|cheese|pie|cake|cookies?|bars?|glazed?|wings?|ribs?|pulled|pork|chicken|ham|gumm(?:y|ies)|candy|biscuits?|pizza|flavou?r(?:ed)?|bundt)\b/i;

/**
 * SOUPS AND STEWS — the fourth slice of "foods that pour" (2026-10-31, D29).
 * `LIQUID_RE` names no soup token, so every soup line WITHOUT a declared label
 * volume billed a cup at the dry-solid 0.5 g/ml = 120 g, where a label that
 * declares its volume reads 240-250 (split pea 250, tomato 244, miso 240,
 * lobster bisque 248, italian wedding 244).
 *
 * THE MEASUREMENT (60-day MappingEventLog on the box, 2026-10-31; re-derive):
 *   select "rawLine","servingTier",grams,"foodName","noCache" from "MappingEventLog"
 *   where "createdAt" >= now() - interval '60 days'
 *   and "rawLine" ~* 'soup|chowder|bisque|stew|gumbo|caldo|minestrone'
 *   and "rawLine" ~* 'cup' order by "createdAt" desc;
 * `a cup of soup` x7, `a cup of broccoli cheddar soup`, `cup of french onion
 * soup`, `a cup of caldo de res` x2 and `a cup of navy bean soup` all read 120
 * g (tiers volume_unit and fs_volume_density).
 *
 * WHY A FOURTH SLICE, NOT NEW TOKENS IN LIQUID_RE. Same blast-radius argument as
 * BEVERAGE_RE / POUR_EXTRA_RE: checked LAST, so only `solid` -> `beverage` can
 * move and NO NUMBER moves. Soup joins the `beverage` class, which bills the
 * liquid numbers cell for cell; the soup and drink populations are therefore no
 * longer separately countable by class (re-count by name if needed). No density
 * is changed for rice / grain / legume / dairy (the "Do not fix this back" notes).
 *
 * WHY WORD-BOUNDED AND WHY `chili` IS ABSENT. `chili` is a flavour word (1,886
 * OFF names, about half not a dish: sweet chili chips, chili lime candy, chili
 * dog), the D3 trap BEVERAGE_RE names. `noodle` is deliberately NOT excluded:
 * chicken noodle soup is the commonest soup there is. `ramen`, `cup noodles`
 * and `cup-a-soup` are excluded (dry / instant). Substrings were refuted:
 * `mix` hits mixed, `base` hits based, `cube` hits cubed.
 *
 * THE CENSUS (2026-10-31; base vs this change, names classified by
 * `resolveVolumeGrams()`):
 *   - coverage corpus `scripts/eval/coverage-corpus-2026-08-08.tsv` col 3:
 *     53 move, ALL solid -> beverage, 0 false;
 *   - distinct 60-day MEL `foodName`: 46 move, 0 false by name (Osem `Consomme`,
 *     a powder at 250 kcal/100 g, is false by PANEL only);
 *   - record side (this module classifies the MATCHED RECORD's name): OffFood
 *     6,154 and FatSecretFood 440 distinct soup-token names move; the
 *     false-marker grep over them leaves only soup/stew names that also say
 *     chili (88), 2 `stew meat`, 1 `popcorn`.
 *
 * KNOWN LIMITATION: the class reads the NAME, not the panel. 28% of soup-named
 * OFF records carry > 200 kcal/100 g (dry cup-soups, flakes, per-bowl panels,
 * unlabelled condensed SKUs) and their bill doubles with the grams. The cure is
 * label volume, not this slice.
 */
const SOUP_RE = /\b(?:soup[es]?|chowders?|bisques?|gumbo|minestrone|consomm[eé]|gazpacho|borscht|caldo|pho|stews?)\b/i;
const SOUP_EXCLUDE_RE = /\b(?:mix(?:es)?|powder(?:ed)?|bouillon|cubes?|packets?|instant|dry|dried|dehydrated|ramen|cup noodles?|cup[- ]?a[- ]?soup|cup soups?|seasonings?|base|concentrate|flakes|crisps?|chips|crackers|flavou?r(?:ed|s)?|starter|kits?|dumplings?|m[eé]lange|bread bowl|sandwich(?:es)?|burritos?|stew (?:meat|beef)|for stew|stewing)\b/i;

/**
 * Dense pastes and spreads, ~1 g/ml rather than the dry-goods default.
 * Verbatim from the OFF path — this is the list that made `2 tbsp peanut
 * butter` bill ~32 g instead of 15 g.
 */
const PASTE_RE =
    /butter|spread|hummus|yogurt|yoghurt|honey|mayo|mayonnaise|jam|jelly|nutella|tahini|cream cheese|sour cream|ricotta|paste|dressing|ketchup|mustard/i;

/**
 * SPANISH-NAMED LIQUIDS AND PASTES — the fifth and sixth slices (2026-11-01,
 * C6970-D30). Every regex above carries English tokens only (plus `horchata`,
 * `caldo`), so a record NAMED `Leche` or `Crema de cacahuate` was a `solid` at
 * the dry 0.5 g/ml: two cups of milk billed 240 g (should be 480), two
 * tablespoons of peanut butter 15 g (should be ~32).
 *
 * THE MEASUREMENT (60-day MappingEventLog on the box, 2026-11-01; re-derive):
 *   select "rawLine","foodName","servingTier",grams,"noCache",count(*)
 *   from "MappingEventLog" where "createdAt" >= now() - interval '60 days'
 *   and "rawLine" ~* '(^|[^[:alpha:]])(leche|jugo|agua|aceite|crema|mantequilla|miel|yogur|salsa|vinagre|mayonesa|mostaza|mermelada|aderezo|cajeta|horchata|atole|refresco|licuado|batido)([^[:alpha:]]|$)'
 *   and "rawLine" ~* '(taza|cucharad|vaso|ml|litro|onza)' group by 1,2,3,4,5 order by 6 desc;
 * Only 3 of those events are a volume tier (`2 tazas de leche`, `dos tazas de
 * leche`, `2 cucharadas de crema de cacahuate`), and all three are
 * `isSpanishLine()`-true and translated to an English key by #631, so this
 * row's live reach is code-switched / English lines and search picks landing on
 * Spanish-named RECORDS (the record-side population is the row).
 *
 * HEAD-ANCHORED: Spanish is head-initial, so the food is the FIRST word and a
 * token later in the name is a modifier (`Chocolate con leche`, `Noix de cajou
 * au miel`, `Tacos with salsa verde`). The unanchored cut flipped ~3,576 OFF
 * names at ~23 % false (miel ~50 %, crema ~37 %, leche ~35 %, salsa 11 %).
 * Anchored, it gives up brand-first names (`Lala Leche entera`), `Arroz con
 * leche`, `Tamarindo Agua Fresca` — they stay at today's 0.5.
 *
 * OUT, with numbers: `salsa` (11 % false in an 80-sample; 241 of 2,498 flips
 * carry a dish marker), `nata` (9 of 23 false: Pasteis/Gorditas de nata),
 * `atole` (6 of 8 records 333-372 kcal/100 g, powders), `batido(s)` (350-392
 * kcal/100 g, powders), `dulce de leche` (its one cached identity is an ice
 * cream). Dead tokens `mayonesa`, `nutella`, `yogurt` are already PASTE_RE
 * substrings and are not re-listed.
 *
 * WHY TWO SLICES CHECKED LAST. Same blast-radius argument as BEVERAGE_RE /
 * POUR_EXTRA_RE / SOUP_RE: they test only a name that is otherwise `solid`, so
 * only `solid` -> `paste` | `beverage` can move and NO NUMBER moves. These names
 * JOIN the existing `paste` / `beverage` classes and are no longer separately
 * countable by class. Paste is tested BEFORE pour so `Crema de cacahuate` is a
 * paste while bare `Crema` pours. Not new tokens in LIQUID_RE / PASTE_RE: those
 * are unanchored substrings (the "Do not fix this back" notes).
 *
 * THE CENSUS (2026-11-01; base vs this change, names classified by
 * `resolveVolumeGrams()`; names, not rows): CENSUS_PLACEHOLDER
 *
 * KNOWN LIMITATION: the class reads the NAME, not the panel. 93 of 322
 * POUR-flipped OFF records (aceite excluded) carry > 200 kcal/100 g, mostly
 * cream / condensed milk / nut spreads; the panel-wrong ones are ~11 names
 * (powdered milk named `Leche`, dry `Crema de ...` soups) plus two panel errors
 * (`Crema Mexicana` 1,180, `Crema Estilo Salvadorena` 1,200 kcal). The cure is
 * label volume, not these slices.
 */
const ES_PASTE_RE = /^[^\p{L}]*(?:crema de (?:cacahuate|cacahuete|man[ií]|avellanas?|almendras?)|mantequilla(?: de (?:cacahuate|man[ií]|almendras?))?|miel|cajeta|mermelada|aderezo|yogur|queso crema|mostaza)(?![\p{L}\p{N}])/iu;
const ES_POUR_RE = /^[^\p{L}]*(?:leche|jugo|agua|aceite|vinagre|crema|refresco|licuados?)(?![\p{L}\p{N}])/iu;
const ES_EXCLUDE_RE = /(?<![\p{L}\p{N}])(?:en polvo|polvo|nido|instant\w*|helad[ao]s?|paletas?|galletas?|barras?|barritas?|cereal(?:es)?|caramelos?|chips|totopos?|tortillas?|botanas?|pastel(?:es)?|flan(?:es)?|gelatinas?|mix|mezcla|sazonador|condimento|seasoning|ice ?cream|gelato|cakes?|cookies?|bars?|candy|powder|whey|gainer|protein|pops|batida|montada|chantilly|crema d[ei] (?:arroz|riso)|crema e (?:aroma|gusto)|y cebolla|y especias|knorr|beans?|trencito)(?![\p{L}\p{N}])/iu;

/**
 * DRESSINGS, DIPS AND CONDIMENT SPREADS — the seventh slice (s459 R-DENS,
 * 2026-11-15). `dressing`, `mayo`, `mustard`, `hummus` and `tahini` are
 * PASTE_RE tokens, but a record NAMED for the condiment alone (`Ranch`,
 * `Pesto`, `Tzatziki`, `Thousand island`, `French Onion Dip`) carried no
 * token, so it was a `solid` at the dry 0.5 g/ml: `2 tbsp ranch` billed 15 g /
 * 55 kcal on FatSecret `Ranch` (HEB), `a cup of tzatziki` 120 g. The paste
 * cell (16 g/tbsp, 250 g/cup) is what `2 tbsp ranch dressing` already bills.
 *
 * THE DENSITY, MEASURED (FatSecretServing + FdcServing volume rows, grams /
 * millilitres, median [p25, p75]): ranch 1.00 [1.00, 1.06] n=95, vinaigrette
 * 1.00 n=35, aioli 0.93 n=9, thousand island 1.08 n=16, guacamole 1.00 n=14,
 * tzatziki 1.00 n=15, pesto 1.00 n=13, chimichurri 1.00 n=5, dip 1.00 n=67.
 * Many FatSecret volume rows are FatSecret's own unit conversion, so read these
 * as "~1 g/ml, not 0.5", not as a calibration. Re-derive: s459 pd-dens
 * `replay/labeldens.py` over `org/fs-volume-servings.psv`.
 *
 * WHY THE LAST SLOT. Like the slices above it tests only a name that is
 * otherwise `solid`, so only `solid` -> `paste` can move and NO NUMBER moves;
 * these names join the `paste` class and are not separately countable by class.
 *
 * THE EXCLUDE LIST is the census, not a guess. The tokens are flavour words on
 * snacks (`Cool Ranch`, Pringles `Dill Pickle & Ranch`, veggie straws), names
 * on dry mixes and seasonings, and components of dishes (`Pesto Ravioli`,
 * `French Dip`, `Veggies & Dip`). The `& ranch` / `and ranch` arm reads the
 * flavour-pair shape; `ranch dip` / `ranch dressing` keep the class. The
 * `with` / `au` arm reads the condiment as an ACCOMPANIMENT (`Olives with
 * Pesto`, `Saumon au pesto`); the token before the connector keeps the class.
 * Every exclusion only returns a name to its BASE class, so widening this list
 * cannot move a bill; narrowing it can.
 *
 * OUT, with numbers: `gravy` (24% of the 274 OFF gravy names that would move
 * carry > 35 g carbs / 100 g: Bisto-style granules named only `Gravy`; 0
 * organic volume lines), `salsa` (pinned solid by the Spanish slice's census,
 * 11% false), `queso` (crumbling cheese, 0.55 g/ml), `caesar` and `blue
 * cheese` (salads and crumbles; their dressings already say `dressing`).
 *
 * THE CENSUS (2026-11-15; base vs this change over names classified by
 * `resolveVolumeGrams()`; distinct names): OffFood 2,278 of 46,392 move;
 * FatSecretFood 96 of 20,377 (0 false by name); FdcFood 1; MappingEventLog
 * foodName 38 of 7,165 (all condiments); coverage corpus 26 of 4,102. Every
 * move is solid -> paste. FALSE RATE, OFF, graded by name and panel
 * (REASONING): a held-out md5 sample of 200 movers reads 17 not-a-condiment
 * (7 flavour-named snacks, 1 dry mix, 9 dishes) + 4 borderline. Re-derive:
 * s459 rf-dens `org/off-r1-holdout200.tsv`.
 *
 * KNOWN LIMITATION: the class reads the NAME, not the panel, so a snack or mix
 * whose name is only the flavour (`Basilic et Pesto` crackers) bills the paste
 * cell if a volume line ever lands on it. The cure is label volume.
 */
const CONDIMENT_TOKENS = '(?:ranch|vinaigrettes?|aiolis?|thousand island|guacamole|guac|tzatziki|baba g?h?an[ao]u(?:sh|j)|pesto|chimichurri|remoulade|tapenade|dips?)';
const CONDIMENT_RE = new RegExp('\\b' + CONDIMENT_TOKENS + '\\b', 'i');
const CONDIMENT_EXCLUDE_RE = new RegExp('\\b(?:' + [
    // Dry forms: the mix / seasoning / powder of the same name.
    'seasonings?|mix(?:es)?|powder(?:ed)?|packets?|dry|cubes?|instant|starter|blend|spices?|breading|crust',
    // Snacks flavoured with the token (Cool Ranch, Pringles Mingles, veggie straws).
    'chips?|chipsy|crisps?|crackers?|pretzels?|popcorn|puffcorn|puffs?|straws?|snacks?|twists|crunch\\w*|poppers|poppables',
    'ripples|grooves|mingles|selects|thins?|nuggets|pops|korn|corn|chickpeas|peas|nuts?|cornnuts|kernels|seeds?|almonds?|cashews?|peanuts?',
    'rice cakes?|doritos|takis|bugles|pringles?|lays|cheez[- ]?its?|sunchips|cool ranch|flamin\\W*|hint of|veggie harvest',
    // Dishes, breads and pastas that carry the condiment as a component.
    'wings?|chicken|turkey|beef|pork|lamb|steaks?|burgers?|wraps?|sandwich(?:es)?|club|italians|kofta|dogs?|pizz\\w*',
    // s459 rf-dens: dish heads the 320-name sample and the token census found leaking (a dish NAMED with the condiment).
    'poulet|pollo(?! loco)|chick|thighs?|sausages?|shrimp|prawns|tofu|rice|riced|meatballs?|quiche|cod|tilapia|fillets?|saumon|sardines?|cabillaud',
    'lasagn\\w*|shells|panini|arancini|pinsa|linguin\\w*|cappellacci|girasoli|orzo|risotto|burritos?|quesadillas?|calzones?|kebabs?',
    'croissants?|muffins?|samosas?|cr[eê]pes?|cakes?|meals?|grissini|breadsticks?|taralli\\w*|c[eé]leri|coleslaw|mushrooms|sprouts|broccoli|cauliflower|beans|florets|tri tip|jerky|curds',
    // ... and snack forms named by the flavour.
    'snaps|crispers|kettle|wavy|dippers|balls|thinables|goldfish|rings|rubs?|cones?|knorr|würzmischung',
    // The condiment as an ACCOMPANIMENT: the token after `with` / `w/` / `avec` / `au(x)` (`Olives with Pesto`, `Saumon au
    // pesto`). The token BEFORE the connector keeps the class (`Basil pesto with fresh fennel`, `Guacamole with Tomatoes`).
    '(?:with|avec|aux?)\\b.*\\b' + CONDIMENT_TOKENS, 'w/.*\\b' + CONDIMENT_TOKENS,
    'pasta|p[aâ]tes?|raviol\\w*|tortell\\w*|fus[ie]lli|tagliatell\\w*|penne\\w*|linguine|fettuccine|cavatappi|trofie|caserecce|mezzal\\w*|mezzel\\w*',
    'saccottini|spaghetti|macaroni|mac|gnocchi|noodles?|ramen|quinoa|grits|salads?|salade|bowls?|potato(?:es)?|fries|fry|tots',
    'croutons|bread|focaccia|bagels?|sourdough|flatbread|palmiers?|swirls|crumbles|toast|biscuits?|rolls?|tortillas?|tacos?',
    'tostadas?|nachos|falafel|tuna|salmon|fish|poisson|eggs?|scramble|meatloaf|pies?|bakes?|trays?|platters?|carrots|veggies|french dip',
    'cookies|fudge|chocolate|cheddar|mozzarella|feta|jack|vegetables|m[eé]lange|flavou?r(?:ed)?|style|bites|sticks|kits?',
    // Names where `ranch` is not the dressing.
    'ranchero|rancheros|torn ranch|christopher ranch|kewl ranch|niman ranch|ranch 99|99 ranch|ranch hand|(?<=(?:&|\\band)\\s)ranch(?! dip| dressing)',
].join('|') + ')\\b', 'i');

/**
 * WET FRESH DAIRY — the eighth slice (s459 DENS-2, 2026-11-15). `yogurt`,
 * `cream cheese`, `sour cream` and `ricotta` are PASTE_RE tokens, but cottage
 * cheese, skyr, quark, labneh and creme fraiche carried none, so a record
 * NAMED for them was a `solid` at the dry 0.5 g/ml: `0.5 cup cottage cheese`
 * billed 60 g on OFF `Cottage cheese` (cold, `volume_unit`), where the label
 * reads 113 g. The paste cell (250 g/cup, 125 g the half cup) is what `1 cup
 * greek yogurt` already bills.
 *
 * THIS IS NOT THE CATEGORY-DENSITY NOTE BELOW. "rice/grain/dairy stay at 0.5"
 * in `resolveVolumeGrams()` keeps `dairy` / `cheese` out of
 * DRY_GRANULE_DENSITY_CATEGORIES: a GRANULAR density must not reach a
 * high-water food, which "should use liquid/paste/label servings" (the
 * `density.ts` note). This slice is the paste route that note names, and
 * the category gate is untouched.
 *
 * THE DENSITY, MEASURED (OFF servingSize labels + FatSecretServing +
 * FdcServing volume rows, grams / millilitres, median [p25, p75]): cottage
 * 0.94 [0.94, 0.94] n=596; skyr / quark / labneh 0.96 [0.94, 1.00] n=52;
 * creme fraiche 1.00 n=9. Shredded / grated cheese reads 0.47 (n=2,007) and
 * ice cream 0.57 (n=5,192), so neither is in this class. Re-derive: s459
 * pd-cot `replay/dairydens.py`.
 *
 * WHY THE LAST SLOT. Like the slices above it tests only a name that is
 * otherwise `solid`, so only `solid` -> `paste` can move and NO NUMBER moves.
 * `cottage` is admitted only as `cottage cheese` (or `cheese, cottage` /
 * `queso cottage`): alone it names Cottage Pie, Cottage Bread, Cottage Bacon.
 *
 * THE EXCLUDE LIST returns to BASE the dishes, bakes and dry forms that carry
 * the token (pierogi, cottage-cheese-crust pizza, pancakes, bars, paneer named
 * `Indian cottage cheese`, dry-curd cottage cheese at ~0.6 g/ml) and the
 * token as an ACCOMPANIMENT (`Pancakes with cottage cheese`); the token before
 * the connector keeps the class (`Cottage Cheese with Pineapple`).
 */
const WET_DAIRY_TOKENS = '(?:cottage\\s*ch(?:ee?|er)se|cheese,?\\s*cottage|queso cottage|skyr|quark|labneh?|cr[eè]me fra[iî]che|fromage (?:frais|blanc))';
const WET_DAIRY_RE = new RegExp('\\b' + WET_DAIRY_TOKENS + '\\b', 'i');
const WET_DAIRY_EXCLUDE_RE = new RegExp('\\b(?:' + [
    // Dry and powdered forms.
    'dry|dried|freeze[- ]dried|powder(?:ed)?|mix(?:es)?|whey|protein powder',
    // Frozen desserts read ~0.57 g/ml (ice cream labels).
    'ice ?cream|frozen|gelato',
    // Paneer is a pressed cheese, sold as `Indian cottage cheese`.
    'paneer|panir|panerir|indian|tikka',
    // Dishes and bakes that carry the token as a filling, topping or crust.
    'pierogi\\w*|perogies|erogies|dumplings?|vareniki|blintz\\w*|pancakes?|crepes?|cr[eê]pes?|pies?|crust|pizzas?|lasagn\\w*|ravioli|pasta|casserole|bake[ds]?|muffins?',
    'breads?|buns?|rolls?|bagels?|toast|crackers?|chips|cookies?|cakes?|cheesecakes?|bars?|bites|balls|sandwich(?:es)?|wraps?|meatballs?|plates?|platters?|salads?',
    'flatbreads?|sourdough|granola|snacks?|riegel|\\w*kuchen|torten?|baguels?|macaroni|teig\\w*|g[aâ]che|schogetten|potato(?:es)?|spinach|pinards|peas?|pressed|p[aâ]te ferme',
    // The token as an accompaniment: AFTER `with` / `w/` / `avec` / `au(x)`.
    '(?:with|avec|aux?)\\b.*\\b' + WET_DAIRY_TOKENS, 'w/.*\\b' + WET_DAIRY_TOKENS,
].join('|') + ')\\b', 'i');

/**
 * DRINKS NAMED WITHOUT A DRINK WORD — the ninth slice (s481 DENSITY-DRINKS,
 * 2026-12-05). BEVERAGE_RE reaches a drink named AS one (`Green Tea`, `Pale
 * Ale`, `Sports Drink`), but a record named only for its beer style, tea, brand
 * or `OJ` carried no token, so it was a `solid` at the dry 0.5 g/ml: `a pint of
 * porter` billed 236.6 g on FatSecret `Porter` (a pint is 473 ml), `1 c. oj`
 * 120 g on OFF `oj`, `a cup of earl grey` 120 g on OFF `Earl Grey`.
 *
 * ONE NUMBER, THE LIQUID CELL. Juice reads ~1.04 g/ml, beer ~1.01, sports
 * drinks ~1.02, tea 1.00; every one joins `beverage`, which bills the liquid
 * cell (1 g/ml, 240 g a cup) cell for cell. The 1-4% above 1.0 is a NUMBER
 * change, and the module header's rule stands: that is a separate PR.
 *
 * WHY THE LAST SLOT. Like the slices above it tests only a name that is
 * otherwise `solid`, so only `solid` -> `beverage` can move and NO NUMBER moves.
 *
 * WHY THESE TOKENS AND NOT OTHERS (the census, CENSUS_DRINKS below). Word-bounded
 * and checked against OffFood / FdcFood / FatSecretFood / MappingEventLog names:
 *   - `weizen` alone is German for WHEAT (flour, bread, tortillas): only the beer
 *     compounds `hefeweizen` / `weizenbier` / `weissbier` / `witbier` are in.
 *   - `monster` names cookies, crisps and trail mix: only `monster energy`.
 *   - `punch`, `electrolyte(s)`, `hibiscus`, `decaf` are OUT: flavour words on
 *     chews, pops and preserves, or powders and instant coffee by name.
 *   - `red bull` is OUT: `mapping/__tests__/volume-density-convergence.test.ts`
 *     pins it `solid` as the witness of the open ml/floz convergence item; it
 *     leaves with that item, not here.
 *   - `matcha` is OUT: the record a `cup of matcha` lands on is a powder
 *     (315 kcal/100 g); 1 g/ml would bill it 2x WORSE.
 *
 * THE EXCLUDE LIST returns to BASE the powders, mixes and dishes that carry a
 * token (`Gatorade Protein Bar`, `Guinness Chocolate Truffles`, `Porter Cake`,
 * `Earl Grey Shortbread`, `Celsius On-the-Go Powder`, `Porterhouse`). Every
 * exclusion only returns a name to its base class, so widening it cannot move a
 * bill; narrowing it can. The powder / mix arm is checked FIRST in the
 * alternation because it is the trap this slice exists beside (`tea powder`,
 * `drink mix` stay powders here; note BEVERAGE_RE's own `teas?` / `drinks?`
 * tokens carry no such exclusion today, and changing that moves live bills
 * DOWN, so it is not bundled).
 *
 * KNOWN LIMITATION: the class reads the NAME, not the panel. The cure is label
 * volume, not this slice.
 */
const DRINK_NAME_RE = /\b(?:oj|earl gr[ae]y|guinness|porters?|hefe[- ]?weizen|weizenbier|wei(?:ss|ß)bier|witbier|ipas?|cervezas?|gatorades?|gatorlyte|powerade|body ?armou?r|celsius|monster energy)\b/i;
const DRINK_NAME_EXCLUDE_RE = new RegExp('\\b(?:' + [
    // Powders and mixes first: the same name on the dry form.
    'powder(?:ed)?|mix(?:es)?|packets?|sticks?|on[- ]the[- ]go|instant|matcha|whey|wpi|isolate',
    // Snacks, sweets and bakes that carry the token as a flavour.
    'bars?|barres?|chews?|gumm(?:y|ies)|cand(?:y|ies)|chocolat(?:e|es)?|truffles?|fudge|ice ?cream|glaces?|frost(?:ie|y)|pops?|popsicles?|preserves?|jam|marmalade|mini pints',
    'cakes?|cheesecakes?|cupcakes?|cookies?|shortbread|biscuits?|brownies?|muffins?|scones?|donuts?|doughnuts?|macarons?|swiss rolls?|cr[eè]me br[uû]l[eé]e|desserts?',
    'bread|loaf|chips|crisps|crackers?|pretzels?|popcorn|nuts?|chickpeas|beans|granola|bites',
    // Dishes, meats and cheeses named with the drink as an ingredient.
    'cheese|cheddar|brats?|bratwursts?|sausages?|burgers?|steaks?|beef|pork|(?<!church[\'’]s )chicken|stew|pie|chili(?![\'’]s)|macaroni|tortillas?|seasoning|seasoned|marinade|rubs?|glaze[d]?|mustard|batter(?:ed)?|fish|porter road',
    // Dishes the census does not hold yet but a live FatSecret or AI-minted record can: a Spanish dish cooked in beer
    // (`pollo a la cerveza`), braises, rings, wings, jerky, soft sweets, and an oven temperature (`bake at 180 celsius`).
    'a la cervezas?|braised|marinated|ribs?|shanks?|lamb|onion rings?|wings?|jerky|gingerbread|madeleines?|mochi|gelato|panna cotta|puddings?|tiramisu|toast|bagels?|pickles?|mussels?|senf|brezel|porter house|\\d+ ?°? ?celsius',
].join('|') + ')\\b', 'i');

/**
 * Light dry solids (s457 S1). A record name with no liquid/paste/beverage/category
 * token otherwise bills 240 x 0.5 = 120 g a cup, which is 3-12x too heavy for a
 * cup of dry cereal or popcorn. Per-class density (g/ml, so g per 240 ml cup):
 *
 *   cereal 0.15 (36 g/cup)  — FatSecretServing Cheerios 30, Corn Flakes 28,
 *                             Rice Krispies 26 g/cup; OFF cup-label median 40 g
 *                             over 2,497 names.
 *   puffed 0.04 (9.6 g/cup) — FDC 173141 popcorn 7.9 g/cup, FatSecret Puffed
 *                             Rice 14 g/cup.
 *
 * WHY THIS RUNS FIRST: the liquid/paste tests are substring tests, and `butter`,
 * `honey` and `oil` put "Movie Theater Butter Popcorn", "Honey Nut Cheerios" and
 * "Popcorn, oil-popped" on PASTE (250 g/cup). The class test claims the name
 * before they can (hence the `!lightClass &&` on every pour/paste flag below).
 * Label rungs (label_unit_match, off_label_volume, fs_label_volume*,
 * fdc_label_volume) precede this constant and are untouched.
 *
 * Both regexes are paired with an EXCLUDE list so that cooked, sweetened,
 * coated, bar/granola and dish names stay on the old default.
 */
export type LightSolidClass = 'cereal' | 'puffed';
export const LIGHT_SOLID_DENSITY_GML: Readonly<Record<LightSolidClass, number>> = { cereal: 0.15, puffed: 0.04 };
const CEREAL_RE = /\b(?:cereals?|cheerios|(?:corn|bran|frosted|wheat|multi[- ]?grain|whole[- ]grain|honey) ?flakes|krispies|chex|kix|crispy rice|crisp rice)\b/i;
const CEREAL_EXCLUDE_RE = /\b(?:bars?|treats?|cookies?|cakes?|muffins?|ice cream|yogh?urts?|parfaits?|milk|smoothies?|shakes?|drinks?|powder|whey|mix|granola|muesli|oats|oat bran|oatmeal|porridge|hot|cooked|prepared|cream of|creamy|cracked|farina|grits|malt[- ]o[- ]meal|raisin bran|all[- ]?bran|bran buds|fiber one|grape[- ]?nuts|nuggets|mini[- ]?wheats|shredded wheat|squares|clusters|bites|baby|infant|toddler|gerber|single grain|\d[- ]?grain|millet|superseed|bear naked|crumbs|coating|breading|egg whites?|chivda|crackers?|barras?|barritas?|isolate|kind|dark chocolate|galletas?|biscuits?|instant|crema|spread|salad|chicken|noodles|nestum)\b/i;

const PUFFED_RE = /\b(?:pop(?:ped)?corn|kettle corn|boom chicka pop|skinny ?pop|smartfood|puffed (?:rice|wheat|corn|millet|kamut|quinoa|amaranth))\b/i;
const PUFFED_EXCLUDE_RE = /\b(?:kernels?|unpopped|yellow|white popcorn|microwave|popcorn (?:oil|salt|seasoning|butter|topping|rice|cornmeal)|coated|chicken|shrimp|fish|jelly beans?|cand(?:y|ies)|caramel|toffee|candied|chocolate|drizzled?|clusters|cracker jack|balls?|bars?|cakes?|crackers?|chips|ice cream|gumm(?:y|ies)|seeds?|gourmet|premium|munch|pressed|partially|peanuts?|mix|factory|sweetened|honey|frosted|chick'?n|bites|nuggets|cauliflower|bucket|kit|mushroom|tins?|syrup|patty|burgers?|coating|cracklins|pork|squid|slim jim|poppycock|carm[ae]l|glazed|pecans?|jelly|belly|gummi|whey)\b/i;

export function lightSolidClass(name: string): LightSolidClass | null {
    if (PUFFED_RE.test(name) && !PUFFED_EXCLUDE_RE.test(name)) return 'puffed';
    if (CEREAL_RE.test(name) && !CEREAL_EXCLUDE_RE.test(name)) return 'cereal';
    return null;
}

/**
 * `beverage` bills exactly what `liquid` bills — see BEVERAGE_RE. It is a
 * separate member so the two vocabularies stay independently countable, not
 * because it is worth a different g/ml.
 */
export type VolumeClass = 'liquid' | 'beverage' | 'paste' | 'solid';

export interface VolumeGrams {
    /** Grams for one of each supported volume unit. */
    perUnit: Record<string, number>;
    /** Which branch decided it — logged, so a wrong bill is traceable to a rule. */
    volumeClass: VolumeClass;
    /** g/ml actually used for solids (light class, category density, or the 0.5 default). */
    solidDensity: number;
    /** S1: the light-solid class that set solidDensity, or null. */
    lightClass: LightSolidClass | null;
}

/**
 * Resolve grams-per-volume-unit for a food, by NAME.
 *
 * `names` are tried in order and the FIRST NON-EMPTY one classifies; the rest
 * are fallbacks for an unnamed record, not additional evidence. Callers pass
 * the matched candidate's name first because that is what the OFF path
 * classifies on (`isLiquid`/`isPaste` in `buildOffResult()` test
 * `candidate.name` alone).
 *
 * KNOWN DIVERGENCE, not closed here: `buildFdcResult()` tests the query name
 * TOO (`RE.test(candidate.name) || RE.test(parsed?.name || '')`), so the three
 * cascades disagree about whether what the USER typed may classify the food.
 * It matters — `1 tbsp peanut butter` matching a record named "Skippy Creamy"
 * has no paste token in the candidate name and bills the dry-goods 7.5g.
 * Widening this to consider every name is a BEHAVIOUR change that moves grams,
 * so it needs its own winner-gate run; it is deliberately not bundled with the
 * de-duplication.
 */
export function resolveVolumeGrams(...names: Array<string | null | undefined>): VolumeGrams {
    const name = names.find(n => n && n.trim().length > 0)?.trim() ?? '';

    const lightClass = lightSolidClass(name);
    const isLiquid = !lightClass && LIQUID_RE.test(name);
    const isPaste = !lightClass && !isLiquid && PASTE_RE.test(name);
    // Checked LAST, so this tier can only ever claim a name that would otherwise
    // be a `solid`. That ordering is the whole blast-radius argument for B1b —
    // see BEVERAGE_RE. `Port Wine Cheese Spread` is the case it protects: it
    // carries a beverage token and is a spread.
    const isBeverage = !lightClass && !isLiquid && !isPaste && (BEVERAGE_RE.test(name) || (POUR_EXTRA_RE.test(name) && !POUR_EXTRA_EXCLUDE_RE.test(name)) || (SOUP_RE.test(name) && !SOUP_EXCLUDE_RE.test(name)));
    // Spanish-named record slices, LAST and head-anchored — see ES_PASTE_RE.
    const isEsPaste = !lightClass && !isLiquid && !isPaste && !isBeverage && ES_PASTE_RE.test(name) && !ES_EXCLUDE_RE.test(name);
    const isEsPour = !lightClass && !isLiquid && !isPaste && !isBeverage && !isEsPaste && ES_POUR_RE.test(name) && !ES_EXCLUDE_RE.test(name);
    // Dressings, dips and condiment spreads, LAST — see CONDIMENT_RE.
    const isCondiment = !lightClass && !isLiquid && !isPaste && !isBeverage && !isEsPaste && !isEsPour
        && CONDIMENT_RE.test(name) && !CONDIMENT_EXCLUDE_RE.test(name);
    // Wet fresh dairy (cottage cheese, skyr, quark, labneh), LAST — see WET_DAIRY_RE.
    const isWetDairy = !lightClass && !isLiquid && !isPaste && !isBeverage && !isEsPaste && !isEsPour && !isCondiment
        && WET_DAIRY_RE.test(name) && !WET_DAIRY_EXCLUDE_RE.test(name);
    const isPasteLike = isPaste || isEsPaste || isCondiment || isWetDairy;
    // Drinks named without a drink word (beer styles, tea names, sports-drink brands, `OJ`), LAST — see DRINK_NAME_RE.
    const isNamedDrink = !lightClass && !isLiquid && !isPaste && !isBeverage && !isEsPaste && !isEsPour && !isCondiment && !isWetDairy
        && DRINK_NAME_RE.test(name) && !DRINK_NAME_EXCLUDE_RE.test(name);
    /** Pours at ~1 g/ml, by any vocabulary. */
    const isPourable = isLiquid || isBeverage || isEsPour || isNamedDrink;

    // Dry-solid density: prefer the food's category density (sugar 0.85, flour
    // 0.53, oats 0.36 …) over a flat 0.5, which under-weighted DENSE solids by
    // ~40% — granulated sugar billed 2.5 g/tsp instead of ~4.25 g (n-serv-14).
    //
    // ONLY for unambiguous dry-granular categories. rice/grain/dairy stay at 0.5
    // on purpose: overriding them overshoots COOKED servings and trips the
    // serving bands (n-serv-01/03/04). That restriction is load-bearing, not
    // conservatism — do not widen it without re-running those cases.
    let solidDensity = 0.5;
    const category = inferCategoryFromName(name);
    if (lightClass) {
        solidDensity = LIGHT_SOLID_DENSITY_GML[lightClass];
    } else if (category && DRY_GRANULE_DENSITY_CATEGORIES.has(category)) {
        const catDensity = categoryDensity(category);
        if (catDensity && catDensity > 0) solidDensity = catDensity;
    }

    const cupG = isPourable ? 240 : isPasteLike ? 250 : 240 * solidDensity;
    const tbspG = isPourable ? 15 : isPasteLike ? 16 : 15 * solidDensity;
    const tspG = isPourable ? 5 : isPasteLike ? 5.3 : 5 * solidDensity;
    const mlG = isPourable ? 1 : isPasteLike ? 1 : solidDensity;
    const flozG = isPourable ? 30 : isPasteLike ? 30 : 30 * solidDensity;

    return {
        perUnit: {
            'cup': cupG, 'cups': cupG,
            'tbsp': tbspG, 'tablespoon': tbspG, 'tablespoons': tbspG,
            'tsp': tspG, 'teaspoon': tspG, 'teaspoons': tspG,
            'ml': mlG, 'milliliter': mlG, 'milliliters': mlG,
            'floz': flozG, 'fl oz': flozG,
            // Large volume units (lane B1b): the ml cell scaled by the unit's
            // millilitres, so each class bills them the way it bills `ml` and
            // `floz` — liquid 1 g/ml, paste 1 g/ml, solid at `solidDensity`.
            // (`cup`/`tbsp`/`tsp` carry a paste cell ~4% above 1 g/ml; the
            // absolute-volume family here follows `ml`, not that.) The
            // millilitres are read off `VOLUME_UNIT_ML` so the number lives once.
            'l': VOLUME_UNIT_ML['l'] * mlG,
            'liter': VOLUME_UNIT_ML['liter'] * mlG, 'liters': VOLUME_UNIT_ML['liters'] * mlG,
            'litre': VOLUME_UNIT_ML['litre'] * mlG, 'litres': VOLUME_UNIT_ML['litres'] * mlG,
            'pint': VOLUME_UNIT_ML['pint'] * mlG, 'pints': VOLUME_UNIT_ML['pints'] * mlG,
            'quart': VOLUME_UNIT_ML['quart'] * mlG, 'quarts': VOLUME_UNIT_ML['quarts'] * mlG,
            'gallon': VOLUME_UNIT_ML['gallon'] * mlG, 'gallons': VOLUME_UNIT_ML['gallons'] * mlG,
            // Micro-volume spice measures: absolute, not density-scaled. A pinch
            // of anything is a pinch.
            'dash': 0.6, 'dashes': 0.6,
            'pinch': 0.3, 'pinches': 0.3,
        },
        volumeClass: isLiquid ? 'liquid' : (isBeverage || isEsPour || isNamedDrink) ? 'beverage' : isPasteLike ? 'paste' : 'solid',
        solidDensity,
        lightClass,
    };
}

/**
 * This module's per-unit grams, restricted to the spellings ONE caller accepts.
 *
 * Key sets stay per-caller on purpose and are NOT part of the rule this module
 * owns — see §"WHAT THE CALLERS STILL OWN" in the header. Callers merge their
 * own extra units (FDC's spray/drop micro-measures) over the result.
 *
 * A spelling this module carries no value for is DROPPED rather than written as
 * `undefined`, because every caller gates its branch on `map[unit]` being
 * truthy and an explicit `undefined` would read as absent anyway — dropping it
 * keeps `Object.keys()` an honest statement of what the caller accepts.
 */
export function pickVolumeUnits(
    perUnit: Record<string, number>,
    accepted: readonly string[],
): Record<string, number> {
    const picked: Record<string, number> = {};
    for (const spelling of accepted) {
        const grams = perUnit[spelling];
        if (grams != null) picked[spelling] = grams;
    }
    return picked;
}

/** Grams for `qty` of `unit`, or null when the unit is not a volume unit. */
export function volumeToGrams(
    qty: number,
    unit: string | null | undefined,
    ...names: Array<string | null | undefined>
): { grams: number; volumeClass: VolumeClass } | null {
    if (!unit) return null;
    const resolved = resolveVolumeGrams(...names);
    const perUnit = resolved.perUnit[unit.toLowerCase()];
    if (perUnit == null) return null;
    return { grams: qty * perUnit, volumeClass: resolved.volumeClass };
}

/**
 * A RECORD WHOSE BRAND IS THE ONLY DRINK WORD (s481 PINT-FS-DENSITY, 2026-12-06).
 *
 * FatSecret stores the brand apart from the food name, so a branded drink can
 * reach `resolveVolumeGrams()` as a one-word name with no class token at all:
 * it is a `solid` at the dry 0.5 g/ml and every volume unit bills half. Measured
 * live on deploy 71 (build PQaHo_W_dEeb5NNpI7J_a, nosave + nocache): `a pint of
 * guinness` lands on `fs_865787`, whose one-word name carries no class token, and bills
 * 236.6 g, `2 pints` 473.2 g, `12 fl oz` 180 g, `330 ml` 165 g, `a cup` 120 g,
 * `a quart` 473.2 g, `a gallon` 1,892.7 g; each is 0.5 g/ml. The query name
 * cannot rescue it: `names` after the first are fallbacks for an EMPTY name.
 *
 * ONLY BRANDS THAT MAKE DRINKS, and only for a name that is otherwise `solid`
 * (a light solid stays light: its token is in DRINK_NAME_EXCLUDE_RE or wins the
 * light test first), so the one transition is `solid` -> `beverage` and NO
 * NUMBER moves (the module header's rule). The brand must be one of
 * DRINK_BRAND_RE's makers; a style word (`porter`, `ipa`, `cerveza`) or a
 * drink word in a chain's name (`... Ale House`, `... Coffee`, `... Smoothie
 * Cafe`) is NOT a brand test here: on FatSecretFood that wider arm moved 171
 * records, and the 91 beyond this list include pot stickers, prime rib, bagels,
 * sandwiches and cookies sold under those chains (graded 2026-12-06).
 * DRINK_NAME_EXCLUDE_RE runs on brand + name, so the maker's bars, powders and
 * mixes stay solid (16 such FatSecretFood records, all kept).
 *
 * Census over the 24,162 FatSecretFood rows (box, read-only, 2026-12-06): 99
 * move, every one a drink by name; 0 of them carry a fs_volume_density event
 * in MappingEventLog today, because a cup or pint of a branded drink mostly
 * lands on a record nobody has persisted yet (fs_865787 is one).
 */
const DRINK_BRAND_RE = /\b(?:guinness|gatorades?|gatorlyte|powerade|body ?armou?r|celsius|monster (?:energy|beverage))\b/i;

/** `resolveVolumeGrams()` for a RECORD, whose brand may be its only drink word. */
export function resolveRecordVolumeGrams(
    brandName: string | null | undefined,
    ...names: Array<string | null | undefined>
): VolumeGrams {
    const base = resolveVolumeGrams(...names);
    const brand = brandName?.trim() ?? '';
    if (base.volumeClass !== 'solid' || !DRINK_BRAND_RE.test(brand)) return base;
    const name = names.find(n => n && n.trim().length > 0)?.trim() ?? '';
    const branded = `${brand} ${name}`;
    if (DRINK_NAME_EXCLUDE_RE.test(branded)) return base;
    const resolved = resolveVolumeGrams(branded);
    return resolved.volumeClass === 'beverage' ? resolved : base;
}

/** `volumeToGrams()` for a RECORD: the brand joins the class test (see resolveRecordVolumeGrams). */
export function recordVolumeToGrams(
    qty: number,
    unit: string | null | undefined,
    brandName: string | null | undefined,
    ...names: Array<string | null | undefined>
): { grams: number; volumeClass: VolumeClass } | null {
    if (!unit) return null;
    const resolved = resolveRecordVolumeGrams(brandName, ...names);
    const perUnit = resolved.perUnit[unit.toLowerCase()];
    if (perUnit == null) return null;
    return { grams: qty * perUnit, volumeClass: resolved.volumeClass };
}
