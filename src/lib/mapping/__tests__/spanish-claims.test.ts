/**
 * s483 ES-CLAIM: restoreSpanishClaims() (spanish-claims.ts). Every TARGET row is a Spanish line and a model
 * answer measured on 2026-12-07 (10 fresh normalize draws per line, or the live build's MappingEventLog
 * normalizedForm); every CONTROL row must stay byte-identical: a drink you sweeten yourself, an answer that
 * kept the claim in any spelling, a line with no Spanish claim, an English line.
 */
import { restoreSpanishClaims, SPANISH_CLAIM_ADDIN_HEADS, SPANISH_CLAIM_PRODUCT_HEADS } from '../spanish-claims';

describe('restoreSpanishClaims(): a dropped Spanish product claim comes back', () => {
    it.each([
        // brand sodas: `zero sugar` after the name (the records read `... Zero Sugar`)
        ['coca sin azúcar', 'coca', 'coca zero sugar'],
        ['una coca cola sin azúcar', 'coca cola', 'coca cola zero sugar'],
        ['coca-cola sin azúcar', 'coca-cola', 'coca-cola zero sugar'],
        ['pepsi sin azúcar', 'pepsi', 'pepsi zero sugar'],
        ['sprite sin azúcar', 'sprite', 'sprite zero sugar'],
        ['fanta sin azúcar', 'fanta', 'fanta zero sugar'],
        ['una coca cola de dieta', 'coca cola', 'diet coca cola'],
        // milks: `unsweetened` (the records read `Unsweetened Soy Milk`)
        ['leche de soya sin azúcar', 'soy milk', 'unsweetened soy milk'],
        // generic products: the English claim before the name
        ['refresco sin azúcar', 'soda', 'sugar free soda'],
        ['gelatina sin azúcar', 'gelatin', 'sugar free gelatin snack'],
        ['gelatina sin azúcar', 'gelatin dessert', 'sugar free gelatin dessert'],
        ['yogur sin azúcar', 'yogurt', 'sugar free yogurt'],
        ['un yogur griego sin azúcar', 'greek yogurt', 'sugar free greek yogurt'],
        ['yogur natural sin azúcar', 'natural yogurt', 'sugar free natural yogurt'],
        ['chocolate sin azúcar', 'chocolate', 'sugar free chocolate'],
        ['galletas sin azúcar', 'cookies', 'sugar free cookies'],
        ['mermelada de fresa sin azúcar', 'strawberry jam', 'sugar free strawberry jam'],
        ['una cerveza sin alcohol', 'beer', 'non alcoholic beer'],
        ['yogur griego sin grasa', 'yogurt', 'fat free yogurt'],
        ['leche alpura deslactosada', 'milk', 'lactose free milk'],
        ['queso cottage bajo en grasa', 'cottage cheese', 'low fat cottage cheese'],
        // juices: `no sugar added` after the name (a sugar-free juice query won a with-sugar juice)
        ['jugo de naranja sin azúcar', 'orange juice', 'orange juice no sugar added'],
        ['jugo sin azúcar añadida', 'juice', 'juice no sugar added'],
        // r2 (refute-esclaim): a food that merely names milk takes the general claim, never `unsweetened`
        ['chocolate de leche sin azúcar', 'milk chocolate', 'sugar free milk chocolate'],
        ['gelatina de leche sin azúcar', 'milk gelatin', 'sugar free milk gelatin'],
        ['leche de coco sin azúcar', 'coconut milk', 'unsweetened coconut milk'],
        // r2: a claim before the joiner is the head's own
        ['yogur sin azúcar con fruta', 'yogurt with fruit', 'sugar free yogurt with fruit'],
        ['mermelada sin azúcar', 'marmalade', 'sugar free marmalade'],
    ])('%s -> model %s -> %s', (line, answer, repaired) => {
        const r = restoreSpanishClaims(line, answer);
        expect(r.restored).toBe(repaired);
        expect(r.added.length).toBe(1);
    });

    it('one claim per phrase: `sin azúcar añadida` is no sugar added, not also sugar free', () => {
        expect(restoreSpanishClaims('jugo sin azúcar añadida', 'apple juice').added).toEqual(['no sugar added']);
    });
});

describe('restoreSpanishClaims(): byte-identical controls', () => {
    it.each([
        // drinks and dishes you sweeten yourself (the add-in reading, right today)
        ['café sin azúcar', 'coffee'],
        ['un café sin azúcar', 'cafe'],
        ['té sin azúcar', 'tea'],
        ['un té de manzanilla sin azúcar', 'chamomile tea'],
        ['un capuchino sin azúcar', 'cappuccino'],
        ['un café americano sin azúcar', 'café americano'],
        ['café con leche sin azúcar', 'coffee with milk'],
        ['café con leche sin azúcar', 'cafe con leche'],
        // the ambiguous middle, default = today's reading (digest §6)
        ['avena sin azúcar', 'oats'],
        ['atole sin azúcar', 'atole'],
        ['licuado de plátano sin azúcar', 'banana smoothie'],
        ['licuado sin azúcar', 'licuado'],
        ['agua de jamaica sin azúcar', 'agua de jamaica'],
        ['agua de sabor sin azúcar', 'flavored water'],
        ['limonada sin azúcar', 'limonada'],
        ['chocolate caliente sin azúcar', 'hot chocolate'],
        ['chocolate caliente sin azúcar', 'chocolate caliente'],
        ['pan sin azúcar', 'bread'],
        // the answer kept the claim, in any spelling or language
        ['leche de almendra sin azúcar', 'unsweetened almond milk'],
        ['leche descremada', 'skim milk'],
        ['leche deslactosada', 'lactose free milk'],
        ['leche sin lactosa', 'lactose free milk'],
        // the model's own misspelling (4 of 10 draws for `leche alpura deslactosada`): today's answer is kept
        ['leche alpura deslactosada', 'deslactosed milk'],
        ['yogur griego sin grasa', 'fat free greek yogurt'],
        ['una coca cola de dieta', 'diet coca cola'],
        ['coca de dieta', 'coca de dieta'],
        ['fanta sin azúcar', 'fanta sugar free'],
        ['refresco sin azúcar', 'sugar free soda'],
        ['gelatina jell-o sin azúcar', 'gelatina jell-o sin azúcar'],
        ['cerveza sin alcohol', 'non-alcoholic beer'],
        ['cerveza sin alcohol', 'cerveza sin alcohol'],
        ['queso bajo en grasa', 'queso bajo en grasa'],
        ['jamón de pavo bajo en sodio', 'sodium reduced turkey ham'],
        ['salchichas de pavo bajas en grasa', 'turkey sausages low fat'],
        ['mermelada sin azúcar', 'sugar free jam'],
        // no Spanish claim on the line (`light` is kept by the model and is out of the table; `semidescremada` is a wrong claim, queued)
        ['leche light', 'milk'],
        ['leche semidescremada', 'skim milk'],
        ['pan integral', 'pan integral'],
        ['atún en agua', 'tuna'],
        ['una coca cola', 'coca cola'],
        // English lines
        ['a diet coke', 'diet coke'],
        ['sugar free jello', 'jello'],
        ['coffee no sugar', 'coffee'],
        ['skim milk', 'milk'],
        // a claim on a head outside the product list keeps today's answer
        ['pollo sin grasa', 'chicken'],
        ['frijoles sin grasa', 'beans'],
        ['huevos sin sal', 'eggs'],
        ['tacos sin cebolla', 'tacos'],
        // r2 (refute-esclaim): cow milk has no sugar claim (`unsweetened milk` won a coconut milk, live 2026-12-08)
        ['leche sin azúcar', 'milk'],
        ['un vaso de leche sin azúcar', 'glass of milk'],
        ['leche condensada sin azúcar', 'condensed milk'],
        // r2: semi-skimmed is not skim
        ['leche semi descremada', 'milk'],
        ['leche semi-descremada', '2% milk'],
        // r2: a claim after `con` / `y` belongs to the second food; the answer must name the product
        ['cereal con leche descremada', 'cereal with milk'],
        ['tacos con coca sin azúcar', 'tacos'],
        ['una coca sin azúcar y unos tacos', 'tacos'],
        ['quesadilla con queso bajo en grasa', 'quesadilla'],
        ['arroz con leche sin azúcar', 'rice pudding'],
        ['fruta con yogur sin azúcar', 'fruit with yogurt'],
        // r2: `zero alcohol` is the non-alcoholic claim already
        ['cerveza sin alcohol', 'zero alcohol beer'],
        // r2: an answer still in Spanish is left as answered (`gelatina sin azucar` won an unflavoured gelatin powder)
        ['galletas marías sin azúcar', 'galletas marías'],
        ['jugo del valle sin azúcar', 'jugo del valle'],
        ['yogur lala sin azúcar', 'yogur lala'],
        // empty inputs
        ['', 'coca cola'],
        ['coca sin azúcar', ''],
    ])('%s -> model %s is kept', (line, answer) => {
        const r = restoreSpanishClaims(line, answer);
        expect(r.restored).toBe(answer.trim());
        expect(r.added).toEqual([]);
    });

    it('no head is both a product and an add-in', () => {
        const addin = new Set(SPANISH_CLAIM_ADDIN_HEADS);
        expect(SPANISH_CLAIM_PRODUCT_HEADS.filter((w) => addin.has(w))).toEqual([]);
    });
});

/**
 * s483 ES-CLAIM-2: a bare Spanish answer with a measured English spelling (live, build MbNMJR9DE3zJWm5ytRYgQ,
 * 2026-12-08: `gelatina` won a one-word gelatin powder at 10 g; `sugar free gelatin` drew sugar-free gelatins;
 * `paleta` won a plain ice pop; `sugar free popsicle` and `sugar free flan` honoured the claim).
 */
describe('restoreSpanishClaims(): ES-CLAIM-2, the Spanish answer with an English spelling', () => {
    it.each([
        ['gelatina sin azúcar', 'gelatina', 'sugar free gelatin snack'],
        ['una gelatina sin azucar', 'gelatina', 'sugar free gelatin snack'],
        ['una gelatina sin azúcar', 'una gelatina', 'sugar free gelatin snack'],
        ['gelatina de fresa sin azúcar', 'gelatina de fresa', 'sugar free strawberry gelatin'],
        ['gelatina de limón sin azúcar', 'gelatina de limon', 'sugar free lime gelatin'],
        ['una gelatina d\'gari sin azúcar', 'gelatina', 'sugar free gelatin snack'],
        ['gelatina de dieta', 'gelatina', 'sugar free gelatin snack'],
        ['helado sin azúcar', 'helado', 'sugar free ice cream'],
        ['helado de vainilla sin azúcar', 'helado de vainilla', 'sugar free vanilla ice cream'],
        ['paleta sin azúcar', 'paleta', 'sugar free popsicle'],
        ['paletas de mango sin azúcar', 'paletas de mango', 'sugar free mango popsicle'],
        ['flan sin azúcar', 'flan', 'sugar free flan'],
        ['flan de vainilla sin azúcar', 'flan de vainilla', 'sugar free vanilla flan'],
        // the new product head on an English answer: the general spelling
        ['paleta sin azúcar', 'popsicle', 'sugar free popsicle'],
        // refute-esclaim2: the model echoes the Spanish claim, or answers `sugar free gelatin` itself
        ['gelatina sin azucar', 'gelatina sin azucar', 'sugar free gelatin snack'],
        ['gelatina sin azúcar', 'gelatina sin azúcar', 'sugar free gelatin snack'],
        ['flan sin azucar', 'flan sin azucar', 'sugar free flan'],
        ['una gelatina sin azúcar', 'sugar free gelatin', 'sugar free gelatin snack'],
        ['una paleta sin azúcar', 'sugar free paleta', 'sugar free popsicle'],
        ['helado sin azúcar', 'sugar free helado', 'sugar free ice cream'],
        // refute-esclaim2: `grenetina` (unflavoured gelatin powder) answered `gelatin` keeps #868's spelling
        ['grenetina sin azúcar', 'gelatin', 'sugar free gelatin'],
        ['una cucharada de grenetina sin azúcar', 'gelatin', 'sugar free gelatin'],
    ])('%s -> model %s -> %s', (line, answer, repaired) => {
        const r = restoreSpanishClaims(line, answer);
        expect(r.restored).toBe(repaired);
        expect(r.added).toEqual(['sugar free']);
    });

    it.each([
        // a branded or longer Spanish answer is left as answered (its English spelling lost the record)
        ['una gelatina d\'gari sin azúcar', "gelatina d'gari"],
        ['gelatina jell-o sin azúcar', 'gelatina jell-o'],
        ['gelatina de leche sin azúcar', 'gelatina de leche'],
        ['gelatina de fresa con crema sin azúcar', 'gelatina de fresa con crema'],
        ['galletas marías sin azúcar', 'galletas marías'],
        ['jugo del valle sin azúcar', 'jugo del valle'],
        ['jugo jumex sin azúcar', 'jugo jumex'],
        ['yogur lala sin azúcar', 'yogur lala'],
        ['helado sin azúcar', 'nieve'],
        // a claim that is not the sugar claim keeps today's answer
        ['helado sin azúcar añadida', 'helado'],
        ['helado bajo en grasa', 'helado'],
        ['helado light', 'helado'],
        // the claim already there, in any spelling
        ['helado light', 'light ice cream'],
        ['gelatina sin azúcar con crema', 'gelatina sin azúcar con crema'],
        ['gelatina de mosaico sin azúcar', 'gelatina de mosaico sin azúcar'],
        ['gelatina sin azúcar de fresa', 'gelatina sin azúcar de fresa'],
        ['gelatina de dieta', 'sugar free gelatin'],
        ['gelatina con fruta sin azúcar', 'sugar free gelatin'],
        ['sugar free gelatin', 'sugar free gelatin'],
        // refute-esclaim2: plural `popsicles` is not a product head (`sugar free mango popsicles` won a 2-pop regular pack)
        ['paletas de mango sin azúcar', 'mango popsicles'],
        // no claim on the line: never fires
        ['una gelatina', 'gelatina'],
        ['gelatina de fresa', 'gelatina de fresa'],
        ['un helado', 'helado'],
        ['una paleta de hielo', 'paleta'],
        ['flan', 'flan'],
        // a longer flan answer is left as answered (`sugar free flan napolitano` admitted no record in the replay)
        ['flan napolitano sin azúcar', 'flan napolitano'],
        // a claim after the joiner belongs to the second food
        ['flan con café sin azúcar', 'flan'],
    ])('%s -> model %s is kept', (line, answer) => {
        const r = restoreSpanishClaims(line, answer);
        expect(r.restored).toBe(answer.trim());
        expect(r.added).toEqual([]);
    });
});

/**
 * s483 ES-LIGHT: Mexican `light` on a soda or a gelatina is the sugar-free product (live, build MbNMJR9DE3zJWm5ytRYgQ,
 * 2026-12-08: `pepsi light`, `refresco light`, `7up light` won a regular soda, `gelatina light` a regular gelatin powder;
 * `diet pepsi`, `diet soda`, `diet 7up` won a 0-4 kcal diet record, `sugar free gelatin snack` the prepared cup).
 */
describe('restoreSpanishClaims(): ES-LIGHT, Mexican light on a soda or a gelatina', () => {
    it.each([
        ['pepsi light', 'pepsi light', 'diet pepsi', 'diet'],
        ['una pepsi light', 'una pepsi light', 'diet pepsi', 'diet'],
        ['pepsi lite', 'pepsi', 'diet pepsi', 'diet'],
        ['refresco light', 'light soda', 'diet soda', 'diet'],
        ['un refresco light', 'soda', 'diet soda', 'diet'],
        ['refrescos light', 'refrescos light', 'diet soda', 'diet'],
        ['gaseosa light', 'light soda', 'diet soda', 'diet'],
        ['coke light', 'coke light', 'diet coke', 'diet'],
        ['una coca light', 'coke light', 'diet coke', 'diet'],
        ['light soda', 'light soda', 'diet soda', 'diet'],
        ['gelatina light', 'gelatina light', 'sugar free gelatin snack', 'sugar free'],
        ['gelatina light', 'gelatina', 'sugar free gelatin snack', 'sugar free'],
        ['una gelatina light', 'light gelatina', 'sugar free gelatin snack', 'sugar free'],
        ['gelatina light', 'light gelatin', 'sugar free gelatin snack', 'sugar free'],
        ['dos gelatinas light', 'gelatinas light', 'sugar free gelatin snack', 'sugar free'],
        ['gelatina ligera', 'gelatina', 'sugar free gelatin snack', 'sugar free'],
        ['gelatina de fresa light', 'gelatina de fresa light', 'sugar free strawberry gelatin', 'sugar free'],
        ['gelatina de fresa light', 'light strawberry gelatin', 'sugar free strawberry gelatin', 'sugar free'],
        // refute-eslight: `coca` is a key (the gate-skipped `una coca light` won a regular Coca-Cola on 2 of 3 runs)
        ['coca light', 'coca light', 'diet coke', 'diet'],
        ['una coca light', 'una coca light', 'diet coke', 'diet'],
        // refute-eslight: the plurals, which share a cache key with the singular line (`gelatinas lights` saved a regular
        // record under the key of `gelatina light`)
        ['dos pepsis light', 'pepsis light', 'diet pepsi', 'diet'],
        ['light pepsis', 'light pepsis', 'diet pepsi', 'diet'],
        ['pepsi lights', 'pepsi lights', 'diet pepsi', 'diet'],
        ['refrescos ligeros', 'refrescos ligeros', 'diet soda', 'diet'],
        ['gelatinas lights', 'gelatinas lights', 'sugar free gelatin snack', 'sugar free'],
        ['gelatinas ligeras', 'gelatinas ligeras', 'sugar free gelatin snack', 'sugar free'],
    ])('%s -> model %s -> %s', (line, answer, repaired, added) => {
        const r = restoreSpanishClaims(line, answer);
        expect(r.restored).toBe(repaired);
        expect(r.added).toEqual([added]);
    });

    it.each([
        // a light cola the corpus already holds by its Spanish name, or the claim already translated
        ['coca cola light', 'coca cola light'],
        ['dos cocas light', 'cocas light'],
        ['coca light con ron', 'coca light con ron'],
        ['cola light', 'cola light'],
        ['una coca light', 'diet coke'],
        ['pepsi light', 'diet pepsi'],
        // the answer names a different drink from the line: left as answered
        ['una pepsi light', 'light cola'],
        // the line-share check: the answer names another drink, or a generic soda the line never said
        ['una pepsi light', 'light coke'],
        ['sidral light', 'light soda'],
        // no diet spelling that lands (replay: `diet 7up` / `diet sprite` won a regular 7up / Sprite; `diet manzanita sol` a regular 2 L bottle)
        ['7up light', '7up light'],
        ['sprite light', 'sprite light'],
        ['manzanita light', 'manzanita light'],
        ['sidral light', 'sidral light'],
        ['fanta light', 'fanta light'],
        ['fresca light', 'fresca light'],
        ['7 up light', '7 up light'],
        // light beer, brands and drink mixes named light
        ['bud light', 'bud light'],
        ['coors light', 'coors light'],
        ['miller lite', 'miller lite'],
        ['cerveza light', 'light beer'],
        ['clight', 'clight'],
        ['crystal light', 'crystal light'],
        ['be light', 'be light'],
        // reduced-fat light (a light record wins there today)
        ['leche light', 'light milk'],
        ['yogurt light', 'light yogurt'],
        ['mayonesa light', 'light mayonnaise'],
        ['jamón light', 'light ham'],
        // gelatin that is not a gelatina, or a longer / branded gelatina answer
        ['grenetina light', 'gelatin'],
        ['jello light', 'jello light'],
        ['gelatina de leche light', 'gelatina de leche light'],
        ["gelatina d'gari light", "gelatina d'gari light"],
        ['gelatina light con crema', 'gelatina light con crema'],
        // light after the joiner belongs to the second food (r2); a mixed drink is not a soda
        ['tacos con pepsi light', 'pepsi light'],
        ['light rum and coke', 'light rum and coke'],
        // no light word on the line
        ['una pepsi', 'pepsi'],
        ['dos pepsis', 'pepsis'],
        ['hoja de coca', 'coca leaves'],
        ['refresco', 'soda'],
        ['gelatina', 'gelatin'],
        ['una cena ligera', 'light dinner'],
    ])('%s -> model %s is kept', (line, answer) => {
        const r = restoreSpanishClaims(line, answer);
        expect(r.restored).toBe(answer.trim());
        expect(r.added).toEqual([]);
    });
});
