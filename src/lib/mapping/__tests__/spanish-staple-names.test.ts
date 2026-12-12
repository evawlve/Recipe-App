/**
 * s459 ES-BARE-STAPLE (MEDIA-LUNA is one member): Spanish staple names reach retrieval, the cache keys
 * and the LLM stages in English, so they stop winning same-named branded records (`media luna` ->
 * a LUNA bar, `sal` -> salted butter, `cafe` -> a 462 kcal/100 g "Cafe", `cerveza` -> an 8.5 kcal/100 g
 * "Cerveza", `vino tinto` -> a chorizo). Measured cold on deploy 44 (`1FcoqURbnti8xu8neHcFv`).
 *
 * Seams pinned: the pure rewrite; its ride on rewriteRegionalDishWords() (preflight parsed.name and
 * the LLM inputs); and the baseName seat in mapIngredientWithFallback() that covers the segmenter's
 * normalizedForm, read as the 3rd argument handed to gatherCandidates() (the retrieval query).
 * Mock preamble copied from regional-dish-words.test.ts.
 */

const mockGatherCandidates = jest.fn();
const mockShouldNormalize = jest.fn();
const mockAiNormalize = jest.fn();
const mockAiSimplify = jest.fn();
const mockConfidenceGate = jest.fn();

jest.mock('../../db', () => {
    const emptyFor = (verb: string) =>
        jest.fn().mockResolvedValue(verb.startsWith('findMany') ? [] : null);
    const model = new Proxy({}, { get: (_t, verb: string) => emptyFor(verb) });
    return { prisma: new Proxy({}, { get: () => model }) };
});
jest.mock('../../search/query-embedding', () => ({
    SEMANTIC_SEARCH_ENABLED: false,
    CORPUS_POOLING: 'cls',
    warmupEmbedder: jest.fn(),
    embedQuery: jest.fn().mockResolvedValue(null),
}));
jest.mock('../mapping-logger');
jest.mock('../gather-candidates', () => {
    const actual = jest.requireActual('../gather-candidates');
    return {
        ...actual,
        gatherCandidates: (...a: unknown[]) => mockGatherCandidates(...a),
        confidenceGate: (...a: unknown[]) => { mockConfidenceGate(...a); return (actual.confidenceGate as (...x: unknown[]) => unknown)(...a); },
    };
});
jest.mock('../validated-mapping-helpers', () => {
    const actual = jest.requireActual('../validated-mapping-helpers');
    return {
        ...actual,
        getValidatedMapping: jest.fn().mockResolvedValue(null),
        getValidatedMappingByNormalizedName: jest.fn().mockResolvedValue(null),
        saveValidatedMapping: jest.fn().mockResolvedValue(undefined),
        getAiNormalizeCache: jest.fn().mockResolvedValue(null),
        saveAiNormalizeCache: jest.fn().mockResolvedValue(undefined),
        trackValidationFailure: jest.fn().mockResolvedValue(undefined),
    };
});
jest.mock('../ai-simplify', () => {
    const actual = jest.requireActual('../ai-simplify');
    return { ...actual, aiSimplifyIngredient: (...a: unknown[]) => mockAiSimplify(...a) };
});
jest.mock('../ai-normalize', () => {
    const actual = jest.requireActual('../ai-normalize');
    return { ...actual, aiNormalizeIngredient: (...a: unknown[]) => mockAiNormalize(...a) };
});
jest.mock('../normalize-gate', () => {
    const actual = jest.requireActual('../normalize-gate');
    return { ...actual, shouldNormalizeLlm: (...a: unknown[]) => mockShouldNormalize(...a) };
});
jest.mock('../ai-nutrition-backfill', () => ({
    requestAiNutrition: jest.fn().mockResolvedValue({ status: 'error', reason: 'backfill_disabled_in_test' }),
    extractBaseFoodContext: jest.fn().mockReturnValue(null),
    getAiServingGrams: jest.fn().mockResolvedValue(null),
    createAiNutritionBudget: (max: number) => ({ remaining: max, spent: 0 }),
}));
jest.mock('../hydrate-cache');
jest.mock('../deferred-hydration');
jest.mock('../ai-backfill', () => ({
    insertAiServing: jest.fn().mockResolvedValue({ success: false, reason: 'disabled_in_test' }),
    backfillWeightServing: jest.fn().mockResolvedValue({ success: false, reason: 'disabled_in_test' }),
}));
jest.mock('../../ai/structured-client', () => {
    const actual = jest.requireActual('../../ai/structured-client');
    return {
        ...actual,
        callStructuredLlm: jest.fn().mockResolvedValue({
            status: 'error', error: 'llm disabled in unit tests', provider: 'openrouter', model: 'none', durationMs: 0,
        }),
    };
});

import { rewriteRegionalDishWords } from '../normalization-rules';
import { rewriteSpanishStapleNames, SPANISH_STAPLE_WHOLE_NAMES } from '../spanish-staple-names';
import { mapIngredientWithFallback } from '../map-ingredient-with-fallback';
import { detectBrandInQuery } from '../brand-detector';

const TARGETS: Array<[string, string]> = [
    ['media luna', 'croissant'],
    ['una media luna', 'croissant'],
    ['medias lunas', 'croissants'],
    ['medialuna', 'croissant'],
    ['Medialunas de manteca', 'croissants de manteca'],
    ['media luna de chocolate', 'croissant de chocolate'],
    ['media-luna', 'croissant'],
    ['sal', 'salt'],
    ['cafe', 'coffee'],
    ['Café', 'coffee'],
    ['un café', 'coffee'],
    ['cerveza', 'beer'],
    ['una cerveza', 'beer'],
    ['las cervezas', 'beers'],
    ['vino', 'wine'],
    ['vino tinto', 'red wine'],
    ['un vino tinto', 'red wine'],
    ['vino blanco', 'white wine'],
    ['vinos', 'wine'],
    ['piña', 'pineapple'],
    ['una papa', 'potato'],
    ['té verde', 'green tea'],
    // s462 STAPLE2
    ['dulce', 'candy'],
    ['un dulce', 'candy'],
    ['dulces', 'candy'],
    ['chocolate caliente', 'hot chocolate'],
    ['un chocolate caliente', 'hot chocolate'],
    // s473 S2 COMPOSITE
    ['arroz con frijoles', 'rice and beans'],
    ['Arroz con Frijoles', 'rice and beans'],
    ['pan de elote', 'cornbread'],
    ['un pan de elote', 'cornbread'],
    ['torta de jamón', 'ham sandwich'],
    ['una torta de jamón', 'ham sandwich'],
    ['un café con leche', 'cafe con leche'],
    ['café con leche', 'cafe con leche'],
    // s475 S2f DISH NAMES
    ['enchiladas de pollo', 'chicken enchiladas'],
    ['unas Enchiladas de Pollo', 'chicken enchiladas'],
    ['huevos revueltos', 'scrambled eggs'],
    ['unos huevos revueltos', 'scrambled eggs'],
    // s476 S2 USAGE (Diego 2026-12-01)
    ['platano', 'banana'],
    ['Plátano', 'banana'],
    ['un plátano', 'banana'],
    ['platanos', 'bananas'],
    ['los plátanos', 'bananas'],
    ['sopa de arroz', 'mexican rice'],
    ['una Sopa de Arroz', 'mexican rice'],
    // s479 CALDO-CUP
    ['caldo de pollo', 'chicken soup'],
    ['un caldo de pollo', 'chicken soup'],
    ['sopa de pollo', 'chicken soup'],
    ['una Sopa de Pollo', 'chicken soup'],
    // s483 ES-DISH: deploy 76, each served another food or a floor; the English twin replayed offline (the module header)
    ['frijoles', 'pinto beans'],
    ['unos Frijoles', 'pinto beans'],
    ['pozole rojo', 'pozole'],
    ['un pozole rojo', 'pozole'],
    ['caldo de res', 'mexican beef soup'],
    ['un caldo de res', 'mexican beef soup'],
    ['licuado de platano', 'banana milk'],
    ['un licuado de plátano', 'banana milk'],
    ['tostada de pollo', 'chicken tostada'],
    ['una tostada de pollo', 'chicken tostada'],
    ['tostadas de pollo', 'chicken tostadas'],
    ['tacos de barbacoa', 'barbacoa tacos'],
    // s483 ES-DISH-2: 66 everyday home lines, each served another food, a floor or nothing (the module header)
    ['cafe de olla', 'mexican coffee'],
    ['un café de olla', 'mexican coffee'],
    ['tostada de tinga', 'chicken tostada'],
    ['una tostada de tinga', 'chicken tostada'],
    ['tostadas de tinga', 'chicken tostadas'],
    ['tamal de rajas', 'rajas tamale'],
    ['un tamal de rajas', 'rajas tamale'],
    ['tamales de rajas', 'rajas tamales'],
    ['huevos a la mexicana', 'scrambled eggs'],
    ['unos Huevos a la Mexicana', 'scrambled eggs'],
    ['huevos divorciados', 'fried eggs'],
    ['tamal de dulce', 'sweet tamale'],
    ['tamales de dulce', 'sweet tamales'],
    ['fruta picada', 'fruit salad'],
    ['licuado de mango', 'mango smoothie'],
    ['un licuado de mango', 'mango smoothie'],
    ['tinga de pollo', 'chicken tinga'],
    ['la tinga de pollo', 'chicken tinga'],
    ['sopa de albóndigas', 'meatball soup'],
    ['una sopa de albondigas', 'meatball soup'],
    ['sopa de lentejas', 'lentil soup'],
    ['calabacitas a la mexicana', 'sauteed zucchini'],
    ['picadillo de res', 'picadillo'],
    ['flautas de pollo', 'chicken flautas'],
    ['una flauta de pollo', 'chicken flauta'],
    ['tostada de ceviche', 'ceviche tostada'],
    ['tostadas de ceviche', 'ceviche tostadas'],
    ['coctel de camarón', 'mexican shrimp cocktail'],
    ['agua de sandía', 'watermelon juice'],
    ['una agua de sandia', 'watermelon juice'],
    ['nopales asados', 'grilled nopales'],
    ['tamal verde', 'green chicken tamale'],
    ['tamales verdes', 'green chicken tamales'],
    ['pollo en salsa verde', 'chicken chile verde'],
    ['arroz con gandules', 'puerto rican rice and pigeon peas'],
    ['el arroz con gandules', 'puerto rican rice and pigeon peas'],
    ['una corona', 'corona extra'],
    ['la Corona', 'corona extra'],
    ['corona', 'corona extra'],
    // s483 ES-DISH-3: 211 everyday home lines; each member's line serves a dry mix, another food, a floor or nothing (the module header)
    ['cafés de olla', 'mexican coffee'],
    ['unos cafes de olla', 'mexican coffee'],
    ['huevo a la mexicana', 'scrambled eggs'],
    ['un huevo a la mexicana', 'scrambled eggs'],
    ['pechuga asada', 'grilled chicken breast'],
    ['una pechuga asada', 'grilled chicken breast'],
    ['pechugas asadas', 'grilled chicken breasts'],
    ['sopa de verduras', 'vegetable soup'],
    ['una sopa de verduras', 'vegetable soup'],
    ['huevo frito', 'fried egg'],
    ['un huevo frito', 'fried egg'],
    ['huevo estrellado', 'fried egg'],
    ['huevos estrellados', 'fried eggs'],
    // s485 HUEVOS-FRITOS: the plural, now that `fritos` is no brand on a Spanish line.
    ['huevos fritos', 'fried eggs'],
    ['unos huevos fritos', 'fried eggs'],
    ['Huevos Fritos', 'fried eggs'],
    ['galletas de avena', 'oat cookies'],
    ['unas galletas de avena', 'oat cookies'],
    ['arroz rojo', 'mexican rice'],
    ['el arroz rojo', 'mexican rice'],
    ['agua de horchata', 'horchata'],
    ['una agua de horchata', 'horchata'],
    ['papaya picada', 'papaya'],
    ['sopa de frijol', 'bean soup'],
    ['carne de puerco en chile verde', 'pork chile verde'],
    ['tostada de frijoles', 'bean tostada'],
    ['tostadas de frijoles', 'bean tostadas'],
    ['ensalada de pollo', 'chicken salad'],
    ['capirotada', 'bread pudding'],
    ['una capirotada', 'bread pudding'],
    ['caldo de pescado', 'fish soup'],
    ['un caldo de pescado', 'fish soup'],
    ['camote', 'sweet potato'],
    ['un camote', 'sweet potato'],
    ['camotes', 'sweet potatoes'],
    ['nieve de limón', 'lime sorbet'],
    ['una nieve de limon', 'lime sorbet'],
    ['jugo verde', 'green juice'],
    ['un jugo verde', 'green juice'],
    ['tacos de bistec', 'steak tacos'],
    ['milanesa de res', 'breaded steak'],
    ['una milanesa de res', 'breaded steak'],
    ['sopa de pasta', 'noodle soup'],
    ['el Espagueti Rojo', 'spaghetti marinara'],
    // s483 ES-DISH-4: 190 lines (every member's other-number form plus 168 new home names); each member's line serves another food or a floor (the module header)
    ['quesadillas de queso', 'quesadillas'],
    ['unas quesadillas de queso', 'quesadillas'],
    ['quesadilla de queso', 'quesadilla'],
    ['una Quesadilla de Queso', 'quesadilla'],
    ['enchilada de pollo', 'chicken enchilada'],
    ['una enchilada de pollo', 'chicken enchilada'],
    ['milanesas de res', 'breaded steaks'],
    ['unas milanesas de res', 'breaded steaks'],
    ['ensaladas de pollo', 'chicken salads'],
    ['licuados de plátano', 'banana milk'],
    ['caldo de verduras', 'vegetable soup'],
    ['un caldo de verduras', 'vegetable soup'],
    ['caldo de albóndigas', 'meatball soup'],
    ['un caldo de albondigas', 'meatball soup'],
    ['puerco en salsa verde', 'pork chile verde'],
    ['mole de olla', 'mexican beef soup'],
    ['un mole de olla', 'mexican beef soup'],
    ['ensalada de atún', 'tuna salad'],
    ['una ensalada de atun', 'tuna salad'],
    ['puré de papa', 'mashed potatoes'],
    ['pure de papa', 'mashed potatoes'],
    ['quesadilla de pollo', 'chicken quesadilla'],
    ['una quesadilla de pollo', 'chicken quesadilla'],
    ['quesadillas de pollo', 'chicken quesadillas'],
    ['unas quesadillas de pollo', 'chicken quesadillas'],
    // s483 ES-DISH-5: 192 home lines; each member's line serves another food, a dry product or a floor today (the module header)
    ['pan de platano', 'banana bread'],
    ['un pan de plátano', 'banana bread'],
    ['omelet de queso', 'cheese omelet'],
    ['un Omelette de Queso', 'cheese omelet'],
    ['omelets de queso', 'cheese omelet'],
    ['unos omelets de queso', 'cheese omelet'],
    ['omelettes de queso', 'cheese omelet'],
    ['unos Omelettes de Queso', 'cheese omelet'],
    ['omelet de jamón', 'ham omelet'],
    ['un omelette de jamon', 'ham omelet'],
    ['omelets de jamon', 'ham omelets'],
    ['omelettes de jamón', 'ham omelets'],
    ['torta de pierna', 'roast pork sandwich'],
    ['una torta de pierna', 'roast pork sandwich'],
    ['tortas de pierna', 'roast pork sandwich'],
    ['unas tortas de pierna', 'roast pork sandwich'],
    ['torta de chorizo', 'chorizo sandwich'],
    ['una torta de chorizo', 'chorizo sandwich'],
    ['torta cubana', 'cuban sandwich'],
    ['una Torta Cubana', 'cuban sandwich'],
    ['tortas cubanas', 'cuban sandwiches'],
    ['elotes cocidos', 'corn on the cob'],
    ['unos elotes cocidos', 'corn on the cob'],
    ['elote cocido', 'corn on the cob'],
    ['un Elote Cocido', 'corn on the cob'],
    ['agua de limón', 'limeade'],
    ['un agua de limon', 'limeade'],
    ['aguas de limon', 'limeades'],
    ['nieves de limón', 'lime sorbets'],
    ['unas nieves de limon', 'lime sorbets'],
    ['cuerno', 'croissant'],
    ['un cuerno', 'croissant'],
    ['cuernos', 'croissants'],
    ['unos cuernos', 'croissants'],
    ['licuado de papaya', 'papaya smoothie'],
    ['un licuado de papaya', 'papaya smoothie'],
    ['licuado de manzana', 'apple smoothie'],
    ['un licuado de manzana', 'apple smoothie'],
    ['licuados de manzana', 'apple smoothie'],
    ['hígado encebollado', 'beef liver'],
    ['higado encebollado', 'beef liver'],
    ['caldo de queso', 'potato cheese soup'],
    ['un caldo de queso', 'potato cheese soup'],
    ['espagueti blanco', 'spaghetti alfredo'],
    ['el espagueti blanco', 'spaghetti alfredo'],
    ['ensalada de manzana', 'apple salad'],
    ['una ensalada de manzana', 'apple salad'],
    // s483 ES-DISH-6: 126 home lines; each member's line serves another food, a dry product or a floor today (the module header)
    ['caldo de gallina', 'chicken soup'],
    ['un caldo de gallina', 'chicken soup'],
    ['caldos de gallina', 'chicken soup'],
    ['unos caldos de gallina', 'chicken soup'],
    ['carne en su jugo', 'mexican beef soup'],
    ['la carne en su jugo', 'mexican beef soup'],
    ['sopa de coditos', 'mexican noodle soup'],
    ['una sopa de coditos', 'mexican noodle soup'],
    ['sopa de estrellitas', 'mexican noodle soup'],
    ['sopa de conchitas', 'mexican noodle soup'],
    ['Sopa de Municiones', 'mexican noodle soup'],
    ['pescado a la plancha', 'grilled fish'],
    ['un pescado a la plancha', 'grilled fish'],
    ['pescados a la plancha', 'grilled fish'],
    ['unos pescados a la plancha', 'grilled fish'],
    ['quesadilla de queso oaxaca', 'quesadilla'],
    ['una Quesadilla de Queso Oaxaca', 'quesadilla'],
    ['quesadillas de queso oaxaca', 'quesadillas'],
    ['unas quesadillas de queso oaxaca', 'quesadillas'],
    ['empanada de calabaza', 'pumpkin empanada'],
    ['una empanada de calabaza', 'pumpkin empanada'],
    ['empanadas de calabaza', 'pumpkin empanadas'],
    ['torta ahogada', 'carnitas sandwich'],
    ['una torta ahogada', 'carnitas sandwich'],
    ['budín de pan', 'bread pudding'],
    ['un budin de pan', 'bread pudding'],
    ['licuado de chocolate', 'chocolate milk'],
    ['un licuado de chocolate', 'chocolate milk'],
    ['licuados de chocolate', 'chocolate milk'],
    ['crema de calabaza', 'squash soup'],
    ['una crema de calabaza', 'squash soup'],
    ['puntas a la mexicana', 'beef tips'],
    ['unas puntas a la mexicana', 'beef tips'],
    ['ejotes a la mexicana', 'sauteed green beans'],
    ['unos ejotes a la mexicana', 'sauteed green beans'],
    ['tortitas de atún', 'tuna patties'],
    ['unas tortitas de atun', 'tuna patties'],
    ['natilla', 'custard'],
    ['una natilla', 'custard'],
    // s483 PAN-DULCE-ATOLE: each member's line serves another food, a dry atole mix or a floor today (the module header)
    ['atole', 'atole corn meal beverage'],
    ['un atole', 'atole corn meal beverage'],
    ['Atole', 'atole corn meal beverage'],
    ['atoles', 'atole corn meal beverage'],
    ['unos atoles', 'atole corn meal beverage'],
    ['atole de maizena', 'atole corn meal beverage'],
    ['un atole de maizena', 'atole corn meal beverage'],
    ['atole de maicena', 'atole corn meal beverage'],
    ['un atole de maicena', 'atole corn meal beverage'],
    ['atole de masa', 'atole corn meal beverage'],
    ['un atole de masa', 'atole corn meal beverage'],
    ['atole de vainilla', 'atole corn meal beverage'],
    ['un atole de vainilla', 'atole corn meal beverage'],
    ['atole de arroz', 'atole corn meal beverage'],
    ['un atole de arroz', 'atole corn meal beverage'],
    ['atole de elote', 'atole corn meal beverage'],
    ['un atole de elote', 'atole corn meal beverage'],
    ['champurrado', 'champurrado corn beverage'],
    ['un champurrado', 'champurrado corn beverage'],
    ['Champurrado', 'champurrado corn beverage'],
    ['champurrados', 'champurrado corn beverage'],
    ['unos champurrados', 'champurrado corn beverage'],
    ['atole de chocolate', 'champurrado corn beverage'],
    ['un atole de chocolate', 'champurrado corn beverage'],
    ['bigote', 'mexican sweet roll'],
    ['un bigote', 'mexican sweet roll'],
    ['bigotes', 'mexican sweet rolls'],
    ['unos bigotes', 'mexican sweet rolls'],
    ['cocol', 'mexican sweet roll'],
    ['un cocol', 'mexican sweet roll'],
    ['cocoles', 'mexican sweet rolls'],
    ['unos cocoles', 'mexican sweet rolls'],
    ['ojo de buey', 'mexican sweet roll'],
    ['un ojo de buey', 'mexican sweet roll'],
    ['ojos de buey', 'mexican sweet rolls'],
    ['unos ojos de buey', 'mexican sweet rolls'],
    ['oreja', 'mexican sweet roll'],
    ['una oreja', 'mexican sweet roll'],
    ['orejas', 'mexican sweet rolls'],
    ['unas orejas', 'mexican sweet rolls'],
    ['beso', 'mexican sweet roll'],
    ['un beso', 'mexican sweet roll'],
    ['besos', 'mexican sweet rolls'],
    ['unos besos', 'mexican sweet rolls'],
    ['conchas', 'concha'],
    ['unas conchas', 'concha'],
    ['Conchas', 'concha'],
    ['donas', 'donuts'],
    ['unas donas', 'donuts'],
    // s485 DRY-FOR-PREPARED: each member's line bills a dry or solid form today (the module header)
    ['capuchino', 'cappuccino coffee'],
    ['un capuchino', 'cappuccino coffee'],
    ['Capuchino', 'cappuccino coffee'],
    ['chocolate abuelita', 'hot chocolate'],
    ['un chocolate abuelita', 'hot chocolate'],
    ['Chocolate Abuelita', 'hot chocolate'],
    ['chocolate caliente abuelita', 'hot chocolate'],
    ['un chocolate caliente abuelita', 'hot chocolate'],
    // s485 ES-DISH-8: each member's line serves another food or a floor today (the module header)
    ['dona', 'donut'],
    ['una dona', 'donut'],
    ['Una Dona', 'donut'],
    ['dona de chocolate', 'chocolate glazed donut'],
    ['una dona de chocolate', 'chocolate glazed donut'],
    ['donas de chocolate', 'chocolate glazed donut'],
    ['unas donas de chocolate', 'chocolate glazed donut'],
    ['pastel', 'cake'],
    ['un pastel', 'cake'],
    ['pasteles', 'cakes'],
    ['unos pasteles', 'cakes'],
    ['torta de milanesa', 'steak sandwich'],
    ['una torta de milanesa', 'steak sandwich'],
    ['tortas de milanesa', 'steak sandwich'],
    ['unas tortas de milanesa', 'steak sandwich'],
    ['carne de puerco en salsa verde', 'pork chile verde'],
    ['la carne de puerco en salsa verde', 'pork chile verde'],
    ['ensalada verde', 'garden salad'],
    ['una ensalada verde', 'garden salad'],
    // s490 SALAD-ID (Diego 2026-12-10, item 34b): a bare salad is a plain green salad, the `ensalada verde` twin.
    ['ensalada', 'garden salad'],
    ['una ensalada', 'garden salad'],
    ['Ensalada', 'garden salad'],
    ['la ensalada', 'garden salad'],
    ['salad', 'garden salad'],
    ['Salad', 'garden salad'],
    // s490 SALAD-PLURAL-ID: the plural and its sized plurals take the singular's twin (bareDishPlateGrams() bills the count).
    ['ensaladas', 'garden salad'],
    ['unas ensaladas', 'garden salad'],
    ['Ensaladas', 'garden salad'],
    ['ensaladas grandes', 'garden salad'],
    ['ensaladas medianas', 'garden salad'],
    ['ensaladas medianos', 'garden salad'],
    ['ensaladas pequeñas', 'garden salad'],
    ['ensaladas pequenas', 'garden salad'],
    ['ensaladas chicas', 'garden salad'],
    ['cebollita', 'green onion'],
    ['una cebollita', 'green onion'],
    ['cebollitas', 'green onions'],
    ['unas cebollitas', 'green onions'],
    ['papa al horno', 'baked potato'],
    ['una papa al horno', 'baked potato'],
    ['carne de res guisada', 'beef stew'],
    ['gelatina de fresa', 'strawberry gelatin'],
    ['una gelatina de fresa', 'strawberry gelatin'],
    ['elote en vaso', 'elote style corn'],
    ['un elote en vaso', 'elote style corn'],
    ['elote asado', 'corn on the cob'],
    ['un elote asado', 'corn on the cob'],
    ['Elote Asado', 'corn on the cob'],
    ['elotes asados', 'corn on the cob'],
    ['unos elotes asados', 'corn on the cob'],
    // s485 SPLIT-EXTRA: reached once CON_KEEP_WHOLE keeps the line whole (src/lib/nlp/spanish-con-split.ts)
    ['avena con leche', 'cooked oatmeal'],
    ['una avena con leche', 'cooked oatmeal'],
    ['Avena con Leche', 'cooked oatmeal'],
    ['atole con leche', 'atole corn meal beverage'],
    ['un atole con leche', 'atole corn meal beverage'],
    ['atoles con leche', 'atole corn meal beverage'],
    ['un atole con leche de almendra', 'atole corn meal beverage'],
    ['burrito de frijoles con queso', 'bean and cheese burrito'],
    ['un burrito de frijoles con queso', 'bean and cheese burrito'],
    ['burritos de frijoles con queso', 'bean and cheese burrito'],
    ['burrito de frijol con queso', 'bean and cheese burrito'],
    ['un burrito de frijol con queso', 'bean and cheese burrito'],
    ['burritos de frijol con queso', 'bean and cheese burrito'],
    // s485 AVENA-MILK-TAIL: a milk word after the avena or atole name is dropped before the lookup (the segmenter's form, measured)
    ['avena con leche deslactosada', 'cooked oatmeal'],
    ['avena con leche descremada', 'cooked oatmeal'],
    ['avena con leche semidescremada', 'cooked oatmeal'],
    ['avena con leche entera', 'cooked oatmeal'],
    ['avena con leche light', 'cooked oatmeal'],
    ['una avena con leche light', 'cooked oatmeal'],
    ['avena con leche evaporada', 'cooked oatmeal'],
    ['avena con leche sin lactosa', 'cooked oatmeal'],
    ['avena con leche de almendra', 'cooked oatmeal'],
    ['avena con leche de almendras', 'cooked oatmeal'],
    ['avena con leche de soya', 'cooked oatmeal'],
    ['avena con leche de soja', 'cooked oatmeal'],
    ['avena con leche de coco', 'cooked oatmeal'],
    ['avena con leche de avena', 'cooked oatmeal'],
    ['avena con leche de arroz', 'cooked oatmeal'],
    ['avena con leche deslactosada light', 'cooked oatmeal'],
    ['Avena con Leche Deslactosada', 'cooked oatmeal'],
    ['atole con leche deslactosada', 'atole corn meal beverage'],
    ['un atole con leche light', 'atole corn meal beverage'],
    ['atole con leche descremada', 'atole corn meal beverage'],
    ['atole con leche entera', 'atole corn meal beverage'],
    ['atole con leche de soya', 'atole corn meal beverage'],
    ['atole con leche de coco', 'atole corn meal beverage'],
    ['atole con leche evaporada', 'atole corn meal beverage'],
    ['atoles con leche light', 'atole corn meal beverage'],
    // s487 TLAYUDA: every form takes the one generic twin (the plural and the tasajo forms take the singular)
    ['tlayuda', 'beef and bean tostada'],
    ['una tlayuda', 'beef and bean tostada'],
    ['Tlayuda', 'beef and bean tostada'],
    ['tlayudas', 'beef and bean tostada'],
    ['unas tlayudas', 'beef and bean tostada'],
    ['tlayuda de tasajo', 'beef and bean tostada'],
    ['una tlayuda de tasajo', 'beef and bean tostada'],
    ['tlayudas de tasajo', 'beef and bean tostada'],
    // s490 TLAYUDA-2: the other spelling and the filling forms take the same twin
    ['clayuda', 'beef and bean tostada'],
    ['una clayuda', 'beef and bean tostada'],
    ['Clayuda', 'beef and bean tostada'],
    ['clayudas', 'beef and bean tostada'],
    ['unas clayudas', 'beef and bean tostada'],
    ['tlayuda de chorizo', 'beef and bean tostada'],
    ['una tlayuda de chorizo', 'beef and bean tostada'],
    ['tlayudas de chorizo', 'beef and bean tostada'],
    ['tlayuda de cecina', 'beef and bean tostada'],
    ['una tlayuda de cecina', 'beef and bean tostada'],
    ['tlayudas de cecina', 'beef and bean tostada'],
    ['tlayuda mixta', 'beef and bean tostada'],
    ['una tlayuda mixta', 'beef and bean tostada'],
    ['tlayudas mixtas', 'beef and bean tostada'],
    // s490 TORTA-BARE (Diego 2026-12-10, item 26): a plain torta is the ham torta.
    ['torta', 'ham sandwich'],
    ['una torta', 'ham sandwich'],
    ['Una Torta', 'ham sandwich'],
    ['la torta', 'ham sandwich'],
    ['tortas', 'ham sandwich'],
    ['unas tortas', 'ham sandwich'],
    // s490 REFRESCO-ID: the singular and the plural are one identity.
    ['refresco', 'soft drink'],
    ['un refresco', 'soft drink'],
    ['Refresco', 'soft drink'],
    ['refrescos', 'soft drink'],
    ['unos refrescos', 'soft drink'],
];

// Byte-identical: every one is a real English or Spanish line whose longer name must survive, or a
// Luna Bar line the brand must keep.
const CONTROLS: string[] = [
    'luna', 'luna bar', '1 luna bar chocolate', 'luna protein bar', 'half moon cookie',
    'cafe con leche', 'cafe latte', 'premier protein cafe latte', 'a cafe au lait', 'healthy choice cafe steamers',
    'chorizo al vino tinto', 'sal de mar', 'sal y pimienta', 'salsa', 'salt', 'coffee', 'beer', 'croissant',
    'pan', 'un pan', 'pan dulce', 'queso', 'te', 'un te', 'cuernito', 'cerveza corona',
    'vinegar', 'salami', 'medium coffee', 'a cuppa',
    'piña colada', 'papa johns pizza', 'papas fritas', 'papas', 'ron', 'ron zacapa', 'te verde matcha latte',
    // s462 STAPLE2: a longer name keeps `dulce` / `chocolate caliente`, and bare `chocolate` is not hot chocolate.
    'dulce de leche', 'una cucharada de dulce de leche', 'papa dulce', 'agua dulce', 'un dulce de tamarindo', 'chocolate',
    'chocolate caliente con malvaviscos', 'leche con chocolate caliente', 'candy', 'hot chocolate',
    // s473 S2: only the whole composite moves; two-food and longer names keep theirs.
    'pan con mantequilla', 'cereal con leche', 'arroz con pollo', 'arroz con leche', 'arroz', 'elote',
    'pan de elote con queso', 'torta de jamon y queso', 'cafe con leche y pan dulce',
    'una taza de cafe con leche', 'rice and beans', 'cornbread', 'ham sandwich',
    // s475 S2f: only the whole dish name moves; longer names and other dishes keep theirs.
    'enchiladas', 'enchiladas de queso', 'enchiladas de pollo verdes', 'una orden de enchiladas rojas', 'huevos', 'huevos rancheros',
    'huevos revueltos con jamon', 'huevos revueltos a la mexicana', 'licuado', 'un licuado', 'licuado de fresa',
    'licuado de platano con avena', 'un plato de caldo de pollo',
    'chicken enchiladas', 'scrambled eggs', 'banana smoothie',
    // s476 S2 USAGE: whole names only; a plantain dish, another caldo or sopa, and the English targets keep theirs.
    'platano macho', 'platanos fritos', 'dos plátanos fritos', 'platano frito', 'chips de platano',
    'sopa', 'sopa de fideo', 'una sopa de fideo', 'sopa de arroz con pollo', 'caldo',
    'caldo de pollo con arroz', 'consome de pollo', 'un tazon de caldo de pollo',
    // s479: the whole name only; a portion is the parser's to strip first (the mapper block below), and a longer soup keeps its name.
    'una taza de caldo de pollo', '1 taza de caldo de pollo', 'sopa de pollo con fideos', 'sopa de pollo y arroz',
    'banana', 'bananas', 'plantain', 'mexican rice', 'chicken soup',
    // s483 ES-DISH: whole names only; another bean, pozole, caldo, licuado, atole, tostada, taco or enchilada keeps its name,
    // and so do the English twins and the two dishes left out (champurrado, avena).
    'frijoles refritos', 'frijoles de la olla', 'frijoles negros', 'frijoles charros', 'una taza de frijoles de la olla', 'frijol',
    'pozole', 'pozole verde', 'pozole blanco', 'pozole rojo de puerco', 'un plato de pozole rojo',
    'caldo de res con arroz', 'caldo de res knorr', 'un cubito de caldo de res', 'un plato de caldo de res',
    'licuado de fresa con platano', 'un vaso de licuado de platano', 'avena', 'un tazon de avena',
    'atole de avena', 'un atole de avena', 'tostadas', 'tostadas de pollo y frijoles',
    'taco de barbacoa', 'barbacoa', 'tacos de barbacoa de borrego', 'enchilada verde', 'enchiladas verdes de pollo', 'enchiladas verdes',
    'dos enchiladas verdes',
    'pinto beans', 'beans', 'banana milk', 'mexican beef soup', 'chicken tostada', 'barbacoa tacos', 'green enchiladas',
    // s483 ES-DISH-2: whole names only; a longer dish, another filling, the cut names and the English twins keep theirs.
    'cafe de olla con leche', 'tostadas de tinga de pollo', 'tacos de tinga', 'tinga de res', 'tamal de rajas con queso',
    'tamal de puerco', 'tamal de elote', 'tamales de pollo', 'tamales verdes de puerco', 'huevos a la mexicana con frijoles',
    'fruta', 'fruta picada con chile', 'licuado de mango con leche', 'sopa de tortilla', 'lentejas',
    'calabacitas', 'calabacitas con queso', 'picadillo', 'flautas', 'flautas de papa', 'ceviche', 'tostadas de ceviche de camaron',
    'coctel de frutas', 'agua de jamaica', 'nopales', 'ensalada de nopales', 'sope', 'sopes de frijoles', 'albondigas',
    'sope de chorizo', 'un sope de chorizo', 'sopes de chorizo', 'dos sopes de chorizo',
    'pollo en salsa roja', 'albondigas en chipotle', 'albóndigas en chipotle', 'sincronizada', 'una sincronizada', 'dos sincronizadas', 'hotcakes', 'tres hotcakes', 'mole poblano',
    'arroz con gandules y pernil', 'arroz', 'gandules', 'rice and pigeon peas', 'puerto rican rice and pigeon peas', 'coronas', 'dos coronas',
    'corona light', 'una corona light', 'corona extra', 'una corona extra', 'una coronita', 'a corona', 'corona beer',
    'mexican coffee', 'chicken tinga', 'rajas tamale', 'fried eggs', 'sweet tamale', 'fruit salad', 'mango smoothie',
    'meatball soup', 'lentil soup', 'sauteed zucchini', 'chicken flautas', 'ceviche tostada', 'mexican shrimp cocktail',
    'watermelon juice', 'grilled nopales', 'green chicken tamale', 'chorizo sope', 'chicken chile verde',
    // s483 ES-DISH-3: whole names only; the cut names, a longer dish, another filling and the English twins keep theirs.
    'tamal de pollo', 'un tamal de pollo', 'dos tamales de pollo', 'dos quesadillas de queso', 'carne molida',
    'chilaquiles rojos', 'chilaquiles verdes', 'chilaquiles', 'tacos al pastor', 'tacos dorados', 'tacos de pescado', 'tacos de pollo',
    'caldo de camarón', 'té de canela', 'un te de canela', 'esquites', 'elote preparado', 'quesadilla de papa',
    'pollo con mole', 'mole con pollo', 'pollo rostizado', 'caldo tlalpeño', 'galleta de avena', 'una galleta de avena', 'panes',
    'enchilada verde', 'cafe de olla y pan', 'cafés', 'huevo', 'huevo cocido', 'huevos cocidos', 'huevo a la mexicana con frijoles',
    'dos huevos fritos', 'huevos fritos con frijoles', 'pechuga', 'pechuga de pollo', 'pechuga asada con ensalada', 'sopa de verduras con pollo',
    'galletas de avena con chispas', 'galletas', 'arroz rojo con frijoles', 'arroz blanco', 'horchata', 'agua de horchata con fresa',
    'papaya', 'sopa de frijol con elote', 'frijol', 'carne de puerco', 'chile verde', 'tostada de frijoles con queso',
    'ensalada de pollo con manzana', 'capirotada de leche', 'caldo de pescado y camaron', 'pescado', 'camote enmielado',
    'pan de camote', 'nieve de mango', 'nieve', 'jugo verde con pina', 'jugo de naranja', 'tacos de bistec con queso', 'bistec',
    'milanesa de pollo', 'milanesa', 'sopa de pasta con pollo', 'espagueti',
    'grilled chicken breast', 'vegetable soup', 'fried egg', 'oatmeal cookies', 'bean soup', 'pork chile verde', 'bean tostada',
    'oat cookies', 'chicken salad', 'bread pudding', 'fish soup', 'sweet potato', 'lime sorbet', 'green juice', 'steak tacos', 'breaded steak',
    'noodle soup', 'spaghetti marinara',
    // s483 ES-DISH-4: whole names only; a neighbouring dish, another filling, the cut names and the English twins keep theirs.
    'quesadilla de flor de calabaza', 'quesadillas de pollo con queso', 'quesadilla de pollo con queso', 'quesadilla de queso con flor de calabaza',
    'carne molida con papas', 'enchilada de pollo con mole', 'enchilada de queso', 'enchilada', 'milanesas de pollo', 'milanesas',
    'licuados', 'licuados de fresa', 'licuados de mango', 'caldo de verduras con pollo', 'caldo de verduras knorr',
    'un cubito de caldo de verduras', 'caldo de albondigas de pollo', 'albondigas de pollo',
    'costillas de puerco en salsa verde', 'puerco en salsa roja', 'puerco', 'mole de olla de res', 'mole', 'mole verde',
    'ensalada de atun con mayonesa', 'tostada de ensalada de atun', 'atun', 'pure de papa instantaneo', 'pure de papa en polvo',
    'pure de manzana', 'pure', 'taco de bistec', 'un taco de bistec', 'tortas de jamon', 'aguas de horchata', 'ensalada de papa',
    'bistec encebollado', 'tacos de chorizo', 'torta de huevo', 'tuna', 'una tuna', 'durazno',
    'quesadilla', 'quesadillas', 'chicken enchilada', 'breaded steaks', 'chicken salads', 'tuna salad', 'mashed potatoes',
    'chicken quesadilla', 'cheese quesadilla',
    // s483 ES-DISH-5: whole names only; a longer dish, another filling, the other number left out, the cut names and the English twins keep theirs.
    'pan de platano con nuez', 'pan de elote y pan de platano', 'panes de platano', 'omelet', 'omelette', 'omelets', 'omelet de claras',
    'omelet de queso con jamon', 'omelette de jamon y queso', 'omelet de champinones', 'omelettes de queso y jamon',
    'torta de pierna con queso', 'torta de pierna adobada', 'tortas de chorizo', 'dos tortas de chorizo', 'torta de chorizo con huevo',
    'torta cubana sin jamon', 'elote cocido con mantequilla', 'un elotito cocido', 'elotes', 'elotes cocidos con mayonesa', 'agua de limon con chia', 'agua con limon', 'un vaso de agua con limón',
    'agua de limon con pepino', 'agua de limon sin azucar', 'limonada', 'nieves', 'nieves de mango', 'nieves de limon con chamoy', 'cuernito', 'cuernitos',
    'un cuernito', 'cuerno de chocolate', 'cuernos de azucar', 'licuados de papaya', 'dos licuados de papaya', 'licuado de papaya con avena', 'licuado de mamey',
    'licuado de manzana con avena', 'licuados de manzana verde', 'higado', 'higado de pollo', 'higado encebollado con arroz', 'caldo de queso con papa',
    'caldo de queso sonorense', 'espagueti blanco con pollo', 'espagueti verde', 'ensalada de manzana con nuez', 'ensaladas de manzana',
    'tamales de frijol', 'tacos de frijol', 'tacos de huevo', 'cocteles de camaron', 'chocolates calientes', 'sopa de letras', 'sopa de garbanzo',
    'tortitas de papa', 'tortitas de carne', 'una tortita de carne', 'lengua en salsa', 'dos conchas', 'pollo en mole', 'mole de pollo',
    'jugos verdes', 'crema de elote', 'hamburguesa', 'una hamburguesa', 'bistec de res', 'chocolate de agua',
    'banana bread', 'cheese omelet', 'ham omelet', 'roast pork sandwich', 'chorizo sandwich', 'cuban sandwich', 'a cuban sandwich', 'corn on the cob',
    'limeade', 'lime sorbets', 'croissants', 'papaya smoothie', 'apple smoothie', 'beef liver', 'potato cheese soup', 'spaghetti alfredo',
    'apple salad', 'chorizo', 'papaya', 'omelette with ham', 'pan', 'cheese', 'lime',
    // s483 ES-DISH-6: whole names only; a longer dish, another filling, the other number left out, the cut names and the English twins keep theirs.
    'gallina', 'caldo de gallina con arroz', 'caldo de gallina de rancho', 'carne asada', 'carne en su jugo con frijoles', 'carne',
    'sopa de coditos con verduras', 'ensalada de coditos', 'coditos', 'estrellitas', 'conchitas', 'sopa de municiones con pollo',
    'pescado', 'pescado empanizado', 'pollo a la plancha', 'pechuga a la plancha', 'pescado a la plancha con ensalada', 'queso oaxaca',
    'quesadilla de queso oaxaca con chorizo', 'empanada', 'empanadas', 'empanada de queso', 'calabaza', 'flor de calabaza',
    'sopa de flor de calabaza', 'tortas ahogadas', 'dos tortas ahogadas', 'torta ahogada de carnitas', 'budin', 'pan de leche',
    'licuado de chocolate con platano', 'licuados de fresa con chocolate', 'crema de calabaza con elote', 'puntas de res',
    'puntas a la mexicana con arroz', 'ejotes', 'ejotes con huevo', 'tortita de atun', 'una tortita de atun', 'atun a la mexicana',
    'atun', 'tacos de canasta', 'tacos de papa', 'costillas en salsa verde', 'costillas en salsa roja', 'chicharron en salsa verde',
    'huevos en salsa verde', 'pollo entomatado', 'pollo encacahuatado', 'agua de pina', 'mollete', 'molletes', 'mixiotes',
    'natillas', 'unas natillas', 'nata', 'natilla de chocolate', 'pollo a la crema con champiñones', 'crema',
    'grilled fish', 'pumpkin empanada', 'carnitas sandwich', 'chocolate milk', 'squash soup', 'beef tips', 'sauteed green beans',
    'tuna patties', 'custard', 'chicken in cream sauce', 'cream of squash soup', 'grilled fish tacos',
    // r2 (refute-esdish6): `pollo a la crema` is cut (two twin records; a piece bills 22 g); the cold coditos salad keeps its name.
    'pollo a la crema', 'el pollo a la crema', 'una pieza de pollo a la crema', 'sopa fria de coditos', 'sopa de coditos fria',
    'una sopa fría de coditos', 'mexican noodle soup', 'dos pescados', 'caldos de pollo y gallina',
    // s483 PAN-DULCE-ATOLE: whole names only; the right-today singulars, the cut names, a longer name and the English twins keep theirs.
    'concha', 'una concha', 'la concha', 'una conchita', 'conchitas', 'conchas de pasta', 'sopa de conchas', 'conchas de vainilla',
    'una concha de chocolate', 'conchas rellenas', 'conchas marinas', 'donas glaseadas', 'donas krispy kreme', 'donas bimbo',
    'una donita', 'garibaldi', 'un garibaldi', 'garibaldis', 'campechana', 'una campechana', 'coctel campechano', 'cuernito', 'un cuernito',
    'cuernitos', 'atole de fresa', 'atole de guayaba', 'atole de nuez', 'atole de cajeta', 'un atolito', 'champurrado de avena',
    'un champurradito', 'oreja de cerdo', 'una oreja de cerdo', 'orejas de puerco', 'tacos de oreja', 'oreja de elefante', 'una orejita',
    'besos de moza', 'un beso de nuez', 'besitos de coco', 'un besito', 'un cocol de anis', 'ojo', 'buey', 'un bigotito', 'panques', 'mollete',
    'pan dulce', 'un pan dulce', 'polvoron', 'mantecada', 'telera', 'empanada dulce', 'pan de muerto', 'mexican sweet roll', 'mexican sweet rolls',
    'donuts', 'a donut', 'atole corn meal beverage', 'champurrado corn beverage', 'a palmier', 'pig ear', 'hot chocolate', 'champorado',
    // s485 DRY-FOR-PREPARED: the plural (no entry fixes it: the module header), the cut names, a longer name and the English twins keep theirs.
    'capuchinos', 'dos capuchinos', 'unos capuchinos', 'un capuchino grande', 'capuchino con canela', 'cafe capuchino', 'capuccino',
    'cappuccino', 'a cappuccino', 'cappuccino coffee', 'una taza de chocolate', 'un chocolate', 'chocolate con leche', 'un chocolate con leche',
    'una taza de chocolate con leche', 'abuelita', 'chocolate abuelita con leche', 'una tableta de chocolate abuelita', 'chocolates abuelita',
    'una taza de avena con leche', 'una taza de avena', 'nescafe con leche', 'nescafé con leche', 'un nescafe',
    'mexican hot chocolate', 'chocolate caliente mexicano', 'a cup of hot chocolate',
    // s485 ES-DISH-8: the refused and right-today names, longer names, claims, diminutives, a vessel or piece word and the English twins keep theirs.
    'torta de huevo', 'una torta de huevo', 'torta de tamal', 'una torta de tamal', 'bistec a la mexicana', 'tacos de pescado', 'dos tacos de pescado',
    'tacos de pastor', 'tres tacos de pastor', 'tacos al pastor', 'chilaquiles rojos', 'pambazos', 'un pambazo', 'sincronizadas', 'enchiladas verdes',
    'tacos de papa', 'carne guisada', 'papas al horno', 'dos papas al horno', 'ensaladas verdes',
    'gelatinas de fresa', 'gelatina de fresa sin azucar', 'gelatina de fresa light', 'una gelatina', 'gelatina de leche', 'pastel de chocolate',
    'pastel de tres leches', 'pastel azteca', 'pastel de nata', 'a pastel de nata', 'un pedazo de pastel', 'un pastelito', 'una donita',
    'una dona glaseada', 'dona glaseada de krispy kreme', 'dona de azucar', 'milanesa', 'una milanesa', 'torta de milanesa de pollo',
    'carne de puerco', 'puerco en salsa verde con frijoles', 'ensalada verde con aguacate', 'cebolla', 'una cebolla', 'cebollas',
    'cebollitas cambray', 'papa al horno con queso', 'carne de res', 'elote en vaso con mayonesa', 'elote', 'un elote',
    'donut', 'chocolate glazed donut', 'cake', 'cakes', 'steak sandwich', 'garden salad', 'green onion', 'green onions', 'baked potato',
    'beef stew', 'strawberry gelatin', 'elote style corn', 'grilled corn',
    // s490 SALAD-ID: a plural, a size word, a named or dressed salad, English with an English article, and the twins keep theirs.
    'dos ensaladas', 'ensalada grande', 'una ensalada grande', 'ensalada sin aderezo', 'ensalada rusa', 'ensalada de frutas',
    'ensalada cesar', 'ensalada de papa', 'a salad', 'the salad', 'salads', 'side salad', 'a side salad', 'egg salad', 'fruit salad',
    'green salad', 'house salad', 'salad dressing', 'salad with chicken', 'salad bowl',
    // s485 SPLIT-EXTRA: the cut names, longer names and the English twins keep theirs (`avena con leche` itself moved to TARGETS).
    'galletas de avena con leche', 'licuado de avena con leche', 'avena con leche y platano', 'avena con platano',
    'quesadillas de harina con queso', 'quesadilla con queso', 'una quesadilla con queso', 'gelatina de fresa con leche', 'atole de avena con leche',
    'burrito de pollo con queso', 'burrito de frijoles', 'un burrito de frijoles', 'burritos de frijoles con queso y arroz', 'frijoles con queso',
    'cooked oatmeal', 'oatmeal with milk', 'bean and cheese burrito', 'a bean and cheese burrito', 'atole with milk',
    // s485 AVENA-MILK-TAIL: a word off the list, a head off the set, a milk word with no head, a third word and the English twins keep theirs.
    'avena con leche condensada', 'atole con leche condensada', 'avena con leche lala', 'avena con leche deslactosada y platano',
    'avena con leche de vaca', 'avena con leche light deslactosada entera', 'cafe con leche deslactosada', 'cafe con leche light',
    'arroz con leche deslactosada', 'galletas de avena con leche deslactosada', 'atole de avena con leche light', 'leche deslactosada',
    'avena light', 'avena deslactosada', 'avena con platano light', 'oatmeal with almond milk', 'oatmeal with lactose free milk',
    // s485 HUEVOS-FRITOS: only the whole name; a longer line, the other egg dishes, a brand and English keep theirs.
    'huevos fritos con tortilla', 'huevos fritos con pan bimbo', 'huevos con jamon', 'huevos con jamón', 'huevos rancheros',
    'huevo cocido', 'huevos revueltos con jamon', '2 fried eggs', 'fried eggs', 'fritos', 'huevos fritos bachoco',
    // s487 TLAYUDA: the tortilla lines its fallback billed, a longer tlayuda, the other spelling, the tasajo alone and the twins keep theirs.
    'tortilla', 'tortillas', 'una tortilla', '2 tortillas', 'tortilla de harina', 'tortillas de maiz', 'tortilla de maíz',
    'tlayuda con tasajo', 'tasajo', 'tostada', 'una tostada',
    'beef and bean tostada', 'bean tostada', 'oaxacan pizza', 'mexican pizza', 'a mexican pizza from taco bell',
    // s490 TLAYUDA-2: the filling alone, its dishes, a longer or other-filling tlayuda, and the refused chorizo twins keep theirs.
    'chorizo', 'un chorizo', '2 chorizos', 'chorizo con huevo', 'huevos con chorizo', 'tacos de chorizo', 'cecina', 'una cecina',
    'mixta', 'tlayuda grande', 'una tlayuda grande', 'tlayuda vegetariana', 'clayuda de tasajo', 'tlayuda de chorizo y tasajo',
    'chorizo tostada', 'chorizo and bean tostada', 'tostada de chorizo',
    // s490 TORTA-BARE: the omelette, cake and fritter senses, a longer or other-filling torta, English, the cakes and every huarache keep theirs.
    'torta de huevo', 'una torta de elote', 'torta de papa', 'tortas de camarón', 'torta de pollo', 'torta de queso', 'tortas de jamon',
    'torta de jamon y queso', 'a torta', 'half a torta', 'ham torta', 'torta sandwich', 'una torta grande', 'tortita', 'tortitas',
    'tarta', 'torta de chocolate', 'huarache', 'un huarache', 'huaraches', 'huarache de bistec',
    // s490 REFRESCO-ID: a longer refresco name, the light and sugar-free claims, the other soda words and the twin keep theirs.
    // s490 SALAD-PLURAL-ID: a count word (the parser strips it, seat 1 never sees it), a named plural, a size off the list, a mixed number, English.
    'tres ensaladas', 'dos ensaladas grandes', 'ensaladas de atun', 'ensaladas cesar', 'ensaladas de frutas', 'ensaladas grandes de pollo',
    'ensaladas chicos', 'ensaladas pequenos', 'ensaladas grande', 'ensaladas mediana', 'ensalada grandes', 'ensaladas rusas', 'two salads',
    'refresco de cola', 'refresco light', 'refrescos light', 'refresco sin azúcar', 'un refresco de naranja', 'refresco grande',
    'soda', 'sodas', 'una coca', 'gaseosa', 'soft drink', 'diet soda',
];

describe('rewriteSpanishStapleNames()', () => {
    it.each(TARGETS)('%s -> %s', (input, expected) => {
        expect(rewriteSpanishStapleNames(input)).toBe(expected);
    });

    it.each(TARGETS)('is idempotent on %s', (input) => {
        const once = rewriteSpanishStapleNames(input);
        expect(rewriteSpanishStapleNames(once)).toBe(once);
    });

    it.each(CONTROLS)('leaves %s byte-identical', (input) => {
        expect(rewriteSpanishStapleNames(input)).toBe(input);
    });

    it('every table entry is what the rewrite does', () => {
        for (const [es, en] of Object.entries(SPANISH_STAPLE_WHOLE_NAMES)) expect(rewriteSpanishStapleNames(es)).toBe(en);
        for (const [es, en] of [['media luna', 'croissant'], ['medias lunas', 'croissants'], ['medialuna', 'croissant'], ['medialunas', 'croissants']]) {
            expect(rewriteSpanishStapleNames(es)).toBe(en);
        }
    });
});

describe('detectBrandInQuery(): `luna` inside a staple phrase is not the Luna Bar brand', () => {
    it.each(['media luna', 'una media luna', 'media luna de chocolate', 'Media Luna con jamon y queso'])('%s: no brand', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['dulce', 'un dulce', '2 dulces', 'chocolate caliente', 'una taza de chocolate caliente'])('s462 %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['dos enchiladas de pollo', '2 huevos revueltos', 'dos huevos revueltos'])('s475 %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['platano', 'un plátano', '2 platanos', 'sopa de arroz', 'caldo de pollo', '1 taza de caldo de pollo'])('s476 %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['frijoles', 'pozole rojo', 'caldo de res', 'un licuado de platano', 'dos tostadas de pollo', 'tres tacos de barbacoa',
        'dos enchiladas verdes'])('s483 %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['un café de olla', 'tres tostadas de tinga', 'un tamal de rajas', 'dos tamales de rajas', 'huevos a la mexicana',
        'huevos divorciados', 'dos tamales de dulce', 'una taza de fruta picada', 'un licuado de mango', 'tinga de pollo',
        'sopa de albóndigas', 'sopa de lentejas', 'calabacitas a la mexicana', 'picadillo de res', 'tres flautas de pollo',
        'una tostada de ceviche', 'coctel de camarón', 'un vaso de agua de sandía', 'nopales asados', 'dos tamales verdes',
        'un sope de chorizo', 'dos sopes de chorizo', 'pollo en salsa verde', 'arroz con gandules'])('s483 ES-DISH-2 %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['dos cafés de olla', 'un huevo a la mexicana', 'dos pechugas asadas', 'una taza de sopa de verduras', 'un huevo frito',
        'dos huevos estrellados', 'tres galletas de avena', 'una taza de arroz rojo', 'un vaso de agua de horchata', 'papaya picada',
        'una taza de sopa de frijol', 'carne de puerco en chile verde', 'dos tostadas de frijoles', 'ensalada de pollo', 'capirotada',
        'un plato de caldo de pescado', 'dos camotes', 'nieve de limón', 'un vaso de jugo verde', 'tres tacos de bistec',
        'una milanesa de res', 'un plato de sopa de pasta', 'un plato de espagueti rojo',
    ])('s483 ES-DISH-3 %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['dos quesadillas de queso', 'una quesadilla de queso', 'una enchilada de pollo', 'dos milanesas de res',
        'dos ensaladas de pollo', 'dos licuados de plátano', 'caldo de verduras', 'caldo de albóndigas', 'puerco en salsa verde',
        'mole de olla', 'ensalada de atún', 'puré de papa', 'una quesadilla de pollo', 'dos quesadillas de pollo',
    ])('s483 ES-DISH-4 %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['un pan de plátano', 'un omelet de queso', 'dos omelets de queso', 'un omelette de jamón', 'una torta de pierna', 'dos tortas de pierna',
        'una torta de chorizo', 'una torta cubana', 'dos tortas cubanas', 'dos elotes cocidos', 'agua de limón', 'dos aguas de limón', 'dos nieves de limón',
        'un cuerno', 'dos cuernos', 'un licuado de papaya', 'dos licuados de manzana', 'hígado encebollado', 'caldo de queso', 'espagueti blanco',
        'ensalada de manzana',
    ])('s483 ES-DISH-5 %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['caldo de gallina', 'un plato de carne en su jugo', 'una sopa de coditos', 'sopa de estrellitas', 'sopa de conchitas',
        'sopa de municiones', 'un pescado a la plancha', 'dos quesadillas de queso oaxaca', 'una empanada de calabaza', 'dos empanadas de calabaza',
        'una torta ahogada', 'un budín de pan', 'dos licuados de chocolate', 'crema de calabaza', 'puntas a la mexicana', 'ejotes a la mexicana',
        'dos tortitas de atún', 'una natilla', 'dos caldos de gallina', 'dos pescados a la plancha',
    ])('s483 ES-DISH-6 %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['un atole', 'dos atoles', 'un atole de maizena', 'un atole de maicena', 'un atole de masa',
        'atole de vainilla', 'atole de arroz', 'atole de elote', 'un champurrado',
        'dos champurrados', 'atole de chocolate', 'un bigote', 'dos bigotes', 'un cocol', 'cocoles', 'un ojo de buey', 'dos ojos de buey', 'una oreja',
        'dos orejas', 'un beso', 'dos besos', 'dos conchas', 'conchas', 'donas', 'dos donas',
    ])('s483 PAN-DULCE-ATOLE %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['un capuchino', '1 capuchino', 'una taza de capuchino', 'chocolate abuelita', 'una taza de chocolate abuelita',
        'chocolate caliente abuelita',
    ])('s485 DRY-FOR-PREPARED %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['una dona', '1 dona', 'una dona de chocolate', 'dos donas de chocolate', 'un pedazo de pastel', 'dos pasteles',
        'una torta de milanesa', 'dos tortas de milanesa', 'carne de puerco en salsa verde', 'ensalada verde', 'cebollitas', 'una cebollita',
        'una papa al horno', 'carne de res guisada', 'gelatina de fresa', 'un elote en vaso', 'elote asado', 'un elote asado', 'dos elotes asados',
    ])('s485 ES-DISH-8 %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['una taza de avena con leche', 'una avena con leche', 'atole con leche', 'dos atoles con leche', 'un burrito de frijoles con queso',
        'dos burritos de frijol con queso',
    ])('s485 SPLIT-EXTRA %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['tlayuda', 'una tlayuda', 'dos tlayudas', 'tlayuda de tasajo', 'beef and bean tostada',
        'clayuda', 'una tlayuda de chorizo', 'tlayuda de cecina', 'tlayuda mixta',
    ])('s487 TLAYUDA %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['una taza de avena con leche light', 'una taza de avena con leche deslactosada light', 'una avena con leche light',
        'un tazón de avena con leche de coco', 'un atole con leche de soya', 'dos atoles con leche light', 'un atole con leche evaporada',
    ])('s485 AVENA-MILK-TAIL %s: no brand, so no mask', (line) => {
        expect(detectBrandInQuery(line)).toEqual({ isBranded: false, matchedBrand: null });
    });
    it.each(['luna', 'luna bar', '1 luna bar chocolate', 'luna protein bar'])('%s: still the luna brand', (line) => {
        expect(detectBrandInQuery(line).matchedBrand?.toLowerCase()).toBe('luna');
    });
});

describe('rewriteRegionalDishWords() carries it, and its UK/AU table is unchanged', () => {
    it.each(TARGETS)('%s -> %s', (input, expected) => {
        expect(rewriteRegionalDishWords(input)).toBe(expected);
    });
    it('UK/AU words still rewrite', () => {
        expect(rewriteRegionalDishWords('a bacon butty')).toBe('a bacon sandwich');
        expect(rewriteRegionalDishWords('chip butty')).toBe('chip butty');
    });
});

describe('the mapper retrieves the English name (parsed.name, baseName, the normalize input)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGatherCandidates.mockResolvedValue([]);
        mockShouldNormalize.mockReturnValue({ shouldCallLlm: true, reason: 'test', confidence: 0.5 });
        mockAiNormalize.mockResolvedValue({ status: 'error', reason: 'test' });
        mockAiSimplify.mockResolvedValue(null);
    });
    const parsedNames = () => mockGatherCandidates.mock.calls.map((c) => (c[1] as { name?: string } | null)?.name).filter(Boolean) as string[];
    const queries = () => mockGatherCandidates.mock.calls.map((c) => c[2] as string);

    it.each([
        ['media luna', 'croissant'],
        ['una media luna', 'croissant'],
        ['2 medias lunas', 'croissants'],
        ['sal', 'salt'],
        ['cafe', 'coffee'],
        ['una cerveza', 'beer'],
        ['vino tinto', 'red wine'],
        ['un dulce', 'candy'],
        ['chocolate caliente', 'hot chocolate'],
        ['medio pan de elote', 'cornbread'],
        ['una torta de jamón', 'ham sandwich'],
        ['un café con leche', 'cafe con leche'],
        ['dos enchiladas de pollo', 'chicken enchiladas'],
        ['2 huevos revueltos', 'scrambled eggs'],
        ['dos huevos revueltos', 'scrambled eggs'],
        ['platano', 'banana'],
        ['un platano', 'banana'],
        ['un plátano', 'banana'],
        ['2 plátanos', 'bananas'],
        ['sopa de arroz', 'mexican rice'],
        ['caldo de pollo', 'chicken soup'],
        ['sopa de pollo', 'chicken soup'],
        ['frijoles', 'pinto beans'],
        ['pozole rojo', 'pozole'],
        ['un pozole rojo', 'pozole'],
        ['caldo de res', 'mexican beef soup'],
        ['un licuado de platano', 'banana milk'],
        ['dos tostadas de pollo', 'chicken tostadas'],
        ['tres tacos de barbacoa', 'barbacoa tacos'],
        ['un café de olla', 'mexican coffee'],
        ['tres tostadas de tinga', 'chicken tostadas'],
        ['una tostada de tinga', 'chicken tostada'],
        ['un tamal de rajas', 'rajas tamale'],
        ['dos tamales de rajas', 'rajas tamales'],
        ['dos huevos a la mexicana', 'scrambled eggs'],
        ['huevos divorciados', 'fried eggs'],
        ['un tamal de dulce', 'sweet tamale'],
        ['3 tamales de dulce', 'sweet tamales'],
        ['fruta picada', 'fruit salad'],
        ['un licuado de mango', 'mango smoothie'],
        ['tinga de pollo', 'chicken tinga'],
        ['sopa de albóndigas', 'meatball soup'],
        ['una sopa de lentejas', 'lentil soup'],
        ['calabacitas a la mexicana', 'sauteed zucchini'],
        ['picadillo de res', 'picadillo'],
        ['tres flautas de pollo', 'chicken flautas'],
        ['una flauta de pollo', 'chicken flauta'],
        ['una tostada de ceviche', 'ceviche tostada'],
        ['dos tostadas de ceviche', 'ceviche tostadas'],
        ['coctel de camarón', 'mexican shrimp cocktail'],
        ['agua de sandía', 'watermelon juice'],
        ['nopales asados', 'grilled nopales'],
        ['un tamal verde', 'green chicken tamale'],
        ['dos tamales verdes', 'green chicken tamales'],
        ['pollo en salsa verde', 'chicken chile verde'],
        ['arroz con gandules', 'puerto rican rice and pigeon peas'],
        ['una corona', 'corona extra'],
        // s483 ES-DISH-3: one counted or bare line per member
        ['dos cafés de olla', 'mexican coffee'],
        ['un huevo a la mexicana', 'scrambled eggs'],
        ['una pechuga asada', 'grilled chicken breast'],
        ['dos pechugas asadas', 'grilled chicken breasts'],
        ['sopa de verduras', 'vegetable soup'],
        ['huevo frito', 'fried egg'],
        ['un huevo estrellado', 'fried egg'],
        ['dos huevos estrellados', 'fried eggs'],
        ['2 huevos fritos', 'fried eggs'],
        ['dos huevos fritos', 'fried eggs'],
        ['3 huevos fritos', 'fried eggs'],
        ['unos huevos fritos', 'fried eggs'],
        ['huevos fritos', 'fried eggs'],
        ['un par de huevos fritos', 'fried eggs'],
        ['tres galletas de avena', 'oat cookies'],
        ['arroz rojo', 'mexican rice'],
        ['agua de horchata', 'horchata'],
        ['papaya picada', 'papaya'],
        ['sopa de frijol', 'bean soup'],
        ['carne de puerco en chile verde', 'pork chile verde'],
        ['una tostada de frijoles', 'bean tostada'],
        ['dos tostadas de frijoles', 'bean tostadas'],
        ['ensalada de pollo', 'chicken salad'],
        ['capirotada', 'bread pudding'],
        ['un caldo de pescado', 'fish soup'],
        ['un camote', 'sweet potato'],
        ['dos camotes', 'sweet potatoes'],
        ['una nieve de limón', 'lime sorbet'],
        ['un jugo verde', 'green juice'],
        ['tres tacos de bistec', 'steak tacos'],
        ['una milanesa de res', 'breaded steak'],
        ['sopa de pasta', 'noodle soup'],
        ['espagueti rojo', 'spaghetti marinara'],
        // s483 ES-DISH-4: one counted or bare line per member
        ['dos quesadillas de queso', 'quesadillas'],
        ['una quesadilla de queso', 'quesadilla'],
        ['una enchilada de pollo', 'chicken enchilada'],
        ['dos milanesas de res', 'breaded steaks'],
        ['dos ensaladas de pollo', 'chicken salads'],
        ['dos licuados de plátano', 'banana milk'],
        ['caldo de verduras', 'vegetable soup'],
        ['caldo de albóndigas', 'meatball soup'],
        ['puerco en salsa verde', 'pork chile verde'],
        ['mole de olla', 'mexican beef soup'],
        ['ensalada de atún', 'tuna salad'],
        ['puré de papa', 'mashed potatoes'],
        ['una quesadilla de pollo', 'chicken quesadilla'],
        ['dos quesadillas de pollo', 'chicken quesadillas'],
        // s483 ES-DISH-5: one counted or bare line per member
        ['un pan de plátano', 'banana bread'],
        ['un omelet de queso', 'cheese omelet'],
        ['un omelette de queso', 'cheese omelet'],
        ['dos omelets de queso', 'cheese omelet'],
        ['dos omelettes de queso', 'cheese omelet'],
        ['un omelet de jamón', 'ham omelet'],
        ['un omelette de jamon', 'ham omelet'],
        ['dos omelets de jamon', 'ham omelets'],
        ['dos omelettes de jamón', 'ham omelets'],
        ['una torta de pierna', 'roast pork sandwich'],
        ['dos tortas de pierna', 'roast pork sandwich'],
        ['una torta de chorizo', 'chorizo sandwich'],
        ['una torta cubana', 'cuban sandwich'],
        ['dos tortas cubanas', 'cuban sandwiches'],
        ['dos elotes cocidos', 'corn on the cob'],
        ['un elote cocido', 'corn on the cob'],
        ['agua de limón', 'limeade'],
        ['dos aguas de limon', 'limeades'],
        ['dos nieves de limón', 'lime sorbets'],
        ['un cuerno', 'croissant'],
        ['dos cuernos', 'croissants'],
        ['un licuado de papaya', 'papaya smoothie'],
        ['un licuado de manzana', 'apple smoothie'],
        ['dos licuados de manzana', 'apple smoothie'],
        ['hígado encebollado', 'beef liver'],
        ['caldo de queso', 'potato cheese soup'],
        ['espagueti blanco', 'spaghetti alfredo'],
        ['ensalada de manzana', 'apple salad'],
        // s483 ES-DISH-6: one counted or bare line per member
        ['caldo de gallina', 'chicken soup'],
        ['carne en su jugo', 'mexican beef soup'],
        ['sopa de coditos', 'mexican noodle soup'],
        ['sopa de estrellitas', 'mexican noodle soup'],
        ['sopa de conchitas', 'mexican noodle soup'],
        ['sopa de municiones', 'mexican noodle soup'],
        ['un pescado a la plancha', 'grilled fish'],
        ['dos pescados a la plancha', 'grilled fish'],
        ['dos caldos de gallina', 'chicken soup'],
        ['una quesadilla de queso oaxaca', 'quesadilla'],
        ['dos quesadillas de queso oaxaca', 'quesadillas'],
        ['una empanada de calabaza', 'pumpkin empanada'],
        ['dos empanadas de calabaza', 'pumpkin empanadas'],
        ['una torta ahogada', 'carnitas sandwich'],
        ['un budín de pan', 'bread pudding'],
        ['un licuado de chocolate', 'chocolate milk'],
        ['dos licuados de chocolate', 'chocolate milk'],
        ['crema de calabaza', 'squash soup'],
        ['puntas a la mexicana', 'beef tips'],
        ['dos tortitas de atún', 'tuna patties'],
        ['una natilla', 'custard'],
        // s483 PAN-DULCE-ATOLE: one counted or bare line per member
        ['un atole', 'atole corn meal beverage'],
        ['dos atoles', 'atole corn meal beverage'],
        ['un atole de maizena', 'atole corn meal beverage'],
        ['un atole de maicena', 'atole corn meal beverage'],
        ['un atole de masa', 'atole corn meal beverage'],
        ['un atole de vainilla', 'atole corn meal beverage'],
        ['un atole de arroz', 'atole corn meal beverage'],
        ['un atole de elote', 'atole corn meal beverage'],
        ['un champurrado', 'champurrado corn beverage'],
        ['dos champurrados', 'champurrado corn beverage'],
        ['un atole de chocolate', 'champurrado corn beverage'],
        ['un bigote', 'mexican sweet roll'],
        ['dos bigotes', 'mexican sweet rolls'],
        ['un cocol', 'mexican sweet roll'],
        ['dos cocoles', 'mexican sweet rolls'],
        ['un ojo de buey', 'mexican sweet roll'],
        ['dos ojos de buey', 'mexican sweet rolls'],
        ['una oreja', 'mexican sweet roll'],
        ['dos orejas', 'mexican sweet rolls'],
        ['un beso', 'mexican sweet roll'],
        ['dos besos', 'mexican sweet rolls'],
        ['dos conchas', 'concha'],
        ['conchas', 'concha'],
        ['dos donas', 'donuts'],
        // s485 DRY-FOR-PREPARED: bare, counted and cup lines per member
        ['un capuchino', 'cappuccino coffee'],
        ['1 capuchino', 'cappuccino coffee'],
        ['una taza de capuchino', 'cappuccino coffee'],
        ['chocolate abuelita', 'hot chocolate'],
        ['una taza de chocolate abuelita', 'hot chocolate'],
        ['chocolate caliente abuelita', 'hot chocolate'],
        // s485 ES-DISH-8: one bare, counted or slice line per member
        ['una dona', 'donut'],
        ['1 dona', 'donut'],
        ['una dona de chocolate', 'chocolate glazed donut'],
        ['dos donas de chocolate', 'chocolate glazed donut'],
        ['pastel', 'cake'],
        ['una rebanada de pastel', 'cake'],
        ['dos pasteles', 'cakes'],
        ['una torta de milanesa', 'steak sandwich'],
        ['dos tortas de milanesa', 'steak sandwich'],
        ['carne de puerco en salsa verde', 'pork chile verde'],
        ['ensalada verde', 'garden salad'],
        // s490 SALAD-ID: bare, article, the diminutive the parser folds, English, and #920's weighed side (`120 g ensalada`)
        ['ensalada', 'garden salad'],
        ['una ensalada', 'garden salad'],
        ['una ensaladita', 'garden salad'],
        ['salad', 'garden salad'],
        ['1 salad', 'garden salad'],
        ['120 g ensalada', 'garden salad'],
        // s490 SALAD-PLURAL-ID: a word count, a digit count, each listed size, the accented spelling
        ['dos ensaladas', 'garden salad'],
        ['tres ensaladas', 'garden salad'],
        ['2 ensaladas', 'garden salad'],
        ['dos ensaladas grandes', 'garden salad'],
        ['dos ensaladas medianas', 'garden salad'],
        ['dos ensaladas chicas', 'garden salad'],
        ['dos ensaladas pequeñas', 'garden salad'],
        ['2 ensaladas chicas', 'garden salad'],
        ['cebollitas', 'green onions'],
        ['una cebollita', 'green onion'],
        ['una papa al horno', 'baked potato'],
        ['carne de res guisada', 'beef stew'],
        ['gelatina de fresa', 'strawberry gelatin'],
        ['un elote en vaso', 'elote style corn'],
        ['elote asado', 'corn on the cob'],
        ['un elote asado', 'corn on the cob'],
        ['dos elotes asados', 'corn on the cob'],
        // s485 HUEVITOS: the diminutive at a digit count, a word count or none reaches the same member
        ['2 huevitos fritos', 'fried eggs'],
        ['dos huevitos fritos', 'fried eggs'],
        ['3 huevitos fritos', 'fried eggs'],
        ['un par de huevitos fritos', 'fried eggs'],
        ['huevitos fritos', 'fried eggs'],
        ['un huevito frito', 'fried egg'],
        ['2 huevitos estrellados', 'fried eggs'],
        ['huevitos revueltos', 'scrambled eggs'],
        // s487 TLAYUDA: one bare, counted and tasajo line per member
        ['tlayuda', 'beef and bean tostada'],
        ['una tlayuda', 'beef and bean tostada'],
        ['dos tlayudas', 'beef and bean tostada'],
        ['2 tlayudas', 'beef and bean tostada'],
        ['tlayuda de tasajo', 'beef and bean tostada'],
        ['una tlayuda de tasajo', 'beef and bean tostada'],
        // s490 TLAYUDA-2: one line per new member
        ['una clayuda', 'beef and bean tostada'],
        ['dos clayudas', 'beef and bean tostada'],
        ['una tlayuda de chorizo', 'beef and bean tostada'],
        ['tlayuda de cecina', 'beef and bean tostada'],
        ['tlayuda mixta', 'beef and bean tostada'],
        // s490 TORTA-BARE: bare, article, plural, counted and a half (the counted and half lines move too: the door reads parsed.name)
        ['torta', 'ham sandwich'],
        ['una torta', 'ham sandwich'],
        ['tortas', 'ham sandwich'],
        ['2 tortas', 'ham sandwich'],
        ['dos tortas', 'ham sandwich'],
        ['media torta', 'ham sandwich'],
        // s490 REFRESCO-ID: bare, article, plural, counted, sized singular and sized plural, a can (the parser strips the unit)
        ['refresco', 'soft drink'],
        ['un refresco', 'soft drink'],
        ['refrescos', 'soft drink'],
        ['dos refrescos', 'soft drink'],
        ['un refresco de 600', 'soft drink'],
        ['dos refrescos de 600', 'soft drink'],
        ['una lata de refresco', 'soft drink'],
    ])('solo line %s: every retrieval query, parsed.name and the normalize input read %s', async (line, english) => {
        await mapIngredientWithFallback(line);
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === english)).toBe(true);
        expect(parsedNames().every((n) => n === english)).toBe(true);
        expect(mockAiNormalize).toHaveBeenCalled();
        expect(mockAiNormalize.mock.calls[0][0]).toBe(english);
    });

    // s487 TLAYUDA: the route the row closes. With no winner the AI simplify fallback reads the line through
    // rewriteRegionalDishWords(); asked about `tlayuda` it answered `Tortilla` live (deploy 83), and the recursive call
    // early-hit the `tortilla` row. Now it is asked for the twin; an answer `Tlayuda` re-enters the door.
    it('s487 TLAYUDA: with no winner, the simplify fallback is asked for the English name, never the Spanish word', async () => {
        await mapIngredientWithFallback('tlayuda');
        expect(mockAiSimplify).toHaveBeenCalled();
        expect(mockAiSimplify.mock.calls.every((c) => c[0] === 'beef and bean tostada')).toBe(true);
    });
    // s490 TLAYUDA-2: live the fallback answered `Chorizo` (the filling) and `Tortilla` (for `clayuda`); now it is asked for the twin.
    it.each(['una tlayuda de chorizo', 'clayuda'])('s490 TLAYUDA-2 %s: with no winner, the simplify fallback is asked for the twin', async (line) => {
        await mapIngredientWithFallback(line);
        expect(mockAiSimplify).toHaveBeenCalled();
        expect(mockAiSimplify.mock.calls.every((c) => c[0] === 'beef and bean tostada')).toBe(true);
    });
    it('s487 TLAYUDA: a simplify answer `Tlayuda` on a longer line re-enters the door', async () => {
        mockAiSimplify.mockResolvedValueOnce({ simplified: 'Tlayuda', rationale: 'test' });
        await mapIngredientWithFallback('una tlayuda grande');
        expect(mockAiSimplify.mock.calls[0][0]).toBe('una tlayuda grande');
        expect(queries()).toContain('beef and bean tostada');
    });

    it.each([
        ['una media luna', 'media luna', 'croissant'],
        ['12 onzas de cerveza', 'cerveza', 'beer'],
        ['arroz con frijoles', 'arroz con frijoles', 'rice and beans'],
        ['2 huevos revueltos con una tortilla de maiz', 'huevos revueltos', 'scrambled eggs'],
        ['una manzana y un platano', 'platano', 'banana'],
        ['carne asada con nopales cebollitas y tortillas', 'cebollitas', 'green onions'],
        // s485 SPLIT-EXTRA: a kept-whole line with the segmenter's Spanish form (the avena lines: the next test)
        ['atole con leche', 'atole con leche', 'atole corn meal beverage'],
        ['un burrito de frijoles con queso', 'burrito de frijoles con queso', 'bean and cheese burrito'],
        ['dos burritos de frijoles con queso', 'burritos de frijoles con queso', 'bean and cheese burrito'],
        // s485 AVENA-MILK-TAIL: the segmenter's form keeps the milk word last (measured)
        ['un atole con leche deslactosada', 'atole con leche deslactosada', 'atole corn meal beverage'],
        ['dos atoles con leche light', 'atoles con leche light', 'atole corn meal beverage'],
        // s485 HUEVOS-FRITOS: the egg part of a split line (the con split hands it on with an empty normalizedForm; measured live)
        ['huevos fritos', '', 'fried eggs'],
        ['2 huevos fritos', '', 'fried eggs'],
        ['huevos fritos y tocino', 'huevos fritos', 'fried eggs'],
        // s490 SALAD-ID: the segmenter hands a Spanish salad item over as English `salad` (15 of 20 segmented items, MappingEventLog)
        ['ensalada', 'salad', 'garden salad'],
        ['ensalada', 'ensalada', 'garden salad'],
        ['una ensalada', 'salad', 'garden salad'],
        ['a salad', 'salad', 'garden salad'],
    ])('segmenter item %s (normalizedForm %s): the retrieval query is %s', async (line, nf, english) => {
        await mapIngredientWithFallback(line, { normalizedForm: nf });
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === english)).toBe(true);
        expect(mockAiNormalize.mock.calls[0][0]).toBe(english);
    });

    // baseName (not only normalizedName) carries the English word: GENERIC_FALLBACKS reads baseName, so the
    // segmenter's `vino` gets the English `wine` line's query (`white wine`), as the solo line `vino` does.
    // s473 S2: `una taza de` before a composite keeps the cup; only the name moves.
    it.each([
        ['una taza de arroz con frijoles', 'rice and beans'],
        ['una taza de café con leche', 'cafe con leche'],
        ['una taza de sopa de arroz', 'mexican rice'],
        ['una taza de caldo de pollo', 'chicken soup'],
        ['1 taza de caldo de pollo', 'chicken soup'],
        ['una taza de sopa de pollo', 'chicken soup'],
        ['una taza de caldo de res', 'mexican beef soup'],
        ['una taza de café de olla', 'mexican coffee'],
        ['una taza de fruta picada', 'fruit salad'],
        ['una taza de sopa de lentejas', 'lentil soup'],
        ['media taza de tinga de pollo', 'chicken tinga'],
        ['una taza de arroz con gandules', 'puerto rican rice and pigeon peas'],
        ['una taza de sopa de verduras', 'vegetable soup'],
        ['una taza de arroz rojo', 'mexican rice'],
        ['una taza de sopa de frijol', 'bean soup'],
        ['una taza de papaya picada', 'papaya'],
        ['media taza de ensalada de pollo', 'chicken salad'],
        ['una taza de caldo de verduras', 'vegetable soup'],
        ['una taza de puré de papa', 'mashed potatoes'],
        ['una taza de caldo de albondigas', 'meatball soup'],
        ['una taza de ensalada de manzana', 'apple salad'],
        ['una taza de natilla', 'custard'],
        ['una taza de atole', 'atole corn meal beverage'],
        ['una taza de champurrado', 'champurrado corn beverage'],
    ])('%s keeps the cup and retrieves %s', async (line, english) => {
        await mapIngredientWithFallback(line);
        const parsed = mockGatherCandidates.mock.calls.map((c) => c[1] as { name?: string; unit?: string } | null);
        expect(parsed.length).toBeGreaterThan(0);
        expect(parsed.every((p) => p?.unit === 'cup' && p?.name === english)).toBe(true);
        expect(queries().every((q) => q === english)).toBe(true);
    });

    // s483 ES-DISH-2: the cut names and a longer dish keep their own name in retrieval.
    it.each([
        ['un atole de fresa', 'un atole de fresa'],
        ['una sincronizada', 'una sincronizada'],
        ['tres hotcakes', 'hotcakes'],
        ['un atole de guayaba', 'un atole de guayaba'],
        ['tostadas de tinga de pollo', 'tostadas de tinga de pollo'],
    ])('ES-DISH-2 control %s keeps %s in retrieval', async (line, name) => {
        await mapIngredientWithFallback(line);
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === name)).toBe(true);
    });

    // s483 ES-DISH-3: the cut names keep their own name in retrieval.
    it.each([
        ['dos tamales de pollo', 'tamales de pollo'],
        ['un tamal de pollo', 'un tamal de pollo'],
        ['carne molida', 'carne molida'],
        ['tres tacos al pastor', 'tacos al pastor'],
        ['chilaquiles rojos', 'chilaquiles rojos'],
        ['pollo rostizado', 'pollo rostizado'],
        ['una taza de te de canela', 'te de canela'],
    ])('ES-DISH-3 control %s keeps %s in retrieval', async (line, name) => {
        await mapIngredientWithFallback(line);
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === name)).toBe(true);
    });

    // s483 ES-DISH-4: the cut names and the neighbours keep their own name in retrieval.
    it.each([
        ['un taco de bistec', 'un taco de bistec'],
        ['dos tortas de jamon', 'tortas de jamon'],
        ['dos licuados de mango', 'licuados de mango'],
        ['dos aguas de horchata', 'aguas de horchata'],
        ['ensalada de papa', 'ensalada de papa'],
        ['bistec encebollado', 'bistec encebollado'],
        ['dos tacos de chorizo', 'tacos de chorizo'],
        ['quesadilla de flor de calabaza', 'quesadilla de flor de calabaza'],
        ['caldo de albondigas de pollo', 'caldo de albondigas de pollo'],
        ['pure de papa en polvo', 'pure de papa en polvo'],
    ])('ES-DISH-4 control %s keeps %s in retrieval', async (line, name) => {
        await mapIngredientWithFallback(line);
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === name)).toBe(true);
    });

    // s483 ES-DISH-5: the cut names, the other number left out and a longer dish keep their own name in retrieval.
    it.each([
        ['dos tamales de frijol', 'tamales de frijol'],
        ['tres tacos de frijol', 'tacos de frijol'],
        ['una tortita de carne', 'una tortita de carne'],
        ['un elotito cocido', 'un elotito cocido'],
        ['dos tortas de chorizo', 'tortas de chorizo'],
        ['dos licuados de papaya', 'licuados de papaya'],
        ['pollo en mole', 'pollo en mole'],
        ['gelatina de leche', 'gelatina de leche'],
        ['dos cocteles de camaron', 'cocteles de camaron'],
        ['torta de pierna adobada', 'torta de pierna adobada'],
    ])('ES-DISH-5 control %s keeps %s in retrieval', async (line, name) => {
        await mapIngredientWithFallback(line);
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === name)).toBe(true);
    });

    // s483 ES-DISH-6: the cut names, the other number left out and a longer dish keep their own name in retrieval.
    it.each([
        ['tres tacos de canasta', 'tacos de canasta'],
        ['dos tacos de papa', 'tacos de papa'],
        ['una tortita de atun', 'una tortita de atun'],
        ['dos tortas ahogadas', 'tortas ahogadas'],
        ['sopa de flor de calabaza', 'sopa de flor de calabaza'],
        ['costillas en salsa verde', 'costillas en salsa verde'],
        ['huevos en salsa verde', 'huevos en salsa verde'],
        ['pollo entomatado', 'pollo entomatado'],
        ['mixiotes', 'mixiotes'],
        ['natillas', 'natillas'],
        ['pollo a la crema', 'pollo a la crema'],
        ['sopa fria de coditos', 'sopa fria de coditos'],
    ])('ES-DISH-6 control %s keeps %s in retrieval', async (line, name) => {
        await mapIngredientWithFallback(line);
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === name)).toBe(true);
    });

    // s483 ES-DISH-6: the query builder spells `green beans` as `green string beans`, as it does for the English line itself.
    // s485 SPLIT-EXTRA: normalization-rules.json reads `oatmeal` as `rolled oats` in retrieval and keeps `cooked` (live: the
    // MappingEventLog normalizedForm of the twin is `cooked rolled oats`); the normalize input reads the door's name.
    it.each([
        ['una taza de avena con leche', 'avena con leche'],
        ['un plato de avena con leche', 'avena con leche'],
        ['una avena con leche', 'avena con leche'],
        // s485 AVENA-MILK-TAIL
        ['una taza de avena con leche deslactosada', 'avena con leche deslactosada'],
        ['un tazón de avena con leche de almendra', 'avena con leche de almendra'],
        ['dos tazas de avena con leche light', 'avena con leche light'],
    ])('segmenter item %s (normalizedForm %s): the normalize input reads cooked oatmeal, retrieval cooked rolled oats', async (line, nf) => {
        await mapIngredientWithFallback(line, { normalizedForm: nf });
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === 'cooked rolled oats')).toBe(true);
        expect(mockAiNormalize.mock.calls[0][0]).toBe('cooked oatmeal');
    });

    it('ejotes a la mexicana: parsed.name and the normalize input read sauteed green beans, retrieval sauteed green string beans', async () => {
        await mapIngredientWithFallback('ejotes a la mexicana');
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === 'sauteed green string beans')).toBe(true);
        expect(parsedNames().every((n) => n === 'sauteed green beans')).toBe(true);
        expect(mockAiNormalize.mock.calls[0][0]).toBe('sauteed green beans');
    });

    it.each([
        ['un vino', 'vino'],
        ['vino', undefined],
        ['wine', undefined],
    ])('%s (normalizedForm %s) retrieves white wine, like English `wine`', async (line, nf) => {
        await mapIngredientWithFallback(line, nf ? { normalizedForm: nf } : {});
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === 'white wine')).toBe(true);
    });

    it.each([
        ['luna bar', 'luna bar'],
        ['luna protein bar', 'luna protein bar'],
        ['cafe con leche', 'cafe con leche'],
        ['chorizo al vino tinto', 'chorizo al vino tinto'],
        ['enchiladas de queso', 'enchiladas de queso'],
        ['platano macho', 'platano macho'],
        ['frijoles refritos', 'frijoles refritos'],
        ['pozole verde', 'pozole verde'],
        ['dos enchiladas verdes', 'enchiladas verdes'],
        ['un platito de caldo de pollo', 'un platito de caldo de pollo'], // s483 ES-VESSELS: `un plato de` moved (below)
    ])('control %s keeps its own name in retrieval', async (line, name) => {
        await mapIngredientWithFallback(line);
        expect(queries().length).toBeGreaterThan(0);
        expect(queries().every((q) => q === name)).toBe(true);
    });

    // s483 ES-VESSELS: `plato` and `tazón` are units, so the member rides the input door (seat 1) and the vessel stays the unit.
    it.each([
        ['un plato de caldo de pollo', 'plate', 'chicken soup'],
        ['un tazón de caldo de pollo', 'bowl', 'chicken soup'],
        ['dos platos de caldo de pollo', 'plate', 'chicken soup'],
        ['un plato de caldo de pescado', 'plate', 'fish soup'],
        ['un tazón de sopa de verduras', 'bowl', 'vegetable soup'],
        ['un plato de espagueti rojo', 'plate', 'spaghetti marinara'],
        ['un vaso de agua de horchata', 'glass', 'horchata'],
        ['un vaso de jugo verde', 'glass', 'green juice'],
        ['un plato de sopa de pasta', 'plate', 'noodle soup'],
        ['un plato de mole de olla', 'plate', 'mexican beef soup'],
        ['un tazón de caldo de verduras', 'bowl', 'vegetable soup'],
        ['un plato de ensalada de atún', 'plate', 'tuna salad'],
        ['un vaso de agua de limón', 'glass', 'limeade'],
        ['un plato de caldo de queso', 'plate', 'potato cheese soup'],
        ['un plato de espagueti blanco', 'plate', 'spaghetti alfredo'],
        ['un vaso de licuado de papaya', 'glass', 'papaya smoothie'],
        ['un plato de higado encebollado', 'plate', 'beef liver'],
        ['un plato de caldo de gallina', 'plate', 'chicken soup'],
        ['un plato de carne en su jugo', 'plate', 'mexican beef soup'],
        ['un plato de sopa de coditos', 'plate', 'mexican noodle soup'],
        ['un plato de crema de calabaza', 'plate', 'squash soup'],
        ['un vaso de licuado de chocolate', 'glass', 'chocolate milk'],
        ['un plato de puntas a la mexicana', 'plate', 'beef tips'],
        ['un vaso de atole', 'glass', 'atole corn meal beverage'],
        ['un vaso de champurrado', 'glass', 'champurrado corn beverage'],
    ])('%s keeps the %s and retrieves %s', async (line, unit, english) => {
        await mapIngredientWithFallback(line);
        const parsed = mockGatherCandidates.mock.calls.map((c) => c[1] as { name?: string; unit?: string } | null);
        expect(parsed.length).toBeGreaterThan(0);
        expect(parsed.every((p) => p?.unit === unit && p?.name === english)).toBe(true);
        expect(queries().every((q) => q === english)).toBe(true);
    });
});
