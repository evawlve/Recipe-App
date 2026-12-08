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
        ['gelatina sin azúcar', 'gelatin', 'sugar free gelatin'],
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
        ['gelatina sin azúcar', 'gelatina'],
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
