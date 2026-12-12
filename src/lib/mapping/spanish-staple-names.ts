import { foldSpanishDiminutives } from './spanish-detect';

/**
 * Spanish staple names -> their English form, before retrieval, the cache keys and the LLM stages
 * (s459 ES-BARE-STAPLE; MEDIA-LUNA is one member).
 *
 * MECHANISM. Retrieval is name-based against a corpus indexed in English, and the US OFF ingest
 * carries Spanish product names. A Spanish staple that reaches retrieval UNTRANSLATED therefore wins
 * a same-named branded record instead of the food:
 *   media luna  -> OFF "Luna" (a LUNA bar, 48 g / 188 kcal); the whole pool is Luna products
 *   sal         -> OFF "Manteiga com Sal" (salted butter, 74 kcal)
 *   cafe        -> OFF "Cafe" (462 kcal/100 g)
 *   cerveza     -> OFF "Cerveza" (8.5 kcal/100 g, 30 kcal a can)
 *   vino tinto  -> OFF "Spanish Style Chorizo al Vino Tinto" (379 kcal)
 * It reaches retrieval untranslated by two routes, and the normalize LLM cannot close either:
 *   1. isSpanishLine() is FALSE, so the line never gets the Spanish prompt: `media luna` (a WEAK
 *      marker and a noun outside its lexicon), bare SHARED nouns `sal` / `cafe` (deliberately never
 *      Spanish alone: they are English menu words), `vino tinto` (no marker). The English prompt keeps
 *      the name (AiNormalizeCache `media luna` -> `media luna`) or the gate skips the model because
 *      the quick gather found the same-named record.
 *   2. isSpanishLine() is TRUE and the Spanish prompt still keeps the Spanish noun as
 *      `normalized_name` (AiNormalizeCache `ES:cerveza` -> `cerveza`, `ES:una cerveza` -> `cerveza`).
 * So this is deterministic, like rewriteRegionalDishWords(): a closed table, applied at that function's
 * seats (preflight parsed.name, normalizeIngredientName(), the normalize and simplify LLM inputs) plus
 * baseName in mapIngredientWithFallback() (the segmenter's normalizedForm). It MOVES keys (FoodMapping
 * and AiNormalizeCache `media luna` -> `croissant`) and needs no RULES_VERSION bump: nothing stale sits
 * at a new key (the C70 row 4 precedent in validated-mapping-helpers.ts).
 *
 * TWO TIERS, both accent-folded and case-insensitive:
 *   - WHOLE NAMES: rewritten only when the whole name is the word, optionally after one Spanish
 *     article (`una cerveza` -> `beer`). `sal`, `cafe`, `vino` are also English menu words, so a
 *     longer name (`cafe latte`, `chorizo al vino tinto`) is never touched. `cafe con leche` is its own
 *     member and maps to itself: the entry only folds the accent and drops the article (s473 S2).
 *   - PHRASES: `media luna` / `medialuna` and plurals have no English reading at all, so they are
 *     rewritten wherever they stand (`media luna de chocolate` -> `croissant de chocolate`); a
 *     leading article before one is dropped. detectBrandInQuery() scans the line through
 *     maskSpanishStaplePhrases(), so `luna` inside the phrase is not the Luna Bar brand; `luna bar`,
 *     `luna protein bar` and bare `luna` contain no phrase and keep the brand.
 *     Known residual (s459 rf-staple): a longer name becomes code-mixed (`media luna de jamon y queso`
 *     -> `croissant de jamon y queso`) and the English normalize keeps it, so it can still miss the
 *     ham-and-cheese croissant; on the route it was a Luna bar before (measured), so it is not worse.
 *
 * s473 S2 COMPOSITE: four whole composite names. Live (deploy 60, cold) the Spanish normalize keeps each as typed or cuts it
 * to its dish word, and the served record is another food: `arroz con frijoles` -> rice pudding, `medio pan de elote` -> a corn
 * sauce, `una torta de jamon` -> a plain roll (`torta`), `un cafe con leche` -> a 50 g restaurant record (the article moves the
 * normalize key; plain `cafe con leche` is right). Their English names, probed cold: rice and beans 120 g / 190 kcal,
 * cornbread 113 g / 410 kcal, ham sandwich 100 g / 377 kcal. NOT here: `pan con mantequilla` and `cereal con leche` (one English
 * item is wrong: `bread with butter` -> a buttered-top bread 14 g; two foods need the segmenter, not this table).
 * s475 S2f DISH NAMES: two whole dish names, the same route (an `ES:` row keeps the name), each served another food on
 * deploy 61: `dos enchiladas de pollo` -> a chicken consomme 100 g / 25 kcal, `2 huevos revueltos` -> an AI-generated
 * "Huevos Revueltos" 300 g / 456 kcal. English, live: FoodMapping `chicken enchilada` -> OFF Morrisons "Chicken Enchiladas"
 * (152 kcal/100 g), `egg scrambled` -> a whole scrambled egg, 122 g / 202 kcal for two.
 * s476 S2 USAGE: Diego's usage calls (2026-12-01): bare `platano` is a banana (not a plantain), `sopa de arroz` is Mexican
 * rice (the side dish, not a rice soup). Deploy 62 served each another food: `platano` -> a FatSecret plantain record, 148 g,
 * `sopa de arroz` -> OFF "Arroz sopa mani" (a canned peanut-rice drink) 360 g / 230 kcal. English, live: FoodMapping `banana`
 * -> FDC "Bananas, raw" (89 kcal/100 g, 118 g / 105 kcal), `mexican rice` -> a FatSecret Mexican rice
 * record (a cup 243 g). Whole names only, so `platano macho`, `platanos fritos` and `sopa de fideo` keep theirs (`licuado de platano` is its
 * own member since s483).
 * s479 CALDO-CUP: `caldo de pollo` -> `chicken soup` (Diego 2026-12-01: the soup dish, a cup about 75 kcal), with its plain twin
 * `sopa de pollo`. Live before (deploy 64, 2026-12-02, cold): `una taza de caldo de pollo` -> OFF Campbell's "Caldo De Pollo" (a
 * broth) 240 g / 8 kcal, `una taza de sopa de pollo` -> OFF Maggi's dry noodle pack 120 g / 420 kcal. The entry was dropped
 * before deploy 63 because `chicken soup` then won OFF Lew's & Son (a cup 232 kcal); SOUP_DISH_QUERY in simple-rerank.ts owns why, and
 * the fix. Bare `caldo`, `consome de pollo` and `un plato de caldo de pollo` (`plato` is no unit) keep theirs.
 * Known residual: the parser strips every unit, so `un sobre de sopa de pollo` (a dry packet, 41 g / 144 kcal) becomes a packet of the
 * served soup (English twin 85 g / 26 kcal). No such line has been logged.
 * Never `licuado de platano` -> `banana smoothie`: the one English record, OFF "Banana Smoothie", carries a protein-shake panel
 * (1.35 g carbs, 7.5 g protein per 100 g), so a licuado would bill 2.7 g of carbs. s483 maps it to `banana milk` (below).
 * s481 ES-ANSWER: SEAT 2, the whole-name tier read on the normalize model's ANSWER (rewriteSpanishStapleAnswer()). The seats
 * above read what the user typed, so a wrapper the parser does not strip hides a member: `un plato de caldo de pollo`
 * (`plato` is no unit and no article) reaches the Spanish normalize whole, the model answers `caldo de pollo` (AiNormalizeCache
 * `ES:un plato de caldo de pollo`, 2026-11-09), and that answer went to retrieval untranslated: Campbell's "Caldo De Pollo" (a
 * broth) 240 g / 8 kcal on deploy 67. Same shape as the zero-calorie seat 2 (`un vaso de agua` -> `agua`). The answer is
 * rewritten only when it IS a member (whole name, one optional article) and the user's own line holds that member's words,
 * so a model translation INTO a member the user never typed is left alone. Two members join with it, each the served record
 * on deploy 67 against its English twin probed cold the same day: `quesadilla de queso` (OFF "Queso Quesadilla", a cheese,
 * 28 g / 100 kcal; `cheese quesadilla` 167 g / 540 kcal) and `enchiladas rojas` (StarLite plant-based "Chick'n" enchiladas
 * 55.5 g / 79 kcal; `red enchiladas` 128 g / 230 kcal). `una orden de enchiladas rojas` reaches its member only through seat 2.
 * NOT here (s481): `champurrado` (no English name; `chocolate atole` is a dry mix on the 100 g floor). `caldo de res` (`beef
 * vegetable soup` is 21 kcal/100 g, under a soup's band) and `licuado de platano` joined in s483 ES-DISH (below).
 * s483 ES-DISH: four more members, the same route (the Spanish normalize keeps the name or answers a word that floors).
 * Deploy 76 (2026-12-07), each line's served record against its English twin replayed offline on frozen pools (Mac, pin
 * 9562780e, read-only): `frijoles` -> `pinto beans` (the model's `beans` is OFF "Beans" on the 100 g floor; `pinto beans`
 * bills a real serving, and its warm key `bean pinto` is FDC 175200, cooked), `pozole rojo` -> `pozole` (La Costena "Pozole
 * Rojo" bills its 100 g label serving; `pozole` is a bowl, 245 g), `caldo de res` -> `mexican beef soup` (a Knorr bouillon,
 * 60 g / 9 kcal; the twin is a served-soup record, id in the table), `licuado de platano` -> `banana milk` (a plantain product on the floor;
 * the twin is a banana milk drink, 240 g / 137 kcal; `banana smoothie` stays refused, above). Through seat 2 they also catch
 * `un plato de pozole rojo` and `una taza de frijoles de la olla` (the model answers `frijoles`). Three more from a 40-line
 * sweep of everyday Mexican home lines, each served another food today: `tostada(s) de pollo` -> `chicken tostada(s)` (OFF
 * "Pollo", plain chicken), `tacos de barbacoa` -> `barbacoa tacos` (the meat on the 100 g floor). NOT here: `enchiladas
 * verdes` (`green enchiladas` wins a frozen entree whose label serving is two enchiladas, 210 g, so `dos enchiladas verdes`
 * would bill four, 420 g / 920 kcal: a per-enchilada record first), `atole de avena` (dry oats today, but `oatmeal` in any
 * English target is rewritten to dry `rolled oats` by normalization-rules.ts when the model is skipped: a cooked-oats row),
 * `champurrado`
 * (no twin bills both a cup and a bare line: s483 ES-DISH-2 below), `avena` (`un tazon de avena` reaches the
 * model whole and it answers English `oats`: a vessel-unit and cooked-state row, not a name).
 * s483 ES-DISH-2: 28 more whole names, the same two seats, from 66 everyday Mexican home lines (the ES-DISH next batch and 60 new
 * breakfast, comida, cena and antojito lines, plus two lines the lead probed live). Each line's served record, replayed offline on
 * frozen pools (Mac, pins db9c5e93, 660f55ed and 7e274518, read-only), is another food, a 100 g floor or nothing, and its English twin bills the dish: `cafe de olla` (a dry product,
 * 429 kcal a cup; the twin is a coffee), `tostada(s) de tinga` (the `tostada de pollo` twin), `tamal(es) de rajas`, `tamal(es) de
 * dulce`, `tamal(es) verde(s)` (a 291 g tray; the plural, not a tamale), `huevos a la mexicana` (OFF "Mexicanas" on the floor; the `huevos revueltos` twin),
 * `huevos divorciados` (two fried eggs), `fruta picada` (ground beef), `licuado de mango` (a whole mango),
 * `tinga de pollo` (the floor), `sopa de albondigas` (the meatballs, no soup), `sopa de lentejas` (the floor), `calabacitas a la
 * mexicana` (a tortilla, 28 g), `picadillo de res` (beef fajitas), `flauta(s) de pollo` (a pack of chicken wings, up to 695 g),
 * `tostada(s) de ceviche`, `coctel de camaron` (nothing), `agua de sandia`, `nopales asados` (nothing), `pollo en salsa verde` (a tamale), `arroz con gandules` (a dry mix, id in the table: 45 g bare, a
 * plate 250 g of it; the twin is OFF "Puerto Rican Rice and Gandules", as eaten: `rice and pigeon peas` wins a 27 kcal/100 g
 * panel instead), `corona` -> `corona extra` (the
 * model answers `onion` for `una corona`, `corn tortilla` or `lime` for `la corona`, and `lime` or `beer` for a bare `corona` input in
 * 5 of 11 draws; `corona extra` skips the model and lands the beer, fs_551829, 340 g, in every draw. English `corona` and `a bottle
 * of corona` read the same member: the beer either way). Through seat 2 they also catch a vessel line whose
 * answer is a member (`un plato de sopa de lentejas` -> `sopa de lentejas`). NOT here, each measured: `champurrado` (`hot
 * chocolate` bills a cup right, 240 g / 270 kcal, but a bare `un champurrado` at its 100 g label portion, 112 kcal, under today's
 * dry mix: Diego's call), `atole de elote` (no English twin wins a drink), `sincronizada(s)` (`ham and cheese quesadilla` wins a
 * sandwich, and the plural a 1 g label serving), `enchiladas verdes` (`chicken enchiladas verdes` bills one enchilada in 1 of 3
 * draws, a 255 g package or the floor in the others), `hotcakes` (`pancakes` bills a 30-38 g pancake; also an English menu word), `albondigas en
 * chipotle` (`chipotle` is a brand to detectBrandInQuery(), on the line and on the twin), `sope(s) de chorizo` (no twin is the
 * dish: `chorizo sope` wins a chain sope with another filling, `chorizo sopes` a plain masa base billed per sope; today's sausage stays).
 * s483 ES-DISH-3: 27 more whole names, the same two seats, from 211 candidate lines (the two one-liners ES-DISH-2 queued, the
 * Spanish names an unbiased day of logging kept, the 22 no-path lines of ES-DISH-2 and about 120 new everyday Mexican names). Each
 * one's served record, live on deploy 78 (warm, 2026-12-07) and replayed offline on frozen pools (pin 4929a1ae, read-only), is a dry
 * mix, another food, a 100 g floor or nothing; its English twin, probed live cold and warm, bills the dish bare, counted and in its
 * vessel: `cafes de olla` (the dry product, 2,000 g / 6,000 kcal for two), `huevo a la mexicana` (OFF "Mexicanas"; the
 * `huevos a la mexicana` twin), `pechuga(s) asada(s)` (a chicken breast on the floor, turkey deli or nothing), `sopa de verduras` (a dry
 * soup mix), `huevo frito` and `huevo(s) estrellado(s)` (nothing cold, or the floor; the `huevos divorciados` twin),
 * `galletas de avena` (the floor for three), `arroz rojo` (red rice, the grain; the `sopa de arroz` twin), `agua de horchata` (a
 * 30 kcal/100 g drink), `papaya picada` (another food), `sopa de frijol` (a 7 kcal/100 g record), `carne de puerco en chile verde` (the
 * floor), `tostada(s) de frijoles` (a bean burrito), `ensalada de pollo` (plain chicken), `capirotada` (a dry mix, 28 g), `caldo de
 * pescado` (a ceviche), `camote(s)` (nothing, or chips), `nieve de limon` (a snow cone), `jugo verde` (a guava juice), `tacos de
 * bistec` (a ground-beef taco, or nothing), `milanesa de res` (another beef dish), `sopa de pasta` (dry instant noodles), `espagueti
 * rojo` (a 30 g record). NOT here, each measured: `tamal(es) de pollo` (golden case n-s429-03 bills
 * `dos tamales de pollo` inside its band today; every twin bills a tamal at 170-250 g, above it), `quesadillas de queso` (the warm
 * twin is a restaurant quesadilla, over twice a home one),
 * `carne molida` (the twin bills 28 g bare), `chilaquiles rojos` (the twin is a 443 kcal/100 g panel), `tacos al
 * pastor`, `tacos dorados` and `tacos de pescado` (each twin's label is several tacos, billed as one), `tacos de pollo` (counted lines
 * fall to the 100 g floor), `caldo de camaron` (a dry noodle pack, or 5 g), `te de canela` (the bare line bills 2 g), `esquites` and
 * `elote preparado` (a 571 kcal/100 g snack), `quesadilla de papa` (potato chips), `torta de milanesa` (an 83 g sandwich), `pollo con
 * mole` (today's record is the dish), `pollo rostizado`, `caldo tlalpeno` and `licuado de fresa` (right today, warm), `galleta de avena`
 * (the singular is right today; the twin is an 85 g bakery cookie), `hotcakes`, `enchiladas verdes`, `sope de chorizo`,
 * `sincronizada`, `atole de elote` and `champurrado` (no record bills the dish: a record row each).
 * s483 ES-DISH-4: 12 more whole names and one re-pointed member, the same two seats, from 190 lines (the other-number form of
 * every member that lacks one, and 168 new everyday Mexican home names). Each one's served record, live on deploy 80 (warm,
 * 2026-12-08, sent twice), is another food or a floor; its English twin, probed live three times, bills the dish bare, counted
 * and in its vessel. Plurals stay entries, never a rule: of 22 other-number forms, 6 are right today through the model
 * (`un huevo revuelto`, `dos aguas de sandia`), and a rule would also reach the forms measured out (`coronas`, `galleta de
 * avena`) and the plural twins that bill another portion (`2 ham sandwiches` 33 g, `mango smoothies` 55 g).
 * Members: `quesadillas de queso` and the re-pointed `quesadilla de queso` -> `quesadilla(s)` (a white cheese 226 g for two
 * today; `cheese quesadilla` is a restaurant record at 156 g a quesadilla, the home twin bills 113 g / 270 kcal),
 * `enchilada de pollo` (a consomme), `milanesas de res` (another beef dish), `ensaladas de pollo` (chicken sausages),
 * `licuados de platano` (banana sticks or the refused smoothie panel), `caldo de verduras` (a broth, 23 kcal), `caldo de
 * albondigas` (the meatballs, 491 kcal), `puerco en salsa verde` (the sauce alone), `mole de olla` (a mole paste, 482 kcal),
 * `ensalada de atun` (a tuna empanada), `pure de papa` (potato bread), `quesadilla de pollo` (plain chicken, 200 g), and
 * `quesadillas de pollo` (refute-esdish4: a 240 g record a quesadilla, so one and two chicken quesadillas agree at 113 g).
 * NOT here, each measured: `taco de bistec` (`steak taco` draws a 280 g record in 2 of 3), `taco de barbacoa` (`barbacoa
 * taco` draws a taco kit in 2 of 3), `tortas de jamon` (`2 ham sandwiches` bills 33 g), `licuados de mango` (right in 1 of 2
 * today; `mango smoothies` bills 55-70 g a smoothie), `aguas de horchata` (the counted twin bills the 490 ml bottle each),
 * `ensalada de papa` (`potato salad` bills 80 g bare), `higado encebollado` and `bistec encebollado` (each English twin holds
 * `and` / `with` and splits into two foods, so the one-item twin is unmeasured), `tacos de chorizo` (`1 chorizo taco` is a
 * seasoning mix), `torta de huevo` (`1 egg sandwich` reads `egg` as the unit), `tuna` (the prickly pear: an English word,
 * the fish), `durazno` (its twin `peach` bills the same 1,000 g label).
 * s483 ES-DISH-5: 25 more whole names, the same two seats, from 192 everyday Mexican home lines (the ES-DISH-4 queue and a week
 * of breakfast, comida, cena, antojo and drink lines; 17 were members already, about 100 right today). Each one's served record,
 * live on deploy 80 (warm, 2026-12-08, sent twice or more), is another food, a dry product or a floor; its English twin, probed
 * live three times, bills the dish bare, counted and in its vessel. Members: `pan de platano` (banana sticks on the floor),
 * `omelet(s)` / `omelette(s) de queso` (a cheese) and `de jamon` (a bagel sandwich, or a 28 g omelet cup), `torta(s) de pierna` (the
 * ham alone), `torta de chorizo` (the sausage), `torta(s) cubana(s)` (a black-bean dish), `elote(s) cocido(s)` (a 10 g corn piece for
 * two), `agua(s) de limon` (a cucumber agua fresca, 71 g bare), `nieves de limon` (the model's `lemon`), `cuerno(s)` (corn 250 g,
 * or cream horns), `licuado de papaya` (the fruit, or frozen smoothie fruit), `licuado(s) de manzana` (an apple on the floor, or a
 * kids' pack), `higado encebollado` (a fish soup, 500 g), `caldo de queso` (a cheese), `espagueti blanco` (dry pasta), `ensalada
 * de manzana` (apple juice). Three plurals target the SINGULAR English, as `vinos`: `roast pork sandwiches` wins the roast,
 * `apple smoothies` a kids' pack and bare `cheese omelets` bills 28 g (refute-esdish5: `unos omelets de queso`). Rough portions: a torta de pierna bills a 142 g sandwich, a torta cubana 236 g (about half a
 * Mexican torta each), espagueti blanco a 277 g plate. NOT here, each measured: `tamales de frijol` (`2 bean tamales` bills 100 g
 * for two), `tacos de frijol` (`bean tacos` 425 g a taco), `tacos de huevo` (`egg` reads as the unit), `quesadilla de flor de
 * calabaza` (the twin is the blossoms on the floor), `cocteles de camaron` (`2 mexican shrimp cocktail` 47 g each), `chocolates
 * calientes` (`hot chocolates` is a dry mix), `sopa de letras` (`alphabet soup` is dry pasta), `sopa de garbanzo` and `tortitas de
 * papa` (the twin on the 100 g floor), `lengua en salsa` (`beef tongue` 28 g), `licuado de mamey` (the twin is another smoothie),
 * `conchas` (`2 mexican sweet breads` a seasoning, 20 g), `pollo en mole` and `mole de pollo` (today's record is the dish; the twin
 * is a lighter canned mole, so a plate would bill less), `agua de jamaica` (the twin is a zero-sugar tea), `bistec encebollado`
 * (`beef steak` bills 28 g), `tortitas de carne` (the singular is right today), `jugos verdes`, `crema de elote` and `caldo tlalpeno` (near or right today), `hamburguesa`
 * (English `hamburger` itself bills 4,009 g: a record row).
 * s483 ES-DISH-6: 22 more whole names, the same two seats, from 126 everyday Mexican home lines (the ES-DISH-5 queue and about 110
 * new breakfast, comida, cena, pan dulce and drink names; one was a member already, about 60 right or near today). Each one's served
 * record, live on deploy 80 (warm, 2026-12-08), is another food, a dry product or a floor in two sends or more; its English twin,
 * probed live three times or more, bills the dish bare, counted and in its vessel. Members: `caldo(s) de gallina` (a bouillon, 100 g;
 * 20 g for two; a plate is a chicken stock), `carne en su jugo` (a beef lasagna), `sopa de coditos`, `de estrellitas`, `de conchitas` and `de
 * municiones` (dry pasta, 3-108 g, in 2 of 3 sends or more; the twin is the `sopa de fideo` record, a Mexican noodle soup: one pasta
 * soup, another shape; `sopa fria de coditos` and `sopa de coditos fria`, the cold salad, keep their name), `pescado(s) a la plancha`
 * (a 100 g record named for the griddle, 67 g for two; `un pescado a la plancha` a 10 g fish; a piece bills 57 g), `quesadilla(s) de queso oaxaca` (the cheese alone, 28 g; the
 * `quesadilla(s) de queso` twins), `empanada(s) de calabaza` (cooked squash, 28 g), `torta ahogada` (a pound cake, a plain roll or a
 * 150 g estimate), `budin de pan` (a milk bread, 57 g, in 3 of 4 sends), `licuado(s) de chocolate` (another food, 180 g),
 * `crema de calabaza` (cooked squash, 28 g), `puntas a la mexicana` (a tortilla, 28 g), `ejotes a la mexicana` (another food on the
 * 100 g floor), `tortitas de atun` (a tuna empanada in 3 of 4 sends), `natilla` (Diego's usage call: the Mexican custard; today the
 * Central American sour cream, 30 g). `licuados de chocolate`, `caldos de gallina` and `pescados a la plancha` target the singular
 * English, as `vinos`. Rough portions: a torta ahogada bills a 403 g sandwich, natilla a 244 g cup (`natillas` keeps a 125 g
 * cup); `puntas` and `ejotes` lose their tomato and onion. Left out, right today: `una tortita de atun` (a tuna cake),
 * `dos tortas ahogadas` (an estimate of the dish). NOT here, each measured: `tacos de canasta` (`steamed tacos` wins a birria
 * taco), `tacos de papa` (`potato tacos` bills 169-295 g a taco), `sopa de flor de calabaza` (`squash blossom soup` lands the
 * blossoms on the 100 g floor in 1 of 3 bare sends and in a bowl), `costillas en salsa roja` / `verde` (`pork ribs in red sauce`
 * wins a teriyaki rib), `chicharron en salsa verde` / `roja` (`pork rinds in green sauce` 14 g), `huevos en salsa verde` / `roja`
 * (`eggs in salsa verde` is the salsa, 28 g), `pollo a la crema` (`chicken in cream sauce` draws two records, and the model answers
 * the member for `una pieza de pollo a la crema`, which bills 22 g a piece), `pollo entomatado` (`chicken in tomato sauce` 14 g), `pollo encacahuatado` (the
 * model's own English bills the sauce, 14 g), `agua de pina` (`pineapple agua fresca` bills a 473 g bottle), `oreja` (`palmier`
 * bills the 100 g floor), `mollete(s)`, `mixiotes`, `guajolota`, `chicharron prensado`, `bigote`, `cocol`, `besos`, `atun a la
 * mexicana` and the atoles (no English twin is the dish: a record row each).
 * s483 PAN-DULCE-ATOLE: 23 more whole names, the same two seats: the pan dulce and atole lines ES-DISH-6 queued. Each one's
 * served record, live on deploy 80 (warm, 2026-12-08, two sends), is another food, a dry atole mix billed as the drink, or a
 * 100 g floor; its English twin, probed live three times, bills the food bare, counted and in its vessel. Atole: `atole(s)`,
 * `atole de maizena` (and `de maicena`, its other spelling), `de masa`, `de vainilla`, `de arroz` and `de elote` (a dry mix on
 * the 100 g floor, or 10-120 g of a powder, rice wafers, corn flour, an alfajor cookie or a masa) -> `atole corn meal beverage`,
 * a prepared atole: 249 g bare and counted, 498 g for two, a cup 249 g, a glass 240 g (USDA FNDDS `Atole`: a cup is 248 g). `champurrado(s)` and `atole de chocolate` (a dry mix on the 100 g floor, or
 * a chocolate cake, 60 g) -> `champurrado corn beverage`: 254 g bare and counted, 508 g for two (FNDDS `Atole de chocolate`: a
 * cup is 248 g). This lifts the earlier refusals of `champurrado` and `atole de elote` (above), measured before a prepared record
 * was found. Pan dulce: `bigote(s)`, `cocol(es)`, `ojo(s) de buey`, `oreja(s)` and `beso(s)` (strawberries, a pita, coconut,
 * cocoa, a cut of beef, a mushroom, a 6 g palmier cookie, basil, a sauce, a candy) -> `mexican sweet roll(s)`, a generic pan dulce:
 * 56 g bare, 96 g a piece when counted, 192 g for two (FNDDS `Pan Dulce, no topping`: small 56 g, medium 76 g, large 96 g).
 * `conchas` (a serving-less record on the 100 g floor for any count) -> `concha`, the record `una concha` already serves: 60 g,
 * 120 g for two. `donas` (a taco-shop salsa) -> `donuts`: 50 g bare, 100 g for two. Rough portions: a pan dulce bills 96 g a
 * piece whatever its kind (an oreja is a richer puff pastry, a cocol or an ojo de buey about the same: REASONING); the atoles
 * bill a USDA prepared atole made partly with milk (a whole-milk atole is richer: REASONING). NOT here, each measured: `concha`
 * and `una dona` (right today, 60 g and 57 g),
 * `garibaldi` (the English biscuit of that name; an English line too), `campechana` (a seafood cocktail of that name, 340 g: a
 * cook may mean either), `cuernito` (a cucumber, 200 g, today; kept out in s459: also a pasta word), `atole de avena` (the oat
 * twin's name holds `oatmeal`), `atole de fresa` and `de guayaba` (a fruit drink today), `panques` (pancakes; the singular is
 * a coin flip of two right records), `mollete(s)` (a dish), `dos teleras` (6 g on a label-piece rung: not a name) and
 * `empanada(s) dulce(s)` (a 22 g packaged one: a weight row). The concha piece seed (FLOOR_PIECE_SEEDS) stays out too: the
 * record `dos conchas` draws sits above any bread window.
 * s485 DRY-FOR-PREPARED: three more whole names, the same two seats: a drink name whose line bills the dry or solid form.
 * Live on deploy 80 (warm, 2026-12-08): `capuchino` (OFF Costa capsules, 150 g for `un capuchino`, 120 g for `1 capuchino`)
 * -> `cappuccino coffee`, an OFF bottled cappuccino: 295 g bare and for `1`, a cup 240 g (3 of 3 sends; `cappuccino`
 * alone bills 240 g bare but 15 g when counted, its sachet label). `chocolate abuelita` (a dry tablet record, 24 g bare and
 * 240 g of it for a cup) and `chocolate caliente abuelita` (OFF "Chocolate Caliente Mexicano", a coffee creamer, 15 g) -> `hot
 * chocolate`, the record the member `chocolate caliente` already serves: 100 g bare and for `1`, a cup 240 g (the only record
 * that name drew since 2026-11-09). `abuelita` is no brand to detectBrandInQuery(), so no detected brand word is dropped.
 * Rough portion: a bare hot chocolate bills 100 g (a mug holds about 240 g). Two lines move with the name (disclosed): `un sobre
 * de chocolate abuelita` (24 g of the tablet record today) reads the drink with a packet unit, and `una tableta de chocolate
 * abuelita` (the model answers the member, so seat 2 rewrites it) the drink, 100 g, for 24 g of the tablet; `tableta` and `barra`
 * stay in the parsed name, so the door itself leaves them. Known residuals (measured on the twins, 2026-12-08): the cappuccino
 * record is unsweetened (almost no sugar, more fat than a milk cappuccino); a count above one bills a piece estimate, 19.7 g
 * for `2 cappuccino coffee` and 40 g for the member line `dos chocolate caliente`, so `2 chocolate abuelita` (48 g of the
 * tablet today) bills less, and `2 capuchino` (30 g of a sachet record today) no better. NOT here, each measured: `capuchinos`
 * (`dos capuchinos` is wrong today too, the model answers `coffee`: 474 g of plain coffee; the twin's count of two bills
 * 19.7 g, so an entry would not fix it), `chocolate` (`una taza de chocolate` bills
 * 120 g of a solid chocolate, but the parser strips the cup and bare `chocolate` is the candy in both languages: a vessel row),
 * `chocolate con leche` (a milk-chocolate candy or the drink; `un chocolate con leche` bills a 33 g candy today), `nescafe
 * con leche` (`nescafe` is a detected brand that mapIngredientWithFallback() re-reads from the raw line), `avena` (weighed and
 * packet oat lines share the bare name: a vessel row) and `mexican hot chocolate` (a dry mix). `avena con leche` is an
 * s485 SPLIT-EXTRA entry below, reached only through CON_KEEP_WHOLE.
 * s485 ES-DISH-8: 17 more whole names, the same two seats: the wrong-name dishes of the 2026-12-08 home-week audit and two
 * Spanish food words that retrieval reads as other products. Each one's served record, live on deploy 80 (warm, 2026-12-08),
 * is another food or a floor; its English twin, probed live, bills the food. `dona` (`una dona`: a taco-shop salsa, 34 g, in 2
 * of 7 sends since 2026-12-07, another record in 1, else a donut 57 g) -> `donut`: 57 g bare and for `1`; this lifts the `una
 * dona` refusal above (right in most sends, not all). `dona(s) de chocolate` (OFF "Bombom de Chocolate", a 12.5 g candy whose brand field holds `dona`) ->
 * `chocolate glazed donut`: 45 g bare, 90 g for two (2 of 2); the plural takes the singular twin (`2 chocolate glazed donuts`
 * draws a 33 g mini donut), as `conchas` -> `concha`. `pastel` (OFF "Pastel azteca", a tortilla casserole, 230 g; OFF "Pastel
 * dough" 10 g for `un pedazo de pastel`, where the model answers the member) and `pasteles` (OFF "Pastel sequins", a cake
 * decoration, 8 g for two) -> `cake(s)`: the FoodMapping row at `cake`, 113 g bare, 226 g for two. `torta(s) de milanesa`
 * (OFF "Breaded toasted meat ravioli" 85 g; for two the cutlet alone, 224 g) -> `steak sandwich`: 319.5 g bare (2 of 2),
 * 639 g for two; this lifts the ES-DISH-3 refusal above (its twin then billed 83 g); `2 steak sandwiches` draws biscuit
 * sandwiches, so the plural takes the singular. `carne de puerco en salsa verde` (another meat dish, 222 g) -> `pork chile
 * verde`, the target its two siblings already have (130 g or 200 g: two records, both a pork chile verde). `ensalada verde`
 * (a salsa, 30 g, 3 of 3) -> `garden salad`: the FoodMapping row at `garden salad`, 171 g (`green salad` draws a seaweed
 * salad). `cebollita(s)` (OFF "Cebollitas", a packaged product, on the 100 g floor) -> `green onion(s)`: the FoodMapping row
 * at `green onion`, 30 g. `papa al horno` (another record on a 100 g rung, 4 sends since 2026-11-09) -> `baked potato`: 173 g
 * bare, 213 g for `1`, 426 g for two. `carne de res guisada` (OFF "Carne Seca De Res", a jerky, 90 g) -> `beef stew`: 236 g
 * (2 of 2). `gelatina de fresa` (OFF "Fresa", a strawberry drink, 240 g, 3 of 3) -> `strawberry gelatin`, the record `una
 * gelatina de fresa` already reaches: a prepared gelatin on the 100 g floor (2 of 2). `elote en vaso` (another record 30 g, or
 * OFF "Elote Style Corn" 110 g when the model answers `elote`) -> `elote style corn`: 110 g (2 of 2). `elote asado` (OFF Lay's
 * "Asado", a potato chip, 30 g: no brand is detected, the record's name matches) -> `corn on the cob`, the target `elote
 * cocido` already has: the FoodMapping row, 103 g an ear, 206 g for two; `elotes asados` (a snack today: OFF "Grilled corn
 * almond" 28 g bare, 100 g for two, or a bagged roasted-corn snack, 283 g for two) takes the singular twin, as `conchas`.
 * The cake and baked potato twins are packaged records denser than a homemade slice or a plain potato (REASONING from their
 * panels), so those lines log high. Rough portions: a torta de milanesa bills a steak
 * sandwich (the cutlet is breaded: REASONING), a cebollita 30 g, a gelatin cup 100 g, an elote en vaso 110 g (a street cup is
 * about 150-250 g, and the record is a lightly seasoned corn, so a cup with mayonnaise and cheese logs low: REASONING). A bare
 * plural bills one (`pasteles` 113 g, `tortas de milanesa` 319.5 g, `donas de chocolate` 45 g, `cebollitas` 30 g): the
 * plural-with-no-number default is Diego's open call, not this row. One line moves with the name (disclosed): `un sobre de
 * gelatina de fresa` (240 g of the strawberry drink, a packet unit) reads 10 g of the prepared gelatin (the twin `1 packet
 * strawberry gelatin`, measured): both wrong, a unit row. NOT here, each measured:
 * `torta de huevo` (`fried egg sandwich` bills 96 g, under half a torta; `1 egg sandwich` reads `egg` as the unit), `torta
 * de tamal` (`tamale sandwich` bills a bare tamale, 113 g: no record holds the bread), `bistec a la mexicana` (`mexican
 * style steak` bills a packaged marinated steak on the 100 g floor), `tacos de pescado` (`fish tacos` bills 85 g a taco only
 * because a three-piece label is billed as one taco: the ES-DISH-3 reason stands), `tacos de pastor` (the FoodMapping row at
 * `al pastor taco` is a 240 g container: 720 g for three), `chilaquiles rojos` (`red chilaquiles` bills the chip-dense panel
 * ES-DISH-3 refused, 234 g), `pambazos` (no English name is the dish; `un pambazo` bills an estimate of the dish, 200 g),
 * `sincronizadas`, `enchiladas verdes` and `tacos de papa` (refused above, not re-probed), `carne guisada` (right today: OFF
 * "Carne guisada" 113 g), `papas al horno` (right today: 170 g, 340 g for two), `ensaladas verdes` and `gelatinas de
 * fresa` (not measured).
 * s485 SPLIT-EXTRA: 8 more whole names, each a line CON_KEEP_WHOLE in src/lib/nlp/spanish-con-split.ts now keeps whole (a
 * `con` part inside the dish; Diego's daily list 85c). Today splitSpanishCon() cuts each in two before this table (live,
 * deploy 80, warm, 2026-12-08): `una taza de avena con leche` and bare `avena con leche` bill dry oats 156 g plus a 250 g milk,
 * `atole con leche` the atole plus the same 250 g milk, `un burrito de frijoles con queso` a bean burrito 167 g plus a 30 g
 * cheese (`un burrito de frijol con queso` refried beans 100 g plus the cheese). Kept whole with no entry here the line
 * still lands wrong (measured as an item, the segmenter's Spanish form): a cup of `avena con leche` an oat cookie 120 g, bare
 * `avena con leche` an oat milk 946 g, `atole con leche` and the burrito a model estimate. So `avena con leche` -> `cooked
 * oatmeal`: 240 g a cup, a plate 150 g, 480 g for two cups; `atole(s) con leche` and `atole con leche de almendra` (kept whole
 * inside `atole con leche`; with no entry it bills an almond-chia product) -> `atole corn meal beverage` (the `atole` member's
 * twin): 249 g, 498 g for two; `burrito(s) de frijol(es) con queso` -> `bean and cheese burrito`, the FoodMapping
 * row at that name: 227 g, 454 g for two (the plural takes the singular twin, as `conchas`). Bare `avena con leche` stays
 * split (the CON_KEEP_WHOLE comment: `galletas de avena con leche` holds it), so only its cup, bowl, plate or `una` forms
 * reach this entry. The segmenter answered the Spanish name for all three dishes (4 of 4 live sends, read from the
 * normalize key of a line whose echoed head keeps the item whole). Known residuals: the oatmeal
 * record is cooked in water, so a milk avena logs a little low (REASONING); if the segmenter ever answers an English form
 * (`oatmeal with milk`) the door is not reached and the line bills a 240 g oat waffle (measured as an item): the LP watches
 * it; a milk word after the name (`una taza de avena con leche deslactosada`) is the s485 AVENA-MILK-TAIL tier below. NOT here, each measured: the
 * cheese quesadillas (`dos quesadillas de harina con queso` bills a quesadilla today, 480 g or 226 g for two as the model's
 * answer rotates, plus a 30 g cheese; kept whole, the segmenter's own form, 226 g or 312 g and no cheese, but `una
 * quesadilla con queso` is cut by the segmenter itself, which no list reaches: one part-drop row fixes both), `nescafe con leche` (the detected brand
 * holds a dry powder record: 15 g bare, but 120 g of it for a cup, kept whole or not), `gelatina de
 * fresa con leche` (kept whole it bills a 36 g gelatin; the `strawberry gelatin` twin rotates between 35 g and 100 g).
 * s485 AVENA-MILK-TAIL: a milk word typed after `avena con leche`, `atole con leche` or `atoles con leche` (MILK_TAIL, one
 * or two of: deslactosada, descremada, semidescremada, entera, light, evaporada, sin lactosa, de almendra(s), de soya / soja,
 * de coco, de avena, de arroz) is dropped before the whole-name lookup, so the line gets its plain form's English name.
 * CON_KEEP_WHOLE keeps such a line whole (a kept name ends at a word boundary) and the segmenter answers the Spanish name
 * with the milk word last (`avena con leche deslactosada`, `atoles con leche light`: 24 of 24 items, live, deploy 80, warm,
 * 2026-12-08, read from the normalize key of a line whose echoed head keeps the item whole). With no tier each such name
 * bills another food (measured): one oatmeal record at 33 g a cup, an oat cookie 120 g, a chickpea-oat milk or an oat-almond
 * drink 240 g, another food 152 g to 254 g for an atole, an evaporated milk 30 g, a model estimate 500 g for two atoles.
 * With it the line reaches the mapper as its plain form does: cooked oatmeal 240 g a cup, the atole 249 g (REASONING: the
 * same English name, so the same record). One word reaches further: simpleRerank() reads modifiers off the RAW line and
 * `light` is one (extractModifierConstraints(), offline: it asks for a low-fat token, costs a plain candidate 0.4 and
 * rejects one named `regular`; no other MILK_TAIL word raises a constraint), so a light line's cold pick may differ from
 * its plain form's: the LP watches it. Today (deploy 80, before SPLIT-EXTRA) the line is cut in two: dry oats 156 g plus
 * a 240 g milk, the atole on the 100 g floor plus a 240 g skim milk. A tier, not entries: one closed word list serves the
 * three heads, where entries would be one table row per word per head. NOT here: `condensada` (a sweetener poured on the
 * dish, not the milk it is cooked in: REASONING), a brand after the milk (`leche lala`: the brand path), `cafe con leche`
 * (its entry is a fold; a milk word after it is not measured), and every head this set does not name.
 * s485 HUEVOS-FRITOS: `huevos fritos` -> `fried eggs`, the `huevos estrellados` twin. It was kept out because `fritos` was a
 * brand on the line; since s485 BRAND-WORD (brand-detector.ts) it is not one on a Spanish line, but with no entry the line
 * keeps its Spanish name and wins a branded record with no egg word (live, deploy 82, warm, 2026-12-09: 320 g for two,
 * 480 g for three, 160 g bare, 114 g for `un par de`). The parser takes the count off first (`2`, `dos`, `un par de`) and
 * `unos` is an article here, so one entry serves every counted form; `huevos estrellados`, which reads the same English
 * name, bills 92 g for two, 138 g for three and 92 g bare on the same deploy. A `con` / `y` line reaches the entry through
 * its split part: live on deploy 82 the egg part of `huevos fritos con frijoles`, `2 huevos fritos con tortilla`, `arroz con
 * huevos fritos` and `huevos fritos y tocino` reached the mapper as `huevos fritos` and billed the same branded records
 * (57-160 g), so it moves with the bare line. A longer single name is not a whole name and keeps its own (`huevos fritos
 * bachoco`, `huevos fritos sin aceite`, `torta de huevos fritos`).
 * s487 TLAYUDA (Diego's 2026-12-10 list, item 6): `tlayuda` -> `beef and bean tostada`. The word is no member and the line
 * is no Spanish line, so it reached retrieval as typed and won nothing. Live on deploy 83 (warm nosave, 2026-12-10) the
 * line then billed one of two wrong things, by the draw of a model: bare `tlayuda` an OFF plain tortilla, 47 g (the AI
 * simplify fallback, attemptAiSimplifyFallback() in map-ingredient-with-fallback.ts, answered `Tortilla`, and its recursive
 * call early-hit the FoodMapping row at `tortilla`, which is right for a tortilla and stays); `una tlayuda`, `tlayuda de
 * tasajo` and `tlayuda mixta` a model estimate (an AiGeneratedFood record named for the dish), 150 g, 300 g for two. No
 * AiNormalizeCache or FoodMapping row holds the word. The twin, an unbranded beef and bean tostada record, bills
 * 225 g bare (2 of 2 live, as text and as an item) and 450 g for `2`; `tlayudas` and `tlayuda(s) de tasajo` (a dried beef)
 * take the same singular twin, as `conchas`. A tlayuda is a large tostada, so it logs low (REASONING: 300-450 g a tlayuda).
 * Refused twins, measured live: `oaxacan pizza` (another pizza, 74 g), `mexican pizza` (a restaurant chain record, 590 g),
 * `beef tostada` (a branded record, 227 g), `steak tostada` (a seafood tostada, 125 g), `bean tostada` (no meat, 144 g).
 * The simplify answer re-enters this door, so an answer `Tlayuda` reaches the twin too.
 * s490 TLAYUDA-2: the other spelling and the filling forms take the same twin, as named entries: `clayuda(s)`,
 * `tlayuda(s) de chorizo`, `tlayuda(s) de cecina`, `tlayuda mixta` / `tlayudas mixtas`. Live on deploy 83 (warm nosave,
 * 2026-12-10 18:07Z) each billed a part of the dish through the same simplify fallback: `clayuda`, `una clayuda` and
 * `clayudas` the OFF plain tortilla 0044946084090, 47 g (the model answered `Tortilla`); `una tlayuda de chorizo` a chorizo,
 * OFF 9367930502662, 100 g (answer `Chorizo`, an early cache hit: the filling alone); `tlayuda de cecina` a new model
 * estimate, 50 g; `tlayuda mixta` the 150 g estimate. Named entries, not a `tlayuda de <word>` pattern: no logged line holds
 * any other filling (MappingEventLog, every `[tc]layud` line, 2026-12-10: 9 lines, all dev probes), and a pattern is a
 * second tier. Refused twins for the chorizo form, measured live: `chorizo tostada` (a branded meal-kit record, 397 g),
 * `chorizo and bean tostada` (an OFF pupusa, 142 g). A longer name still keeps its own (`tlayuda con tasajo` splits at
 * `con`; `una tlayuda grande`, `tlayuda vegetariana`, `clayuda de tasajo` reach the twin only through a model answer).
 * s490 SALAD-ID (refute-baresalad MAJOR-1; Diego's 2026-12-10 list, item 34b): bare `ensalada` and bare `salad` take the twin
 * `ensalada verde` already takes, `garden salad`: the FoodMapping row at `garden salad`, OFF 5060314520002 (a plain green salad,
 * per 100 g protein 1, carbs 3, fat 0.3 g). No FoodMapping row sits at `salad` or `ensalada`, so retrieval picks a packaged salad
 * each send: MappingEventLog, every bare salad line ever (2026-12-11), rode five OFF records, the two most frequent a dense one
 * (2553657881624: fat 21 g per 100 g) and a dressed one (2380200266313: fat 15 g), and on 8 sends an egg salad; plain-named salads
 * have a median fat of 4.2 g (OffFood, n=110). bareDishPlateGrams() (bare-dish-plate.ts, s490 BARE-SALAD-LABEL) still bills a
 * bare one 150 g: `una ensalada verde` and `ensalada verde` read `garden salad` 150 g live (deploy 87, warm nosave, 2026-12-11 05:51Z).
 * `salad` is the one ENGLISH key in this table, and it is here for the Spanish lines: the segmenter hands a segmented
 * `ensalada` item over with the English hint `salad` (15 of 20 segmented `ensalada` items, MappingEventLog all time; live
 * `arroz y ensalada` 05:57Z), and baseName reads the hint, so the Spanish key alone would miss `arroz, frijoles y ensalada`.
 * It also moves English `salad`. Seat 2 reaches the twin when the model collapses a line holding the word to bare `ensalada` /
 * `salad`; in the last 60 days that collapse shows only on plain-salad lines (`una ensalada grande`, `un poquito de ensalada`,
 * `200 g de ensalada`, `1 salad`, `homemade salad`), so those move too. Seat 1 reads whole names only: `a salad` (no
 * Spanish article), `side salad`, `ensalada de pollo`, `ensalada rusa`, `ensalada de frutas`, `egg salad` and every named salad keep
 * theirs there. Seat 2 moves a named salad too when the model answers only the bare word (`egg salad` -> `salad` on 4 sends in
 * 2026-08, none in the 60 days to 2026-12-11; live `egg salad`, `tuna salad`, `una ensalada de atun` kept their names, 06:05Z).
 * s490 SALAD-PLURAL-ID (queued by seat-saladplural): the plural takes the same twin, so a counted plain salad rides the record the
 * singular rides. The parser hands `dos ensaladas` over as `ensaladas` and `dos ensaladas grandes` as `ensaladas grandes`, no member
 * before this row, so each send was retrieval's pick: live on deploy 92 (warm nosave, 2026-12-12 02:26Z, tags s490-saladpluralid-01..04)
 * `dos ensaladas`, `tres ensaladas` and `dos ensaladas grandes` rode one FatSecret record, `dos ensaladas chicas` an OFF product named
 * Chicas (100 g), and MappingEventLog adds an OFF diced cheese for salads (310 g, 465 g). The keys are the bare plural and the plural
 * of each size bareDishPlateGrams() (bare-dish-plate.ts) knows (grande, mediana / mediano, pequena, chica), so its countedSingular()
 * bills a counted line count x the singular's share (`dos ensaladas` 300, `tres ensaladas` 450, `dos ensaladas grandes` 450 g) on
 * the twin's record. A named plural keeps its own (`ensaladas de pollo` is its own member; `ensaladas verdes`, `ensaladas de atun`
 * and a size off the list keep theirs). Seat 2 reads these keys through the named-salad guard below, so a model answer `ensaladas`
 * reaches the twin only on a plain line; a two-word plural key never does there (seat 1 reads the parsed name first).
 * s490 TORTA-BARE (Diego's 2026-12-10 list, item 26: a plain torta assumes ham): bare `torta` and `tortas` take the twin
 * `torta de jamon` already takes, `ham sandwich`, which retrieval answers with the OFF ham sandwich 2621705103186 (live,
 * deploy 84, warm nosave, 2026-12-11 03:26Z: `ham sandwich` and `una torta de jamón` both 100 g); bareDishPlateGrams()
 * (bare-dish-plate.ts) then bills a bare one one torta, 320 g. Live before (same sends): `torta` the OFF plain roll
 * 0853504004735, 135 g (the normalize prompt keeps `torta` as written); `una torta` an OFF cake 0818703012462, 113 g (an
 * early FoodMapping hit at key `cake`); `tortas`, `a torta` and `2 tortas` an OFF Spanish olive-oil biscuit 8437010259739, 100 g each.
 * Whole parsed names only: the sandwich is told from the omelette, the cake and the fritter by the whole NAME, never by a word
 * after `de` (`torta de huevo`, `una torta de elote`, `torta de papa`, `tortas de camarón` keep theirs). A measure word the
 * parser strips is not a name: `una rebanada de torta` and `1 slice of torta` (cake by their measure) reach bare `torta`
 * and move with it (live before, deploy 84, 2026-12-11 03:39Z: the plain roll, 45 g). The model-answer
 * seats (seat 2, the simplify answer) reach the twin only when the model collapses a line to bare `torta`: MappingEventLog,
 * every `torta` line of the last 60 days (2026-12-11), shows that collapse only on sandwich lines (`media torta`, `la mitad de
 * una torta`, `una torta ahogada`, `una torta de jamón`); the omelette, cake and fritter lines kept their own names.
 * `a torta` (no Spanish article) keeps its name. `huarache` is NOT here: the one filled-huarache record retrieval reaches
 * (OFF 0673130430032, beans and cheese, 106 g) carries a panel with a quarter of a masa shell's carbohydrate per 100 g.
 * s490 REFRESCO-ID: `refresco` and `refrescos` -> `soft drink`, so the singular and the plural are one identity. After #929 both
 * `un refresco de 600` and `dos refrescos de 600` parse to the name `refresco`, but only the singular line is a Spanish line
 * (isSpanishLine() lists `refresco`, not `refrescos`), so only it reaches the Spanish normalize (AiNormalizeCache `ES:refresco`
 * answers `soft drink`); the plural reached retrieval as `refresco` and won a Spanish-named OFF record. Live on deploy 87 (warm
 * nosave, 2026-12-11 05:53Z): `refresco` and `un refresco de 600` the twin's own record; `un refresco` another generic soda record
 * (a separate key, `ES:un refresco` answers `soda`); `refrescos` and `dos refrescos` OFF 0041220350162, 71 g and 294 g;
 * `dos refrescos de 600` OFF 8500000988558, a sugar-free panel, 1200 g. The English name, probed the same minute bare, counted,
 * sized and sized-counted, wins one record every time (4 of 4), the record `refresco` already wins, id alone:
 * fs_7494
 * Whole names only, so `refresco de cola`, `refresco light` (the ES-LIGHT claim, spanish-claims.ts), `refresco sin azucar`,
 * `refresco de naranja` and `refresco grande` keep theirs; a unit the parser strips is not a name (`una lata de refresco`,
 * `20 onzas de refresco` move). A saving send writes the FoodMapping row at the English key; no row sat at `refresco` (2026-12-11).
 * Pure and idempotent (the one output that is also an input, `cafe con leche`, maps to itself). Text with no match is returned byte-identical.
 * Deliberately NOT here, each measured cold on deploy 44 (s459 pd-luna): `pan` / `un pan` (a "Pan"
 * bread record, 375 kcal/100 g: the right food), `te` / `un te` (a Tea record), `cuernito` (also a
 * pasta and a pork-rind word in Mexico). `coronas` stays out (the right count and brand on an alcohol-free
 * variant, or `corn` in some draws: a plural and ranking row; `coronas` is English too).
 * The class is sized (s459 rf-staple, 102 Spanish staples): 45 reach retrieval untranslated, and all
 * but the table's members resolve to the right food through a Spanish-labelled US record (`queso`,
 * `jamon`, `helado`, `tocino`, `elote`, ...), so translating them would move right answers. Seen and
 * NOT added: `ron` (today "Rons" 286 kcal, but English `rum` itself resolves to a rum cake, 398 kcal: not better).
 * s462 STAPLE2: bare `dulce` is candy (Diego's ruling 2026-11-17; it was "seen and not added" as ambiguous) and `chocolate caliente`
 * is hot chocolate. Deploy 49 cold: `dulce` / `un dulce` -> OFF "n'dulce" 1,000 g / 3,214 kcal, `2 dulces` -> "Dulces Enchilados"
 * 227 g / 907 kcal, `chocolate caliente` -> a "Chocolate Caliente Mexicano" mix whose density bills `una taza de chocolate caliente`
 * at 559 kcal. Whole names only, so `dulce de leche`, `pan dulce`, `papa dulce` and `chocolate caliente con malvaviscos` keep their
 * names; no member detects a brand (detectBrandInQuery() on each), so the phrase tier's mask is not needed.
 */

/** Whole-name table: folded lowercase Spanish name -> English name. */
export const SPANISH_STAPLE_WHOLE_NAMES: Readonly<Record<string, string>> = {
    'sal': 'salt',
    'cafe': 'coffee',
    'cerveza': 'beer',
    'cervezas': 'beers',
    'vino': 'wine',
    'vinos': 'wine',      // not `wines`: that retrieves a red-wines simmer sauce (s459 rf-staple)
    'vino tinto': 'red wine',
    'vino blanco': 'white wine',
    'vino rosado': 'rose wine',
    // s459 rf-staple: the same mechanism, measured on a 102-word staple vocabulary (Mac full-mapper
    // replay, cold, stack 8426e9d9): each one's same-named US record is a DIFFERENT food today.
    'pina': 'pineapple',     // a FatSecret pina colada, 133 g
    'papa': 'potato',        // OFF "Papas" chips, 100 g / 606 kcal
    'te verde': 'green tea', // OFF "VERDE" 100 g / 21 kcal
    // s462 STAPLE2 (Diego 2026-11-17: bare `dulce` = candy). Deploy 49 cold, each one's same-named record is another food.
    'dulce': 'candy',                       // OFF "n'dulce" 1,000 g / 3,214 kcal
    'dulces': 'candy',                      // OFF "Dulces Enchilados" 227 g / 907 kcal
    'chocolate caliente': 'hot chocolate',  // OFF "Chocolate Caliente Mexicano" (a mix: a cup bills 559 kcal)
    // s473 S2 COMPOSITE: whole Spanish composite names the Spanish normalize keeps as typed (AiNormalizeCache `ES:` rows,
    // 11-01/11-09), so retrieval wins a Spanish-named record on the shared tokens. Deploy 60 cold (2026-11-30).
    'arroz con frijoles': 'rice and beans',  // OFF "Arroz con leche" (rice pudding) 85 g / 143 kcal
    'pan de elote': 'cornbread',             // OFF "Salsa De Elote" (a sauce), flat 100 g default
    'torta de jamon': 'ham sandwich',        // nf `torta` (jamon dropped) -> OFF "Torta (Roll)" 135 g / 360 kcal
    'cafe con leche': 'cafe con leche',      // fold only: `un café con leche` keyed `ES:un cafe con leche` -> a FatSecret restaurant record, 50 g
    // s475 S2f DISH NAMES: deploy 61 (2026-11-30), the served record today.
    'enchiladas de pollo': 'chicken enchiladas', // OFF "Consome de Pollo" 100 g / 25 kcal
    'huevos revueltos': 'scrambled eggs',        // AiGeneratedFood "Huevos Revueltos" 300 g / 456 kcal for two eggs
    // s476 S2 USAGE (Diego 2026-12-01): deploy 62, the served record today.
    'platano': 'banana',              // a FatSecret plantain record, 148 g
    'platanos': 'bananas',            // the plural: `ES:platano` reads plantain, and no row holds the plural
    'sopa de arroz': 'mexican rice',  // OFF "Arroz sopa mani" (a canned drink) 360 g / 230 kcal
    // s479 CALDO-CUP (Diego 2026-12-01): deploy 64, a cup today.
    'caldo de pollo': 'chicken soup', // OFF Campbell's "Caldo De Pollo" (a broth) 240 g / 8 kcal
    'sopa de pollo': 'chicken soup',  // OFF Maggi "Sopa sabor pollo fideos" (a dry pack) 120 g / 420 kcal
    // s481 ES-ANSWER: deploy 67 (2026-12-05), the served record today; English twin probed cold the same day.
    'quesadilla de queso': 'quesadilla',        // OFF "Queso Quesadilla" (a cheese) 28 g / 100 kcal; s483 ES-DISH-4 twin OFF "Quesadilla" 113 g / 270 kcal (was `cheese quesadilla`, a restaurant record, 156 g)
    'enchiladas rojas': 'red enchiladas',       // StarLite plant-based "Enchiladas Chick'n Rojas" 55.5 g / 79 kcal; twin 128 g / 230 kcal
    // s483 ES-DISH: deploy 76 (2026-12-07), the served record today; English twin from the offline frozen-pool replay (Mac, 9562780e).
    'frijoles': 'pinto beans',            // `beans` (the model's answer): OFF "Beans" on the 100 g floor; twin OFF pinto beans 126 g, warm key `bean pinto` = FDC 175200 cooked
    'pozole rojo': 'pozole',              // OFF La Costena "Pozole Rojo" 100 g / 87 kcal; twin OFF Juanita's "Pozole" 245 g / 331 kcal (FoodMapping `pozole`)
    'caldo de res': 'mexican beef soup',  // OFF Knorr "Caldo con sabor a res" (a bouillon) 60 g / 9 kcal; twin a served soup
    //   twin fs_2987.
    'licuado de platano': 'banana milk',  // OFF "Platano del Campo" (a plantain) on the 100 g floor; twin OFF "banana milk" 240 g / 137 kcal
    // s483 ES-DISH, the next batch (`more-lines`): each one's served record today is another food; twin replayed the same way.
    'tostada de pollo': 'chicken tostada',    // OFF "Pollo" (plain chicken) 200 g; twin fs_2246149 (a tostada)
    'tostadas de pollo': 'chicken tostadas',  // the same OFF "Pollo"; twin fs_2246149, billed per tostada
    'tacos de barbacoa': 'barbacoa tacos',    // OFF "Barbacoa" (the meat) on the 100 g floor for three; twin fs_55157298, billed per taco
    // s483 ES-DISH-2: the served record today (offline replay, pin db9c5e93); twin from the same replay, ids only for fs.
    'cafe de olla': 'mexican coffee',              // OFF "Cafe de Olla" (a dry product) 120 g / 429 kcal a cup; twin a FatSecret coffee or an OFF coffee
    //   twin fs_7334.
    'tostada de tinga': 'chicken tostada',         // OFF "Tostada" (the shell) 47 g / 22 kcal; twin as `tostada de pollo`
    'tostadas de tinga': 'chicken tostadas',       // nothing; twin fs_2246149, billed per tostada
    'tamal de rajas': 'rajas tamale',              // another tamal or nothing; twin OFF "Authentic Rajas Tamales" 99 g / 270 kcal
    //   today fs_4929.
    'tamales de rajas': 'rajas tamales',           // the same twin, billed per tamale
    'huevos a la mexicana': 'scrambled eggs',      // OFF "Mexicanas" 100 g / 387 kcal on the floor; twin the warm key `egg scrambled`
    //   twin fs_33801.
    'huevos divorciados': 'fried eggs',            // nothing; twin fs_3096, two eggs (warm key `egg fried`)
    'tamal de dulce': 'sweet tamale',              // OFF "Casa De Dulce" on the floor in 1 of 2 draws; twin OFF "Sweet tamale" 110 g / 260 kcal
    'tamales de dulce': 'sweet tamales',           // fs_97304421 per tamale; twin OFF "Sweet corn tamales" 142 g a tamale
    'fruta picada': 'fruit salad',                 // fs_21654275 (ground beef) or OFF "Fruta"; twin fs_4879970 (warm key `fruit salad`)
    'licuado de mango': 'mango smoothie',          // a whole mango; twin OFF "Mango smoothie" 68 kcal/100 g (warm key `mango smoothie`)
    //   today fs_5436.
    'tinga de pollo': 'chicken tinga',             // OFF "Tinga de Pollo" on the 100 g floor; twin a FatSecret tinga
    //   twin fs_7077151.
    'sopa de albondigas': 'meatball soup',         // OFF "Albondigas" (meatballs) 112-210 g; twin OFF "Albondigas meatball soup", a cup 245 g / 149 kcal
    'sopa de lentejas': 'lentil soup',             // OFF "Lentejas" on the 100 g floor; twin fs_3320 (warm key `lentil soup`)
    'calabacitas a la mexicana': 'sauteed zucchini', // OFF "Tortilla mexicana" 28 g; twin fs_117828780 or OFF Golden Corral sauteed zucchini 90 g
    'picadillo de res': 'picadillo',               // another beef dish; twin OFF "Picadillo" 112 g / 170 kcal
    //   today fs_141128734.
    'flautas de pollo': 'chicken flautas',         // OFF "Alitas de pollo" (wings) up to 695 g / 1,077 kcal; twin billed per flauta
    //   twin fs_136822274.
    'flauta de pollo': 'chicken flauta',           // the same twin
    'tostada de ceviche': 'ceviche tostada',       // OFF "Ceviche" 225 g (no tostada) in 1 of 2 draws; twin a FatSecret tostada
    //   twin fs_130392174.
    'tostadas de ceviche': 'ceviche tostadas',     // the same twin, billed per tostada
    'coctel de camaron': 'mexican shrimp cocktail', // nothing; twin OFF "Mexican Style Shrimp Cocktail" 141 g / 190 kcal
    'agua de sandia': 'watermelon juice',          // nothing in 1 of 2 draws; twin a FatSecret juice or OFF "Watermelon Juice", a glass 71-91 kcal
    //   twin fs_5609.
    'nopales asados': 'grilled nopales',           // nothing; twin fs_36982 (cactus pads)
    'tamal verde': 'green chicken tamale',         // another tamal or an OFF tray, 291-292 g; twin OFF "Tamale Green Chile Chicken" 142 g / 270 kcal
    //   today fs_112556.
    'tamales verdes': 'green chicken tamales',     // fs_5841 (not a tamale) 150 g each; twin OFF "Green chile chicken tamales" 150 g a tamale
    'pollo en salsa verde': 'chicken chile verde', // OFF "Tamale Pollo en Salsa Verde" (a tamale) 142 g; twin a FatSecret chile verde
    //   twin fs_217881.
    'arroz con gandules': 'puerto rican rice and pigeon peas', // fs_3568115 (a dry mix) 45 g bare, 250 g a plate; twin OFF 0852605008154
    'corona': 'corona extra',                      // `una corona` an onion, bare `corona` a lime in 1 of 2 draws; twin the beer, 340 g
    //   today fs_250863 and fs_5270; twin fs_551829.
    // s483 ES-DISH-3: the served record today (live, deploy 78, warm unless marked cold); the twin probed live, cold and warm.
    'cafes de olla': 'mexican coffee',             // OFF "Café de Olla" (a dry product) 2,000 g / 6,000 kcal for two; twin as `cafe de olla`, 364 g for two
    'huevo a la mexicana': 'scrambled eggs',       // OFF "Mexicanas" 100 g / 387 kcal on the floor; twin as `huevos a la mexicana`, 61 g an egg
    'pechuga asada': 'grilled chicken breast',     // OFF "Chicken Breast" on the 100 g floor, or turkey deli; twin 170 g a breast (warm key `breast chicken grilled`)
    //   twin fs_63791321.
    'pechugas asadas': 'grilled chicken breasts',  // nothing (cold); twin OFF "Grilled chicken breasts" 348 g for two
    'sopa de verduras': 'vegetable soup',          // OFF Knorr dry soup mix, a cup 120 g / 46 kcal; twin OFF "Vegetable Soup" 200 g bare, a cup 240 g / 79 kcal
    'huevo frito': 'fried egg',                    // nothing (cold); twin as `huevos divorciados`, 46 g an egg
    'huevo estrellado': 'fried egg',               // OFF "Huevo" on the 100 g floor (cold)
    'huevos estrellados': 'fried eggs',            // nothing (cold); a warm cache row already serves the twin's record
    'huevos fritos': 'fried eggs',                 // s485: a branded record with no egg word, 160 g bare, 320 g for two; twin 92 g for two
    //   today fs_76054370.
    'galletas de avena': 'oat cookies',            // OFF "Galletas de avena" on the 100 g floor for three; twin OFF "Oat cookies" 30 g a cookie (not `oatmeal`: normalization-rules.ts reads it as dry `rolled oats` when the model is skipped)
    'arroz rojo': 'mexican rice',                  // OFF "Red Rice" (the grain) a cup 120 g / 214 kcal; twin as `sopa de arroz`
    'agua de horchata': 'horchata',                // OFF "Agua De Horchata" a glass 240 g / 72 kcal; twin OFF "Horchata" a glass 240 g / 167 kcal
    'papaya picada': 'papaya',                     // OFF "Vedella picada" (another food) 100 g; twin OFF "Papaya" 90 g
    'sopa de frijol': 'bean soup',                 // OFF "Frijol" 7 kcal/100 g, a cup 120 g; twin a cup 253 g
    //   twin fs_3295.
    'carne de puerco en chile verde': 'pork chile verde', // OFF "Pork Green Chile" on the 100 g floor; twin OFF "Pork chile verde" a plate 300 g / 469 kcal
    'tostada de frijoles': 'bean tostada',         // a bean burrito 167 g; twin 144 g a tostada (warm key `bean tostada`)
    'tostadas de frijoles': 'bean tostadas',       // the same burrito, 334 g for two; twin 288 g for two
    //   today fs_39914; twin fs_39922.
    'ensalada de pollo': 'chicken salad',          // OFF "Pechuga de pollo" (plain chicken) 100 g; twin a cup 240 g (warm key `chicken salad`)
    'capirotada': 'bread pudding',                 // OFF "Capirotada Mix" (a dry mix) 28 g; twin a cup 200 g
    //   twin fs_1188.
    'caldo de pescado': 'fish soup',               // OFF "Ceviche de pescado", a plate 200 g; twin FDC fish soup, a plate 300 g / 216 kcal
    'camote': 'sweet potato',                      // nothing (cold); twin OFF "Sweet potato" 150 g (warm key `potato sweet`)
    'camotes': 'sweet potatoes',                   // OFF "Camotes Peruanos" (chips, 550 kcal/100 g) 80 g for two (cold)
    'nieve de limon': 'lime sorbet',               // OFF snow cone 200 g / 36 kcal; twin OFF "Lemon Lime Sorbet" 188 g / 160 kcal
    'jugo verde': 'green juice',                   // OFF "Jugo de GUAYABA VERDE" (guava) a glass; twin OFF "Green juice" a glass 240 g / 126 kcal
    'tacos de bistec': 'steak tacos',              // FDC ground-beef soft taco 450 g / 1,031 kcal for three, or nothing (cold); twin 158 g a taco
    //   twin fs_2681605.
    'milanesa de res': 'breaded steak',            // another beef dish 85 g; twin OFF "Breaded Steaks" 80 g, a plate 250 g
    //   today fs_141128734.
    'sopa de pasta': 'noodle soup',                // OFF dry instant noodles, a plate 70 g / 85 kcal; twin a cup 241 g
    //   twin fs_5205.
    'espagueti rojo': 'spaghetti marinara',        // a 30 g record (cold); twin 193 g bare, a plate 280 g
    //   today fs_66314378; twin fs_118443302.
    // s483 ES-DISH-4: the served record today (live, deploy 80, warm, two sends); the twin probed live three times.
    'quesadillas de queso': 'quesadillas',         // FDC queso blanco (a cheese) 226 g / 701 kcal for two, or another cheese 57 g; twin OFF "Quesadilla" 226 g / 540 kcal for two
    'enchilada de pollo': 'chicken enchilada',     // OFF "Consome de Pollo" 100 g / 25 kcal; twin OFF "Chicken Enchiladas" 80 g bare, 170 g counted (warm key `chicken enchilada`)
    'milanesas de res': 'breaded steaks',          // another beef dish 170 g, or OFF "Milanesa" (a raw cut) 224 g / 360 kcal, for two; twin as `milanesa de res`, 340 g for two
    'ensaladas de pollo': 'chicken salads',        // OFF "Salchichas de pollo" (sausages) 100 g / 200 kcal; twin as `ensalada de pollo`, 480 g for two
    'licuados de platano': 'banana milk',          // OFF "Palitos de platano" 100 g, or OFF "Banana Smoothie" (the refused panel) 400 g; twin OFF "banana milk" 480 g for two
    'caldo de verduras': 'vegetable soup',         // OFF "Caldo pollo/verduras" (a broth) 100 g / 23 kcal; twin as `sopa de verduras`, 200 g bare, a bowl 250 g
    'caldo de albondigas': 'meatball soup',        // OFF "Albondigas de Pollo" (meatballs) 210 g / 491 kcal; twin as `sopa de albondigas`, 245 g / 150 kcal
    'puerco en salsa verde': 'pork chile verde',   // OFF "Pork green chili sauce" 113 g / 60 kcal, or OFF "Salsa Verde" 33 g; twin as `carne de puerco en chile verde`, 200 g, a plate 250 g
    'mole de olla': 'mexican beef soup',           // OFF "Mole" (a paste, 482 kcal/100 g) 100 g; twin as `caldo de res`, 239 g, a bowl 300 g
    'ensalada de atun': 'tuna salad',              // OFF "Empanada de atun" 100 g / 240 kcal; twin OFF "Tuna Salad" 259 g bare, a cup 120 g (warm key `salad tuna`)
    'pure de papa': 'mashed potatoes',             // OFF "Pan de papa" (potato bread) 100 g / 286 kcal; twin OFF "Mashed Potatoes" 200 g bare, a cup 120 g (warm key `mashed potato`)
    'quesadilla de pollo': 'chicken quesadilla',   // OFF "Pollo" (plain chicken) 200 g / 176 kcal; twin OFF "Chicken quesadilla" 113 g a quesadilla (warm key `chicken quesadilla`)
    // refute-esdish4 (live, deploy 80, warm): the plural bills a 240 g record a quesadilla (3 of 3) while the singular above bills 113 g;
    //   twin `2 chicken quesadillas` OFF "Chicken quesadilla" 226 g for two (3 of 3), so one and two chicken quesadillas agree.
    'quesadillas de pollo': 'chicken quesadillas',
    // s483 ES-DISH-5: the served record today (live, deploy 80, warm, two sends or more); the twin probed live three times.
    'pan de platano': 'banana bread',              // OFF "Palitos de platano" on the 100 g floor; twin a slice, 57 g (warm key `banana bread`)
    //   twin fs_4744016.
    'omelet de queso': 'cheese omelet',            // a cheese, 28 g; twin 99 g an omelet
    //   today fs_1280.
    'omelette de queso': 'cheese omelet',          // OFF "Queso de hoja" (a cheese) on the 100 g floor
    'omelets de queso': 'cheese omelet',           // the same cheese on the floor for two; twin 198 g for two (`cheese omelets` bare bills 28 g)
    'omelettes de queso': 'cheese omelet',         // refute-esdish5: the same cheese on the floor, 2 of 2 for two; twin 198 g for two, 3 of 3
    'omelet de jamon': 'ham omelet',               // an OFF omelet cup, 28 g; twin OFF "Omelets Ham & Cheese" 111 g
    'omelette de jamon': 'ham omelet',             // an OFF bagel sandwich 235 g, or an omelet cup 28 g
    'omelets de jamon': 'ham omelets',             // 75 g an omelet; twin 147 g an omelet
    'omelettes de jamon': 'ham omelets',           // refute-esdish5: a bagel sandwich 470 g for two, or 75 g an omelet; twin 294 g for two, 3 of 3
    'torta de pierna': 'roast pork sandwich',      // the ham alone, 100 g; twin OFF "Roast pork sandwich" 142 g
    //   today fs_51382771.
    'tortas de pierna': 'roast pork sandwich',     // the ham, 200 g for two; the singular twin bills 284 g for two (`roast pork sandwiches` wins the roast)
    'torta de chorizo': 'chorizo sandwich',        // OFF "Chorizo" (the sausage) 56 g; twin 360 g a torta
    //   twin fs_465957.
    'torta cubana': 'cuban sandwich',              // a black-bean dish 270 g; twin 236 g a sandwich
    'tortas cubanas': 'cuban sandwiches',          // the same dish, 540 g for two; twin 472 g for two
    //   today fs_3238; twin fs_76547.
    'elotes cocidos': 'corn on the cob',           // OFF "Roasted corn" 10 g for two; twin OFF "Corn On The Cob" 103 g an ear, 206 g for two
    'elote cocido': 'corn on the cob',             // refute-esdish5: OFF "Jamon cocido" (a ham) 100 g in 3 of 6 sends, else cooked corn 89 g; one and two ears agree
    'agua de limon': 'limeade',                    // OFF cucumber-lime agua fresca 71 g bare; twin a glass, 240-248 g
    'aguas de limon': 'limeades',                  // OFF coconut-lime agua fresca 315 g for two; twin 480 g for two
    'nieves de limon': 'lime sorbets',             // the model's `lemon` 116 g for two, or a lemon ice cream; twin as `nieve de limon`, 188 g a cup
    'cuerno': 'croissant',                         // OFF "Corn" 250 g; twin OFF "Croissant" 50-57 g
    'cuernos': 'croissants',                       // OFF "Creme horns" on the 100 g floor for two; twin 114 g for two
    'licuado de papaya': 'papaya smoothie',        // the fruit 76 g, or OFF frozen smoothie fruit 150 g; twin 213 g a glass
    //   today fs_5441; twin fs_29488950.
    'licuado de manzana': 'apple smoothie',        // OFF "Manzana" on the 100 g floor; twin OFF "Apple smoothie" a glass, 240 g
    'licuados de manzana': 'apple smoothie',       // a kids' pack, 150 g a smoothie; the singular twin bills 480 g for two (`apple smoothies` wins the kids' pack)
    'higado encebollado': 'beef liver',            // OFF "Encebollado Congelado" (a fish soup) 500 g; twin OFF "Beef Liver" 112 g, a plate 150 g
    'caldo de queso': 'potato cheese soup',        // OFF "Queso" (a cheese) 30 g bare, 150 g a plate; twin 227 g bare, a bowl 240 g
    //   twin fs_1529868.
    'espagueti blanco': 'spaghetti alfredo',       // OFF "Spaghetti" (dry pasta) 100 g, 150 g a plate; twin 277 g bare, a plate 300 g
    //   twin fs_118444403.
    'ensalada de manzana': 'apple salad',          // OFF "Jugo de manzana" (apple juice) 240 g; twin 130 g bare, a cup 120 g
    //   twin fs_74857648.
    // s483 ES-DISH-6: the served record today (live, deploy 80, warm, two sends or more); the twin probed live three times or more.
    'caldo de gallina': 'chicken soup',            // a bouillon, 100 g (2 of 2); a plate is a chicken stock, 240 g; twin 241 g, 482 g for two, a bowl 300 g
    //   twin fs_3013.
    'caldos de gallina': 'chicken soup',           // the same bouillon, 100 g bare and 20 g for two (2 sends); the singular twin bills 482 g for two
    'carne en su jugo': 'mexican beef soup',       // a beef lasagna, 100 g (2 of 2), a plate 300 g; twin 239 g bare and `1`, 478 g for two, a plate 300 g
    //   twin fs_2987.
    'sopa de coditos': 'mexican noodle soup',      // dry elbow macaroni 65 g in 2 of 3 sends (a canned macaroni soup 130 g in 1); twin 242 g, 484 g for two, a bowl 250 g
    //   twin fs_5243.
    'sopa de estrellitas': 'mexican noodle soup',  // an estimate of 3 g, then dry star pasta 55 g
    'sopa de conchitas': 'mexican noodle soup',    // OFF "Conchitas" 108 g (2 of 2)
    'sopa de municiones': 'mexican noodle soup',   // dry pasta 106 g in 2 of 3 sends (a plain soup 241 g in 1)
    'pescado a la plancha': 'grilled fish',        // OFF "Plancha" 100 g (2 of 2); `un pescado a la plancha` a fish record, 10 g; twin 113 g, 226 g for two
    //   twin fs_450773.
    'pescados a la plancha': 'grilled fish',       // the same "Plancha", 100 g bare and 67 g for two; the singular twin bills 226 g for two
    'quesadilla de queso oaxaca': 'quesadilla',    // OFF "Queso Oaxaca" (the cheese) 28 g (2 of 2); twin OFF "Quesadilla" 113 g
    'quesadillas de queso oaxaca': 'quesadillas',  // the same cheese, 28 g (2 of 2); twin 113 g bare, 226 g for two
    'empanada de calabaza': 'pumpkin empanada',    // cooked squash 28 g (2 of 2); twin 153 g an empanada
    'empanadas de calabaza': 'pumpkin empanadas',  // the same squash, 57 g for two, 28 g bare; twin 306 g for two, 153 g bare
    //   today fs_6098; twin fs_24062995.
    'torta ahogada': 'carnitas sandwich',          // a pound cake 91 g, a plain roll 135 g, or an estimate 150 g; twin 403 g a sandwich (3 of 3)
    //   twin fs_75118706.
    'budin de pan': 'bread pudding',               // OFF "Pan de leche" (a milk bread) 57 g in 3 of 4 sends; twin 200 g, 400 g for two
    //   twin fs_1188.
    'licuado de chocolate': 'chocolate milk',      // OFF "Flautas de chocolate" 180 g (4 of 5 sends); twin OFF "Chocolate Milk" 240 g a glass, 480 g for two
    'licuados de chocolate': 'chocolate milk',     // the same record, 180 g bare and 90 g for two; the singular twin bills 480 g for two
    'crema de calabaza': 'squash soup',            // cooked squash 28 g (2 of 2), a plate 180 g; twin OFF "Autumn squash soup" 245 g, 490 g for two, a bowl 300 g
    'puntas a la mexicana': 'beef tips',           // OFF "Tortilla mexicana" 28 g (2 of 2), a plate 100 g; twin OFF "Beef Tips" 113 g, a plate 150 g
    'ejotes a la mexicana': 'sauteed green beans', // OFF "Mexicanas" on the 100 g floor (2 of 2); twin 140 g bare, a plate 150 g
    //   twin fs_6313.
    'tortitas de atun': 'tuna patties',            // OFF "Empanada de atun" 100 g in 3 of 4 sends, 200 g for two; twin 123 g bare, 246 g for two
    //   twin fs_80393890.
    'natilla': 'custard',                          // OFF "Natilla" (a sour cream) 30 g (4 of 4); twin 244 g a cup, 488 g for two
    //   twin fs_1199.
    // s483 PAN-DULCE-ATOLE: the served record today (live, deploy 80, warm, two sends); the twin probed live three times.
    'atole': 'atole corn meal beverage',           // OFF "Atole" (a dry mix) on the 100 g floor (2 of 2); twin 249 g bare and counted, a cup 249 g
    //   twin fs_7640.
    'atoles': 'atole corn meal beverage',          // the same dry mix, 100 g bare and for two (2 of 2); twin 498 g for two
    'atole de maizena': 'atole corn meal beverage', // another record, 10 g (2 of 2)
    //   today fs_1748374.
    'atole de maicena': 'atole corn meal beverage', // OFF "alfajor de maicena" (a cookie) on the 100 g floor (3 of 3, s485 refuter)
    'atole de masa': 'atole corn meal beverage',   // OFF "Masa" 55 g, then a masa pie 149 g (2 of 2, s485 refuter)
    //   today fs_7138.
    'atole de vainilla': 'atole corn meal beverage', // OFF "Atole Vainilla" (a dry mix) 11 g (2 of 2)
    'atole de arroz': 'atole corn meal beverage',  // OFF "Obleas de arroz" (rice wafers) 11 g (2 of 2)
    'atole de elote': 'atole corn meal beverage',  // OFF "Corn Flour" 120 g, then the dry mix on the 100 g floor
    'champurrado': 'champurrado corn beverage',    // OFF "Champurrado" (a dry mix) on the 100 g floor (2 of 2); twin 254 g bare and counted
    //   twin fs_7665.
    'champurrados': 'champurrado corn beverage',   // the same dry mix, 100 g for two (2 of 2); twin 508 g for two
    'atole de chocolate': 'champurrado corn beverage', // OFF "Bolo de chocolate" (a cake) 60 g (2 of 2)
    'bigote': 'mexican sweet roll',                // strawberries 12 g, a pita on the 100 g floor, a chicken breast 150 g, another record 124 g; twin 56 g bare, 96 g a piece
    //   twin fs_3526; today fs_513528.
    'bigotes': 'mexican sweet rolls',              // a salsa on the 100 g floor for two, then 29 g for two; bare an estimate 30 g or 40 g; twin 192 g for two, 56 g bare
    //   today fs_1097 and fs_1654633.
    'cocol': 'mexican sweet roll',                 // OFF "Coconut" or "Cocoa" on the 100 g floor (2 of 2)
    'cocoles': 'mexican sweet rolls',              // cocoa or coconut cookies on the 100 g floor, an estimate 15 g a piece
    'ojo de buey': 'mexican sweet roll',           // OFF "Beef eye of round" on the 100 g floor, 85 g of another beef cut, an estimate 150 g
    'ojos de buey': 'mexican sweet rolls',         // an estimate of a jam, 15 g a piece (2 of 2)
    'oreja': 'mexican sweet roll',                 // OFF "Galletas Orejas" (a palmier cookie) 6 g (2 of 2)
    'orejas': 'mexican sweet rolls',               // a mushroom 99 g, the cookie 6 g; 12 g for two (2 of 2)
    //   today fs_36394.
    'beso': 'mexican sweet roll',                  // basil, an estimate 25 g; `un beso` a teriyaki sauce 14 g or an estimate 30 g
    //   today fs_33905.
    'besos': 'mexican sweet rolls',                // OFF "Besos de Moza" (a candy) 36 g (2 of 2); two: the candy 200 g or a bell pepper 472 g
    'conchas': 'concha',                           // OFF "Conchas" on the 100 g floor for any count (2 of 2); twin 120 g for two, 60 g bare
    //   twin fs_2326549.
    'donas': 'donuts',                             // a salsa 34 g, 68 g for two (2 of 2); twin OFF 0859594006314 50 g bare, 100 g for two
    //   today fs_53628972.
    // s485 DRY-FOR-PREPARED: the served record today (live, deploy 80, warm); the twin probed live three times or more.
    'capuchino': 'cappuccino coffee',              // OFF "Costa capuchino capsules" 150 g (2 of 2), 120 g for `1 capuchino`; twin OFF 0856241006024 295 g bare and counted, a cup 240 g
    'chocolate abuelita': 'hot chocolate',         // a dry tablet record 24 g bare, 240 g of it for a cup; twin OFF 9421901557270 100 g bare and counted, a cup 240 g
    //   today fs_2379902.
    'chocolate caliente abuelita': 'hot chocolate', // OFF "Chocolate Caliente Mexicano" (a coffee creamer) 15 g
    // s485 ES-DISH-8: the served record today (live, deploy 80, warm); the twin probed live (2 of 2 or a FoodMapping row).
    'dona': 'donut',                               // a salsa 34 g in 2 of 7 sends, else OFF "Donut" 57 g; twin OFF 0072220220346 57 g bare and for `1`
    //   today fs_53628972.
    'dona de chocolate': 'chocolate glazed donut', // OFF "Bombom de Chocolate" (a candy) 12.5 g; twin 45 g bare, 90 g for two
    //   twin fs_85424687.
    'donas de chocolate': 'chocolate glazed donut', // the same candy 12.5 g; the singular twin, 90 g for two (the plural twin is a 33 g mini donut)
    'pastel': 'cake',                              // OFF "Pastel azteca" 230 g, OFF "Pastel dough" 10 g; twin OFF 0818703012462 113 g (FoodMapping `cake`)
    'pasteles': 'cakes',                           // OFF "Pastel sequins" 8 g for two; twin 226 g for two, 113 g bare
    'torta de milanesa': 'steak sandwich',         // OFF "Breaded toasted meat ravioli" 85 g; twin 319.5 g bare (2 of 2), 639 g for two
    //   twin fs_141842985.
    'tortas de milanesa': 'steak sandwich',        // OFF "Milanesa" (the cutlet alone) 224 g for two; the singular twin (the plural twin is a biscuit)
    'carne de puerco en salsa verde': 'pork chile verde', // another meat dish 222 g; twin 130 g or 200 g (two records)
    //   today fs_2302.
    //   twin fs_10118919 or fs_82262228.
    'ensalada verde': 'garden salad',              // a salsa 30 g (3 of 3); twin OFF 5060314520002 171 g (FoodMapping `garden salad`)
    //   today fs_88045.
    // s490 SALAD-ID: the served record today (live, deploy 87, warm nosave, 2026-12-11 05:51Z); the twin as `ensalada verde`, 150 g bare.
    'ensalada': 'garden salad',                    // OFF 2553657881624 (fat 21 g per 100 g), `una ensalada` OFF 2380200266313
    'salad': 'garden salad',                       // OFF 2553657881624, as `ensalada`; also the segmenter's hint for a segmented `ensalada`
    // s490 SALAD-PLURAL-ID: the plural and its sized plurals, the singular's twin (live today: one FatSecret record, a diced cheese, `Chicas`).
    'ensaladas': 'garden salad',
    'ensaladas grandes': 'garden salad',
    'ensaladas medianas': 'garden salad',
    'ensaladas medianos': 'garden salad',
    'ensaladas pequenas': 'garden salad',
    'ensaladas chicas': 'garden salad',
    'cebollita': 'green onion',                    // OFF "Cebollitas" on the 100 g floor; twin 30 g (FoodMapping `green onion`)
    //   twin fs_13304016.
    'cebollitas': 'green onions',                  // OFF "Cebollitas" on the 100 g floor; twin 30 g bare
    'papa al horno': 'baked potato',               // another record 100 g; twin OFF 0826088530501 173 g bare, 213 g for `1`, 426 g for two
    //   today fs_82961421.
    'carne de res guisada': 'beef stew',           // OFF "Carne Seca De Res" (a jerky) 90 g; twin OFF 0852023020158 236 g (2 of 2)
    'gelatina de fresa': 'strawberry gelatin',     // OFF "Fresa" (a strawberry drink) 240 g (3 of 3); twin OFF 0021722521444 100 g (2 of 2)
    'elote en vaso': 'elote style corn',           // another record 30 g, or OFF "Elote Style Corn" 110 g; twin 110 g (2 of 2)
    //   today fs_2668875.
    //   twin fs_21117899.
    'elote asado': 'corn on the cob',              // OFF Lay's "Asado" (a potato chip) 30 g; twin OFF 5036601191200 103 g an ear, 206 g for two
    'elotes asados': 'corn on the cob',            // OFF 8801133007254 (a nut snack) 28 g, 100 g for two; the singular twin, 206 g for two
    // s485 SPLIT-EXTRA: reached only when CON_KEEP_WHOLE keeps the line whole (today it is split); the twin probed live as an item.
    'avena con leche': 'cooked oatmeal',           // dry oats 156 g plus milk 250 g today; kept whole, an oat cookie 120 g a cup; twin 240 g a cup
    //   today fs_39715.
    //   twin fs_112745332.
    'atole con leche': 'atole corn meal beverage', // the atole plus milk 250 g today; kept whole, a model estimate 240 g; twin 249 g
    //   twin fs_7640.
    'atoles con leche': 'atole corn meal beverage', // the singular twin, 498 g for two
    'atole con leche de almendra': 'atole corn meal beverage', // kept whole by `atole con leche`; with no entry an almond-chia product 100 g
    'burrito de frijoles con queso': 'bean and cheese burrito', // a bean burrito 167 g plus cheese 30 g today; twin OFF 0096636545459 227 g
    //   today fs_39914.
    'burritos de frijoles con queso': 'bean and cheese burrito', // 334 g plus cheese 30 g for two today; the singular twin, 454 g for two
    'burrito de frijol con queso': 'bean and cheese burrito', // OFF "Refried beans" 100 g plus cheese 30 g today
    'burritos de frijol con queso': 'bean and cheese burrito',
    // s487 TLAYUDA: the served record today (live, deploy 83, warm); the twin probed live (2 of 2 bare, 1 of 1 for `2`).
    'tlayuda': 'beef and bean tostada',            // OFF 0044946084090 (a plain tortilla) 47 g, or a model estimate 150 g; twin 225 g, 450 g for `2`
    //   twin fs_39923.
    'tlayudas': 'beef and bean tostada',           // `dos tlayudas` the model estimate, 300 g; the singular twin (a bare plural bills one)
    'tlayuda de tasajo': 'beef and bean tostada',  // the model estimate 150 g; tasajo is a dried beef, the same twin
    'tlayudas de tasajo': 'beef and bean tostada',
    // s490 TLAYUDA-2: the served record today (live, deploy 83, warm nosave, 2026-12-10 18:07Z); the twin as above (225 g).
    'clayuda': 'beef and bean tostada',            // OFF 0044946084090 (a plain tortilla) 47 g, also `una clayuda`
    'clayudas': 'beef and bean tostada',           // the same tortilla, 47 g
    'tlayuda de chorizo': 'beef and bean tostada', // `una tlayuda de chorizo`: OFF 9367930502662 (the chorizo alone) 100 g, early cache hit
    'tlayudas de chorizo': 'beef and bean tostada',
    'tlayuda de cecina': 'beef and bean tostada',  // a model estimate made by the probe, 50 g
    'tlayudas de cecina': 'beef and bean tostada',
    'tlayuda mixta': 'beef and bean tostada',      // the model estimate, 150 g
    'tlayudas mixtas': 'beef and bean tostada',
    // s490 TORTA-BARE (Diego 2026-12-10, item 26: a plain torta is ham): the served record today (live, deploy 84, warm nosave, 2026-12-11 03:26Z).
    'torta': 'ham sandwich',                       // OFF 0853504004735 (a plain roll) 135 g; `una torta` an OFF cake 113 g; twin 100 g, one torta 320 g bare
    'tortas': 'ham sandwich',                      // OFF 8437010259739 (an olive-oil biscuit) 100 g, `2 tortas` 200 g; the singular twin (a bare plural bills one)
    // s490 REFRESCO-ID: the served record today (live, deploy 87, warm nosave, 2026-12-11 05:53Z); the twin probed live the same minute.
    'refresco': 'soft drink',                      // `refresco` and `un refresco de 600` the twin's own record; `un refresco` another soda record (key `ES:un refresco`)
    //   twin fs_7494.
    'refrescos': 'soft drink',                     // OFF 0041220350162 71 g, `dos refrescos` 294 g; `dos refrescos de 600` OFF 8500000988558 (a sugar-free panel) 1200 g
};

const ARTICLE = '(?:(?:un|una|unos|unas|el|la|los|las)\\s+)?';
const wholeKeys = Object.keys(SPANISH_STAPLE_WHOLE_NAMES)
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/ /g, '\\s+'))
    .join('|');
const WHOLE_NAME = new RegExp(`^\\s*${ARTICLE}(${wholeKeys})\\s*$`, 'i');
/** s485 AVENA-MILK-TAIL: the heads whose trailing milk word is dropped before the lookup, and that closed word list (module header). */
const MILK_TAIL_HEADS: ReadonlySet<string> = new Set(['avena con leche', 'atole con leche', 'atoles con leche']);
const MILK_TAIL = /(?:\s+(?:deslactosada|descremada|semidescremada|entera|light|evaporada|sin\s+lactosa|de\s+(?:almendras?|soya|soja|coco|avena|arroz))){1,2}\s*$/i;
/** The phrase tier: `media luna` / `medias lunas` / `medialuna(s)` (and `media-luna`) -> croissant(s), plural by the `luna` token. */
const PHRASE = /\b(?:medias?[\s-]+lunas?|medialunas?)\b/i;
const PHRASE_ALL = /\b(?:medias?[\s-]+(lunas?)|media(lunas?))\b/gi;
const LEADING_ARTICLE_BEFORE_PHRASE = /^\s*(?:un|una|unos|unas)\s+(?=(?:medias?[\s-]+lunas?|medialunas?)\b)/i;

function fold(text: string): string {
    return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** The whole-name match of `folded` with its milk word dropped, only when what is left is a MILK_TAIL_HEADS name; else null. */
function milkTailMatch(folded: string): RegExpMatchArray | null {
    const head = folded.replace(MILK_TAIL, '');
    if (head === folded) return null;
    const m = head.match(WHOLE_NAME);
    return m && MILK_TAIL_HEADS.has(m[1].toLowerCase().replace(/\s+/g, ' ')) ? m : null;
}

/**
 * The PHRASE tier alone, on raw text (no fold, no article drop): what detectBrandInQuery() scans, so
 * `luna` inside `media luna` is never read as the Luna Bar brand. Without it the brand survives the
 * rewrite: on the segmenter path preserveDroppedBrand() prepends it (`luna croissant` -> a Luna bar,
 * measured in the s459 pd-luna replay), and every path hands it to rerank as targetBrand.
 */
export function maskSpanishStaplePhrases(text: string): string {
    if (!text || !PHRASE.test(text)) return text;
    return text.replace(PHRASE_ALL, (_m: string, a?: string, b?: string) =>
        ((a ?? b ?? '').toLowerCase().endsWith('s') ? 'croissants' : 'croissant'));
}

/** The rewrite. See the module header for the tiers, the measured members and the exclusions. */
export function rewriteSpanishStapleNames(text: string): string {
    if (!text) return text;
    const folded = fold(text);
    const whole = folded.match(WHOLE_NAME) ?? milkTailMatch(folded);
    if (whole) {
        const english = SPANISH_STAPLE_WHOLE_NAMES[whole[1].toLowerCase().replace(/\s+/g, ' ')];
        if (english) return english;
    }
    if (!PHRASE.test(folded)) return text;
    return folded
        .replace(LEADING_ARTICLE_BEFORE_PHRASE, '')
        .replace(PHRASE_ALL, (_m: string, a?: string, b?: string) =>
            ((a ?? b ?? '').toLowerCase().endsWith('s') ? 'croissants' : 'croissant'));
}

/**
 * s485 BARE-COUNT-DOOR: the door names applyOffBareQueryGuard() (bare-query-guard.ts) must not bill from its category lexicon.
 * The guard reads the door's English name on a bare un/una qty-1 line, and getBareQueryDefault() reads a word inside
 * each of these dish names as the food: `cooked oatmeal` -> the DRY oats default (40 g), `cheese` -> 1 oz (28 g) for a
 * burrito, an omelet and a soup. Measured live on deploy 82 (warm nosave, 2026-12-09): `una avena con leche` 40 g where
 * `una taza de avena con leche` bills 240 g, and the record both win
 * (fs_112745332)
 * bills 240 g on its own default serving, which the guard capped. `un burrito de frijoles con queso` 28 g on
 * OFF 0096636545459, which billed 226.8 g (package_count_own, half the plural's 453.6 g) on deploy 80, before #905 gave
 * the line a door name. Census (the table x the lexicon, offline): these 4 are every door name the lexicon misreads;
 * `salt` (2.5 g) and the drinks (`banana milk`, `chocolate milk`, `green juice`, `watermelon juice`: 240 g) read right
 * and keep the guard. An English line typed as one of these names is NOT a door name (the line itself must be the
 * door's Spanish input), so `cooked oatmeal` and `a bean and cheese burrito` bill as before. The line is read as typed
 * AND with its Spanish diminutives folded (foldSpanishDiminutives(), the parser's own list): the parser folds them before
 * the door reads parsed.name, so `un caldito de queso`, `un burrito de frijolitos con queso` and `una avena con lechita`
 * reach these names too (refute-barecountdoor: `un caldito de queso` is in the s485 adversary set and billed 28 g).
 */
const BARE_LEXICON_MISREADS: ReadonlySet<string> = new Set(['cooked oatmeal', 'bean and cheese burrito', 'cheese omelet', 'potato cheese soup']);

/** True when `name` is a BARE_LEXICON_MISREADS name AND the door produced it from `line` (as typed, or diminutive-folded). */
export function isDoorNameTheBareLexiconMisreads(name: string, line: string): boolean {
    const n = (name || '').trim().toLowerCase();
    if (!BARE_LEXICON_MISREADS.has(n) || !line) return false;
    const folded = foldSpanishDiminutives(line.trim().split(/\s+/)).join(' ');
    return [line, folded].some((l) => {
        const out = rewriteSpanishStapleNames(l);
        return out !== l && out === n;
    });
}

/**
 * SEAT 2 (s481 ES-ANSWER): the whole-name tier on the normalize model's answer (normalized_name or canonical_base).
 * `answer` is rewritten only when it is a member (one optional article) AND `line`, the user's own line, holds the
 * member's words (folded, whole words); otherwise it is returned byte-identical. The phrase tier is not read here:
 * it already rewrites the line wherever the phrase stands, so the model never sees one. See the module header.
 * s490 TOAST-EN (one twin, the other way): a counted or bare `pan tostado` line keeps its Spanish name when the model
 * answers an English toast name. #931 bills a counted piece of the packaged crisp toast on the record the Spanish name
 * wins (floor_spoon_seed, 9 g a piece, Diego item 37), but the Spanish normalize draws the name: live on deploy 87
 * (warm nosave, 2026-12-11), `un pan tostado` answered `pan tostado` (9 g), `toast` (a toast record's 23.3 g label) and
 * `toasted bread` (an OFF record whose label is a whole sandwich, 326 g); `dos panes tostados` answered `toasted bread
 * slices` (a bread-slices record, 170 g). The line must be the whole name (one count word at most), and the answer one
 * of TOAST_ANSWER's English toast names; `una tostada`, `pan tostado con mantequilla` and every English line are untouched.
 * s490 TOAST-TOSTADAS: the same pull-back for a Spanish answer that names another food. Live (MappingEventLog, all time to
 * 2026-12-11), `dos panes tostados` answered `panes tostados` 14 of 17 sends (6 of them warm nosave probes), `tostadas`
 * once (a tostada record, 100 g, a cache hit on deploy 89) and `tostones` once (fried plantain, off_7709213239346, 140 g,
 * deploy 90). No AiNormalizeCache row or LearnedSynonym holds the line: the model draws it per send. A tostada or a tostón is never toast, so on a toast
 * line the answer goes back to the Spanish name; `una tostada`, `tostones` and `dos tostadas` (no `pan`) are untouched.
 * s490 TOAST-LINE-AGREE: every line isCountedToastLine() accepts (counted-toast-escape.ts) is a TOAST_LINE line too. Since
 * #942 a count of two to four may name either number (`dos pan tostado`, `3 pan tostado`, `2 pan tostados`) and the
 * singular ones go to the Spanish normalize, but before this row 21 of the 31 counted forms got no pull-back, so a
 * `toast` / `toasted bread` / `tostadas` draw (all three drawn for toast lines, MappingEventLog) kept its record. The
 * answer goes back to the name the line ends in: `pan tostado`, or `panes tostados` when the line says `panes`.
 */
const TOAST_LINE = /^\s*(?:(?:un|uno|1)\s+)?pan\s+tostado\s*$|^\s*(?:(?:unos|dos|tres|cuatro|[2-4])\s+pan(?:es)?\s+tostados?|panes\s+tostados)\s*$/;
const TOAST_ANSWER = /^\s*(?:(?:a|an|one|two|three|four|[1-4])\s+)?(?:(?:slices?|pieces?)\s+of\s+)?(?:toasts?|toasted\s+bread(?:\s+slices?)?|tostadas?|tostones|toston)\s*$/;
export function rewriteSpanishStapleAnswer(answer: string, line: string): string {
    if (!answer) return answer;
    const typedLine = fold(line || '').toLowerCase();
    if (TOAST_LINE.test(typedLine) && TOAST_ANSWER.test(fold(answer).toLowerCase())) {
        return /\bpanes\b/.test(typedLine) ? 'panes tostados' : 'pan tostado';
    }
    const whole = fold(answer).match(WHOLE_NAME);
    if (!whole) return answer;
    const key = whole[1].toLowerCase().replace(/\s+/g, ' ');
    const english = SPANISH_STAPLE_WHOLE_NAMES[key];
    if (!english) return answer;
    const typed = new RegExp(`(?:^|[^a-z0-9])${key.replace(/ /g, '\\s+')}(?:$|[^a-z0-9])`);
    if (!typed.test(typedLine)) return answer;
    if (BARE_SALAD_KEYS.has(key) && !isPlainSaladLine(typedLine, key)) return answer;
    return english;
}

/**
 * s490 NAMED-SALAD-GUARD (Diego item 42b, queued with SALAD-ID): a bare `salad` / `ensalada` ANSWER reaches the
 * `garden salad` twin only when the user's line is itself a plain salad: the key once, every other word an article, a
 * count or weight, a size, a portion or a plain-salad word (PLAIN_SALAD_WORDS), `sin aderezo` / `no dressing` allowed.
 * A named line keeps the model's bare answer, as before SALAD-ID: MappingEventLog (2026-12-11) holds `egg salad` ->
 * `salad` (4 sends, 2026-07/08) and `salad with chicken` -> `salad` (1, 2026-07), none since; `ensalada de pollo`, `tuna salad`,
 * `ensalada cesar` and every other named salad are held back the same way. A Spanish `con` tail never reaches this test whole:
 * splitSpanishCon() hands `una ensalada pequena con aguacate` over as `una ensalada pequena` + `aguacate`. Seat 1 reads whole names only.
 */
const BARE_SALAD_KEYS: ReadonlySet<string> = new Set(['ensalada', 'salad',
    // s490 SALAD-PLURAL-ID: the plural keys too; a two-word key never counts once as one word, so its answer keeps its name here.
    'ensaladas', 'ensaladas grandes', 'ensaladas medianas', 'ensaladas medianos', 'ensaladas pequenas', 'ensaladas chicas']);
const PLAIN_SALAD_WORDS: ReadonlySet<string> = new Set([
    'a', 'an', 'the', 'one', 'my', 'un', 'una', 'uno', 'la', 'el', 'mi', 'de', 'of',
    'g', 'gr', 'grs', 'gramos', 'grams', 'oz',
    'media', 'medio', 'half', 'poquito', 'poquita', 'poco', 'bastante', 'little', 'bit', 'some',
    'plato', 'platos', 'platito', 'plate', 'plates', 'tazon', 'taza', 'tazas', 'bowl', 'bowls', 'cup', 'cups', 'porcion', 'porciones',
    'portion', 'serving', 'servings', 'orden', 'order', 'side',
    'grande', 'pequena', 'pequeno', 'chica', 'chico', 'mediana', 'mediano', 'large', 'small', 'medium', 'big',
    'homemade', 'casera', 'restaurant', 'garden', 'green', 'verde', 'mixta', 'mixed', 'mix', 'spring', 'lettuce', 'lechuga',
    'simple', 'plain',
]);
const NO_DRESSING = /\b(?:sin|no|without)\s+(?:aderezo|dressing)\b/g;
const COUNT_OR_WEIGHT = /^\d+(?:[.,]\d+)?(?:g|gr|oz)?$/;

/** True when `typedLine` (folded, lower case) is the bare salad `key` with plain words only around it. */
function isPlainSaladLine(typedLine: string, key: string): boolean {
    const words = typedLine.replace(NO_DRESSING, ' ').split(/[^a-z0-9.,]+/).map((w) => w.replace(/[.,]+$/, '')).filter(Boolean);
    return words.filter((w) => w === key).length === 1
        && words.every((w) => w === key || PLAIN_SALAD_WORDS.has(w) || COUNT_OR_WEIGHT.test(w));
}
