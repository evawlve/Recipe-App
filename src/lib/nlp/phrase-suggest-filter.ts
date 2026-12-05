/**
 * The rules for "a shorter way to say this food" (s480 SUGGEST-PHRASES). THE MODEL PROPOSES, THIS FILE
 * DECIDES: a saved phrase answers every later line that matches it, so one that is too wide logs the
 * wrong food silently. Dropping a fine idea costs one idea; "none is safe" is a valid answer.
 *
 * Pure: no clock, no I/O, no model. It also contains the prompt: whatever a hostile food name makes the
 * model say, what leaves here is at most `MAX_PHRASES` phrases of 2 to `MAX_WORDS` words, built from the
 * caller's own words plus at most ONE other word (`foreignWordIsFine()`).
 *
 * NOT HERE: "this phrase is already saved for another food". The picks live on the phone, so the phone
 * checks that, after the answer.
 *
 * Words are compared folded (`phrase-fold.ts`) and without accents. The PHONE keeps accents apart, so
 * this is the stricter side: `platano macho` is not offered to someone who typed `plátano macho`.
 */
import { foldPhraseToken, phraseTokens } from './phrase-fold';
import { MANY_BRAND_WORDS } from './phrase-suggest-common';

export interface PhraseSuggestInput {
  name: string;
  brand: string | null;
  /** What the person typed, portion already removed by the phone; null when the food came from search. */
  typed: string | null;
}

export type PhraseDropReason =
  | 'not_text' | 'too_long' | 'one_word' | 'portion' | 'dangling' | 'covered' | 'foreign'
  | 'too_broad' | 'brand_only' | 'lost_claim' | 'lost_flavour' | 'other_food';

export const MAX_PHRASES = 3;
/** One more than the phone's own rule (`shorter-phrases.ts`, 4): Spanish spends a word on `de`. */
export const MAX_WORDS = 5;
export const MAX_PHRASE_CHARS = 40;
/** A model that ignores "at most five" cannot make this loop long. */
const MAX_CANDIDATES = 10;

const plain = (word: string): string => word.normalize('NFD').replace(/\p{M}+/gu, '');
/** Labels carry marks nobody types (`Oreo\u00ae`); the fold would keep them in the word. */
const wordsOf = (text: string | null): string[] => phraseTokens((text ?? '').replace(/[\u00ae\u2122\u00a9]/g, '')).map((w) => plain(foldPhraseToken(w)));
/** The fold drops an `s`, so a Spanish `-es` plural (`frijoles`) keeps an `e` its singular never had: the lists hold both. */
const setOf = (words: string): ReadonlySet<string> =>
  new Set(wordsOf(words).flatMap((w) => (/[dlnrz]$/.test(w) ? [w, `${w}e`] : [w])));

const JOINING = setOf('a and at by for from in n of on or the to with al con de del e el en la las lo los o para por un una y');
const ARTICLES = setOf('a an the un una el la los las');
/** Words that say how a product is made or sold, not which food it is. `free`, `zero`... are also CLAIMS. */
const DESCRIBING = setOf(`
  added all alternative artificial authentic baked based bebible blast blend blended brand classic complete cooked cultured dairy dessert
  dinner drinkable enriched energy extra filtered flavor flavored flavour flavoured fluid food fortified fresh frozen giant
  go gourmet great homemade homestyle ingredient instant jumbo kid large layered loaded long made max medium nature natural
  naturally new nutrition nutritional old organic original plain plant plus premium probiotic pro pure raw ready real regular
  rich roasted simple simply small smooth soft sport sports squeezed strained style supreme thick toasted traditional ultra
  unsalted variety vegan vitamin workout
  casero clasico cocido congelado fresco grande mediano natural organico original pequeno puro sabor tradicional
`);
/** A claim that makes it a DIFFERENT product from the one without it: Diego's ruling, modifier beats brand. */
const CLAIMS = setOf(`
  diet zero light lite free reduced less low lowfat no non nonfat skim skimmed unsweetened sugarfree fatfree decaf lean
  cero dieta ligero ligera descremada descremado semidescremada desnatada desnatado descafeinado deslactosada sin without
`);
/** WHAT a claim is about: `fat free` does not stand in for `sugar free`, nor `caffeine free` for `zero`. */
const ABOUT: ReadonlyMap<string, string> = new Map(([
  ['sugar', 'sugar azucar calorie caloria diet dieta zero cero sugarfree unsweetened'],
  ['fat', 'fat grasa nonfat lowfat fatfree skim skimmed descremada descremado semidescremada desnatada desnatado'],
  ['lactose', 'lactose lactosa dairy deslactosada'], ['caffeine', 'caffeine cafeina decaf descafeinado'],
  ['sodium', 'sodium sodio salt sal'], ['light', 'light lite ligero ligera'],
] as const).flatMap(([about, words]) => wordsOf(words).map((w): [string, string] => [w, about])));
/** The size or the make on the menu: `whopper` is not `whopper jr`, `chicken sandwich` is not the spicy one. */
const VARIANTS = setOf(`
  double triple jr junior mini small medium large big mega jumbo giant thin stuffed stuf spicy crispy grilled supreme deluxe doble picante
`);
const COUNTS = setOf(`
  half quarter one two three four five six seven eight nine ten dozen couple few some my about
  bag bottle bowl box can carton container cup glass gram handful jar ounce oz pack package packet piece pint pound pouch
  scoop serving slice spoon spoonful stick tablespoon tbsp teaspoon tsp tub
  mi medio media dos tres cuatro cinco seis unos unas bolsa bote botella caja cucharada cucharadita lata paquete pedazo
  pieza plato porcion puno rebanada scoop sobre taza vaso
`);
/** Words that name a food by themselves: the KIND of thing it is. */
const KINDS = setOf(`
  bacon bagel bar beef beer beverage biscuit bite bowl bread brew brownie bun burger burrito butter cake candy cereal cheese chicken
  chip coffee cookie cracker cream creamer cup dip donut doughnut dressing drink egg fish fry granola gum gummy ham hummus jam
  jelly jerky juice ketchup latte lemonade mac macaroni mayo mayonnaise meat milk milkshake muffin mustard noodle nugget oatmeal oil omelet omelette pancake
  pasta pastry pie pizza popcorn pork potato powder pretzel pudding quesadilla rice roll salad salmon salsa sandwich sauce
  sausage shake shrimp smoothie snack soda soup spaghetti spread steak stew sub syrup taco tea toast tofu tortilla tuna turkey
  waffle water wine wing wrap yoghurt yogurt
  aceite agua arroz atun avena barra barrita batido bebida bolillo botana cafe caldo carne cerdo cereales crema dulce ensalada
  frijol galleta hamburguesa helado huevo jamon jugo leche licuado malteada mantequilla mayonesa nieve paleta pan papa papita
  pastel pavo pescado pollo polvo pure queso refresco res salchicha sopa te torta tostada yogur
`);
/** Flavours, ingredients and cuts: they narrow a phrase but never make it one product's own. */
const PLAIN_FOODS = setOf(`
  alfredo almond apple apricot avocado banana barbecue basil bbq bean berry birthday black blackberry blue blueberry bran breakfast
  breast broccoli brown buffalo buttermilk butterscotch butternut caesar cajun cappuccino caramel carrot cashew cauliflower chai cheddar cheesecake
  cheesy cherry chewy chia chickpea chile chili chip chocolate chunk chunky cinnamon cocoa coconut cola cold concord corn crab
  cranberry creamy creme crisp crispy crunchy crust cucumber dark deli double dough espresso fat fiber firm flake flatbread flax
  french fried fruit fruity fudge garlic ginger glazed grain grape grapefruit greek green grilled ground hazelnut herb honey hot iced
  ice italian jalapeno kale kernel lactose lemon lentil lime limeade lobster macadamia mandarin mango maple marshmallow matcha
  mexican mild mini mint mix mixed mocha mozzarella multigrain mushroom noir nut oat olive onion orange parmesan passionfruit
  pea peach peanut pear pecan pepper peppermint pepperoni pesto pickle pineapple pistachio plum pomegranate pot potato protein provolone
  pumpkin queso quinoa raisin ranch raspberry red rib rye salt salted salty savory sea seasoned seed sesame shredded skinless
  sliced smoked smore sour sourdough soy spice spiced spicy spinach split sriracha strawberry string sugar sunflower sweet
  sweetened swiss tangerine tart tender teriyaki thin thick tikka toasted tomato trail tropical vanilla vegetable veggie
  walnut watermelon wheat whey whip whipped white whole wild yellow zucchini
  adobada aguacate ajo almendra amaranto arandano asada asado avellana azucar blanco blanca cacahuate cajeta calabaza caliente
  canela cebolla chabacano chipotle coco durazno entera entero espinaca fresa frambuesa frio frita frito fruta granada grasa
  griego guayaba integral jamaica jitomate limon macho maiz mango manzana miel molida mora naranja negro negra nopal nuez papa
  pastor pechuga picante pina pistache platano proteina rojo roja sal sandia tamarindo tomate trigo uva vainilla verde verdura
  zanahoria
`);
/** Two words for ONE thing: `vanilla ice cream` narrows no further than `vanilla yogurt` does. */
const ONE_THING = new Set([...`
  almond milk,brown rice,chicken breast,chicken noodle,chicken sandwich,chocolate chip,cold brew,cookie dough,corn flake,cream cheese,
  egg white,energy drink,french fry,french toast,greek yogurt,grilled cheese,grilled chicken,ground beef,honey nut,hot chocolate,
  hot dog,hot sauce,ice cream,iced coffee,iced tea,oat milk,orange chicken,orange juice,peanut butter,protein bar,protein powder,
  protein shake,sour cream,string cheese,turkey breast,white rice,whole grain,whole milk,whole wheat,yogur griego,pan integral
`.split(',')].map((pair) => wordsOf(pair).join(' ')));
/** Two words for a KIND, flavour not said: beside a brand they are the whole shelf (`quaker rice cakes`, `quest protein bar`). */
const SHELF_PAIRS = new Set([...`
  almond milk,chicken sandwich,cold brew,energy drink,greek yogurt,iced coffee,iced tea,ice cream,oat milk,protein bar,protein powder,
  protein shake,string cheese,whole milk,yogur griego,rice cake,potato chip,tortilla chip,corn chip,fruit bar,granola bar,cereal bar,energy bar,snack bar,fruit snack,beef jerky,pancake mix,
  sparkling water,protein pancake
`.split(',')].map((pair) => wordsOf(pair).join(' ')));

/** An amount of fat or sugar spelled as a number (`0%`, `2%`) is a claim too. */
const isClaim = (w: string): boolean => CLAIMS.has(w) || /^\d+(?:\.\d+)?%$/.test(w);
const isContent = (w: string): boolean => !JOINING.has(w) && !DESCRIBING.has(w) && !isClaim(w) && !COUNTS.has(w) && !/^[\d.]+$/.test(w);
const isGeneric = (w: string): boolean => KINDS.has(w) || PLAIN_FOODS.has(w);

/**
 * The word that says what the food IS. Spanish puts it first (`barra de cereal` is a bar), English last (`cereal bar`);
 * in a label's comma list the first part that has one wins (`Rice Cakes, Caramel Corn`).
 */
function kindOf(text: string | null, whole: boolean): string | null {
  for (const part of (text ?? '').split(/[,(;|]/)) {
    const words = wordsOf(part.replace(/&/g, ' and '));
    const lastAt = words.reduce((at, w, i) => (KINDS.has(w) ? i : at), -1);
    // `macaroni and cheese` is macaroni; in `cookies and cream protein bar` and `peanut butter and grape jelly sandwich` the
    // kind comes after the pair.
    const first = words.find((w, i) => KINDS.has(w)
      && (/^(?:de|con|with)$/.test(words[i + 1] ?? '') || (/^(?:and|y)$/.test(words[i + 1] ?? '') && lastAt <= i + 2)));
    if (first) return first;
    // In a short PHRASE only the last word can be the kind: `chips ahoy` and `rice krispies` are names.
    if (whole) return KINDS.has(words[words.length - 1] ?? '') ? words[words.length - 1] : null;
    const last = words.filter((w) => KINDS.has(w)).pop();
    if (last) return last;
  }
  return null;
}

/** In the food lists, but they tell no flavour. */
const NO_FLAVOUR = setOf('protein fat fiber sugar salt salted chunk chunky chewy creamy crunchy sliced seasoned grain double fibra grasa proteina azucar sal');
const SHORT_FORMS = new Set(['mayo mayonnaise', 'mac macaroni']);

/** The same word, shortened or misheard: `choc` / chocolate, `captain` / cap'n, `coke` / coca, `yogur` / yogurt. */
function soundsLike(word: string, other: string): boolean {
  if (word === other) return true;
  const [short, long] = word.length <= other.length ? [word, other] : [other, word];
  // The shorter one must not be a food of its own: `pea` is not `peanut`, `grape` is not `grapefruit`, `lemon` is not `lemonade`.
  if (short.length >= 3 && long.startsWith(short)) {
    return !isGeneric(short) || (short.length >= 4 && long.length - short.length === 1) || SHORT_FORMS.has(`${short} ${long}`);
  }
  if (isGeneric(word) || isGeneric(other)) return false;
  let same = 0;
  while (same < word.length && same < other.length && word[same] === other[same]) same += 1;
  // A long word that only STARTS alike is another brand (`cheerios` / cheetos, `gatorlyte` / gatorade), unless it is a pet name.
  return (same >= 3 && (short.length <= 4 || (short.endsWith('y') && same >= short.length - 2)))
    || (same === 2 && word.length === other.length && word.length <= 5);
}

interface Source {
  words: string[];
  set: Set<string>;
  nameWords: string[];
  brandWords: string[];
  brand: Set<string>;
  typedWords: string[];
}

function sourceOf(input: PhraseSuggestInput): Source {
  const nameWords = wordsOf(input.name);
  const brandWords = wordsOf(input.brand);
  const typedWords = wordsOf(input.typed);
  const set = new Set<string>();
  for (const list of [nameWords, brandWords, typedWords]) {
    // `cheez it` also grounds `cheezit`, and `cocacola` is grounded by `coca cola`.
    list.forEach((w, i) => { set.add(w); if (i > 0) set.add(list[i - 1] + w); });
  }
  return { words: [...nameWords, ...brandWords, ...typedWords], set, nameWords, brandWords, brand: new Set(brandWords), typedWords };
}

/** The initials of two or three neighbouring words: `pb` for peanut butter, `tj` for Trader Joe's. */
function isInitials(word: string, words: string[]): boolean {
  if (word.length < 2 || word.length > 3) return false;
  return words.some((_, i) => words.slice(i, i + word.length).map((w) => w[0]).join('') === word);
}

/** Which source word this one stands for; null when it stands for none. */
const standsFor = (word: string, src: Source): string | null =>
  src.set.has(word) ? word : src.words.find((s) => soundsLike(word, s)) ?? null;

/**
 * The one word the food did not give us. A shortening of one it did, or the plain word for the kind when the food names
 * none (`triple zero yogurt`). Never a flavour, a claim, a number or another brand: each of those names another food.
 */
function foreignWordIsFine(word: string, src: Source, foodKinds: ReadonlyArray<string | null>): boolean {
  if (/\d/.test(word) || isClaim(word) || COUNTS.has(word)) return false;
  if (KINDS.has(word)) return foodKinds.every((k) => k === null) || src.words.some((s) => soundsLike(word, s));
  return src.words.some((s) => soundsLike(word, s)) || isInitials(word, src.words);
}

/** `chick fil a` ends in a joining word and is whole. */
const endsTheBrand = (words: string[], src: Source): boolean =>
  src.brandWords.length > 0 && words.join(' ').endsWith(src.brandWords.join(' '));

/** The claims and the sizes or makes in a line, each by what it is about. */
function saidBy(words: string[], src: Source): Set<string> {
  const said = new Set<string>();
  words.forEach((w, i) => {
    if (VARIANTS.has(w) && !src.brand.has(w)) said.add(w);
    if (!isClaim(w)) return;
    const beside = w === 'free' ? words[i - 1] : words[i + 1];
    // `zero`, `diet`, `light`, `nonfat` say it alone; `free`, `no`, `low`, `sin` need the word beside them.
    if (/^\d/.test(w)) said.add('fat');
    else said.add((/^(?:zero|cero)$/.test(w) ? ABOUT.get(beside ?? '') : undefined) ?? ABOUT.get(w) ?? ABOUT.get(beside ?? '') ?? beside ?? w);
  });
  return said;
}

/** The words the person types minus the brand's: what the sheet already offers beside the typed phrase (`brandlessKeyFor()`). */
const withoutBrand = (words: string[], src: Source): string => words.filter((w) => !src.brand.has(w)).join(' ');

/** `null` = keep it. The order is the order of the cheapest, most certain reasons first. */
export function whyNotPhrase(raw: unknown, input: PhraseSuggestInput): PhraseDropReason | null {
  if (typeof raw !== 'string') return 'not_text';
  const text = raw.trim();
  if (!text || !/^[\p{L}\p{M}\p{N}\s%.&'\u2018\u2019/-]+$/u.test(text)) return 'not_text';
  if (text.length > MAX_PHRASE_CHARS) return 'too_long';
  const words = wordsOf(text);
  if (words.length > MAX_WORDS) return 'too_long';
  if (words.length < 2 || words.every((w) => w.length < 3)) return 'one_word';

  const src = sourceOf(input);
  // A count, a container or an article: the phone strips those off a line before it looks a phrase up. One that is in
  // the product's own name stays (`peanut butter cups`, `5 hour energy`).
  if (words.some((w) => (COUNTS.has(w) || /^\d/.test(w)) && !src.nameWords.includes(w) && !src.brand.has(w))) return 'portion';
  const opensTheName = words[0] === src.nameWords[0] || words[0] === src.brandWords[0];
  if (ARTICLES.has(words[0]) && !opensTheName) return 'portion';
  if ((JOINING.has(words[0]) && !opensTheName) || (JOINING.has(words[words.length - 1]) && !endsTheBrand(words, src))) return 'dangling';

  const key = words.join(' ');
  if (key === src.typedWords.join(' ') || key === withoutBrand(src.typedWords, src)) return 'covered';

  const foodKinds = [kindOf(input.name, false), kindOf(input.typed, false)];
  const foreign = words.filter((w) => !src.set.has(w) && !JOINING.has(w));
  if (foreign.length > 1 || foreign.length === words.length) return 'foreign';
  if (!foreign.every((w) => foreignWordIsFine(w, src, foodKinds))) return 'foreign';
  // `mcdonalds burger`: a brand and a kind the model guessed. The guess needs one of the food's own words beside it.
  if (foreign.some((w) => KINDS.has(w)) && words.every((w) => src.brand.has(w) || foreign.includes(w) || JOINING.has(w))) return 'foreign';

  // TOO BROAD: at most two food words and nothing that is this product's own (`rice cakes`, `greek yogurt`, `yogur griego`).
  const content = words.filter((w) => isContent(w) || (src.brand.has(w) && !JOINING.has(w)));
  const wholeBrand = src.brandWords.length > 0 && src.brandWords.every((w) => words.includes(w));
  const own = content.filter((w) => (wholeBrand && src.brand.has(w))
    || (!isGeneric(standsFor(w, src) ?? w) && !isInitials(w, src.words.filter(isGeneric))));
  const things = content.length - content.filter((w, i) => ONE_THING.has(`${content[i - 1]} ${w}`)).length;
  if (own.length === 0 && things <= 2) return 'too_broad';
  // Two words, one of them this food's kind and neither the brand's, are a category whatever the other is (`atlantic
  // salmon`, `frijoles refritos`). This rule does not depend on the word lists above knowing the other word.
  const known = foodKinds.filter((k): k is string => k !== null);
  const ownBrandWord = (w: string): boolean => isInitials(w, src.brandWords)
    || src.brandWords.some((b) => isContent(b) && !isGeneric(b) && soundsLike(w, b));
  if (content.length <= 2 && !wholeBrand && words.some((w) => known.includes(w)) && !words.some(ownBrandWord)) return 'too_broad';

  // EVERY CLAIM and every size or make the person says must stay: `coca cola` is not `coca cola zero`. What they typed decides;
  // without it, the name.
  const said = saidBy(words, src);
  const theirs = src.typedWords.length > 0 ? src.typedWords : src.nameWords;
  if ([...saidBy(theirs, src)].some((about) => !said.has(about))) return 'lost_claim';
  // What the name says it comes WITH is part of it: `sausage mcmuffin` is not the one with egg.
  if (src.nameWords.some((w, i) => /^(?:with|con)$/.test(src.nameWords[i - 1] ?? '') && isGeneric(w) && theirs.includes(w) && !words.includes(w))) return 'lost_claim';

  // BRAND AND KIND ALONE answer for the whole shelf (`trader joes`, `pan bimbo`), unless that is already how the person says
  // it (`captain crunch` for someone who typed `captain crunch cereal`) or, with nothing typed, all the name says. Only the
  // KIND itself is free: `beef` in `beef tacos` and a claim both tell one product from the next.
  const shelfPair = (a: string | undefined, b: string | undefined): boolean =>
    !!a && !!b && SHELF_PAIRS.has(`${a} ${b}`) && (known.includes(a) || known.includes(b));
  const inShelfPair = (list: string[], i: number): boolean => shelfPair(list[i - 1], list[i]) || shelfPair(list[i], list[i + 1]);
  const shelfKind = known.slice(0, 1);
  const onlyShelf = (list: string[], pairs: boolean): boolean =>
    list.every((w, i) => (pairs && inShelfPair(list, i)) || src.brandWords.some((b) => soundsLike(w, b)) || shelfKind.includes(w) || (!isContent(w) && !isClaim(w)));
  if (onlyShelf(words, true) && !onlyShelf(theirs, false)) return 'brand_only';
  // THE FLAVOUR the person says (`halo top vanilla`): a word of it has to be there, or a word of the name that they did not say
  // and that is no food word (`la croix pamplemousse` for `la croix grapefruit`).
  const hasFlavour = (list: string[]): boolean => list.some((w, i) => isGeneric(w) && !NO_FLAVOUR.has(w) && !src.brand.has(w)
    && !shelfKind.includes(w) && !inShelfPair(list, i));
  const tellsItApart = (w: string): boolean => isInitials(w, src.words.filter(isGeneric))
    || (isContent(w) && !isGeneric(w) && !src.brand.has(w) && src.nameWords.includes(w) && !src.typedWords.includes(w));
  if (hasFlavour(theirs) && !hasFlavour(words.map((w) => standsFor(w, src) ?? w)) && !words.some(tellsItApart)) return 'lost_flavour';

  // ANOTHER FOOD: it ends in a kind this food is not (`raspberry lemonade` for a fruit bar, `quaker rice` for rice cakes).
  const kind = kindOf(text, true);
  // `cookies and creme` is a flavour here, not a cookie: it opens an `X and Y` the food itself has.
  const opensAPair = (line: string): boolean => new RegExp(`(?:^| )${kind} (?:and|y) `).test(wordsOf(line.replace(/&/g, ' and ')).join(' '));
  const flavourPair = !!kind && opensAPair(text) && opensAPair(input.name);
  if (!flavourPair && kind && !src.brand.has(kind) && known.length > 0 && !known.some((k) => words.some((w) => soundsLike(w, k)))) return 'other_food';

  // THE SHELF (s481): flavour, kind and describing words only, so every brand's version answers to it (`teriyaki beef
  // jerky`, `birthday cake protein bar`, `spicy nacho chips`). It needs the brand, or a word of the name that is this
  // product's own: one no word list here knows AND that few brands use (`MANY_BRAND_WORDS`), such as `uncrustables`.
  // Last, so every reason above keeps its phrases.
  const brandHere = (w: string): boolean => (src.brand.has(w) && (wholeBrand || (isContent(w) && !isGeneric(w)))) || ownBrandWord(w);
  const ownHere = (w: string): boolean => own.includes(w) && !MANY_BRAND_WORDS.has(standsFor(w, src) ?? w);
  if (!words.some((w) => brandHere(w) || ownHere(w))) return 'too_broad';
  return null;
}

/** The words as the phone shows them: lower case, one space, straight apostrophes. The phone makes its own key. */
const shown = (text: string): string => text.trim().toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ');

export interface PhraseFilterResult {
  phrases: string[];
  dropped: Array<{ phrase: string; reason: PhraseDropReason | 'duplicate' | 'over_the_limit' }>;
}

export function filterPhrases(candidates: readonly unknown[], input: PhraseSuggestInput): PhraseFilterResult {
  const phrases: string[] = [];
  const dropped: PhraseFilterResult['dropped'] = [];
  const seen = new Set<string>();
  for (const raw of candidates.slice(0, MAX_CANDIDATES)) {
    const reason = whyNotPhrase(raw, input);
    const key = typeof raw === 'string' ? wordsOf(raw).join(' ') : '';
    if (reason) dropped.push({ phrase: String(raw), reason });
    else if (seen.has(key)) dropped.push({ phrase: String(raw), reason: 'duplicate' });
    else if (phrases.length === MAX_PHRASES) dropped.push({ phrase: String(raw), reason: 'over_the_limit' });
    else { seen.add(key); phrases.push(shown(raw as string)); }
  }
  return { phrases, dropped };
}

/** A plain food ("Banana", "Whole milk") is already as short as it gets: no model call. The phone hides the button too. */
export function isPlainFood(input: PhraseSuggestInput): boolean {
  if (input.brand && wordsOf(input.brand).length > 0) return false;
  const content = wordsOf(input.name).filter(isContent);
  return content.length <= 2 && content.every(isGeneric);
}
