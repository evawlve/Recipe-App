/**
 * s481 ES-ANSWER: the Spanish whole-name table, SEAT 2, read on the normalize model's answer
 * (rewriteSpanishStapleAnswer() in spanish-staple-names.ts, called in mapIngredientWithFallback()).
 *
 * Live on deploy 67 (2026-12-05, cold): `un plato de caldo de pollo` -> Campbell's "Caldo De Pollo" (a broth)
 * 240 g / 8 kcal. `plato` is no unit and no article, so the table's input seats never see the member; the
 * Spanish normalize answers `caldo de pollo` (AiNormalizeCache `ES:un plato de caldo de pollo`, 2026-11-09) and
 * that answer reached retrieval untranslated. Seat 2 rewrites an answer that IS a member when the user's own
 * line holds the member's words. Pinned: the pure function, and three mapper seams that read the answer
 * (the last retrieval query, the rerank query, the saved canonicalBase).
 * Mock preamble copied from chain-brand-reassert.test.ts.
 */

const mockHydrate = jest.fn();
const mockSimplify = jest.fn();

// Generic prisma stub: every model answers "nothing found" for any verb.
// (House pattern from abstention-confidence.test.ts — enumerating models by
// hand has previously made a sibling file assert nothing.)
jest.mock('../../db', () => {
    const emptyFor = (verb: string) =>
        jest.fn().mockResolvedValue(verb.startsWith('findMany') ? [] : null);
    const model = new Proxy({}, { get: (_t, verb: string) => emptyFor(verb) });
    return { prisma: new Proxy({}, { get: () => model }) };
});

jest.mock('../ai-normalize');
jest.mock('../normalize-gate', () => {
    const actual = jest.requireActual('../normalize-gate');
    return { ...actual, shouldNormalizeLlm: jest.fn() };
});
jest.mock('../validated-mapping-helpers', () => {
    const actual = jest.requireActual('../validated-mapping-helpers');
    return {
        ...actual,
        getValidatedMapping: jest.fn(),
        getValidatedMappingByNormalizedName: jest.fn(),
        saveValidatedMapping: jest.fn(),
        getAiNormalizeCache: jest.fn(),
        saveAiNormalizeCache: jest.fn(),
        trackValidationFailure: jest.fn(),
    };
});
jest.mock('../ai-synonym-generator');
jest.mock('../learned-synonyms');
jest.mock('../cache-search', () => {
    const actual = jest.requireActual('../cache-search');
    return { ...actual, getCachedFoodWithRelations: jest.fn() };
});
jest.mock('../cache');
jest.mock('../hydrate-cache');
jest.mock('../deferred-hydration');
jest.mock('../serving-backfill');
jest.mock('../ai-backfill', () => ({
    insertAiServing: jest.fn(),
    backfillWeightServing: jest.fn().mockResolvedValue({ success: false, reason: 'skip' }),
}));
jest.mock('../gather-candidates', () => {
    const actual = jest.requireActual('../gather-candidates');
    return { ...actual, gatherCandidates: jest.fn() };
});
jest.mock('../simple-rerank', () => {
    const actual = jest.requireActual('../simple-rerank');
    return { ...actual, simpleRerank: jest.fn() };
});
// Stage-1a seam: ALL 10 mapper call sites route through this import.
jest.mock('../serving/hydration-lane', () => {
    const actual = jest.requireActual('../serving/hydration-lane');
    return { ...actual, hydrateAndSelectServing: (...a: unknown[]) => mockHydrate(...a) };
});
// TRAP (handoff §5): AI_NUTRITION_BACKFILL_ENABLED defaults TRUE — an unmocked
// backfill dials the jest LLM blackhole and fails as ECONNREFUSED.
jest.mock('../ai-nutrition-backfill', () => ({
    requestAiNutrition: jest.fn().mockResolvedValue({ status: 'error', reason: 'skip' }),
    extractBaseFoodContext: jest.fn().mockReturnValue(null),
    getAiServingGrams: jest.fn().mockResolvedValue(null),
    createAiNutritionBudget: (max: number) => ({ remaining: max, spent: 0 }),
}));
// Step 2b-ii seam: the mapper dynamic-imports './ai-simplify'; jest.mock still
// intercepts it (producer-simplify-exits.test.ts pattern).
jest.mock('../ai-simplify', () => {
    const actual = jest.requireActual('../ai-simplify');
    return { ...actual, aiSimplifyIngredient: (...a: unknown[]) => mockSimplify(...a) };
});
// The Mac .env sets ENABLE_MAPPING_ANALYSIS=true; unmocked, every run of this
// file wrote a real logs/mapping-analysis-*.json session file from inside jest
// (measured). Automock suffices — producer-cache-failure-research.test.ts
// proves it against the full mapper.
jest.mock('../mapping-logger');
// Unmocked, the first gather loads the real ONNX embedding model
// (embedding.model_loaded fired after every run of this file — measured).
jest.mock('../../search/query-embedding', () => ({
    SEMANTIC_SEARCH_ENABLED: false,
    CORPUS_POOLING: 'cls',
    warmupEmbedder: jest.fn(),
    embedQuery: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../ai/structured-client', () => {
    const actual = jest.requireActual('../../ai/structured-client');
    return {
        ...actual,
        callStructuredLlm: jest.fn().mockResolvedValue({
            status: 'error',
            error: 'llm disabled in unit tests',
            provider: 'openrouter',
            model: 'none',
            durationMs: 0,
        }),
    };
});

import { mapIngredientWithFallback, type FatsecretMappedIngredient } from '../map-ingredient-with-fallback';
import { isCountedToastLine } from '../counted-toast-escape';
import { aiNormalizeIngredient } from '../ai-normalize';
import { shouldNormalizeLlm } from '../normalize-gate';
import {
    getValidatedMapping,
    getValidatedMappingByNormalizedName,
    saveValidatedMapping,
    getAiNormalizeCache,
} from '../validated-mapping-helpers';
import { findCanonicalName, getKnownSynonyms, saveSynonyms } from '../ai-synonym-generator';
import { getLearnedSynonyms, extractTermsFromIngredient } from '../learned-synonyms';
import { getCachedFoodWithRelations } from '../cache-search';
import { ensureFoodCached } from '../cache';
import { hydrateSingleCandidate } from '../hydrate-cache';
import { queueForDeferredHydration } from '../deferred-hydration';
import { backfillOnDemand } from '../serving-backfill';
import { insertAiServing } from '../ai-backfill';
import { gatherCandidates, type UnifiedCandidate } from '../gather-candidates';
import { simpleRerank } from '../simple-rerank';
import { rewriteSpanishStapleAnswer, rewriteSpanishStapleNames } from '../spanish-staple-names';

const cand = (id: string, name: string, brandName: string | null, score: number): UnifiedCandidate => ({
    id,
    source: 'off',
    name,
    brandName,
    score,
    nutrition: { kcal: 30, protein: 2, carbs: 3, fat: 1, per100g: true },
    servings: [{ description: '1 cup (241 g)', grams: 241, isDefault: true }],
    rawData: { barcode: id.replace('off_', ''), name, brandName, nutrientsPer100g: { calories: 30, protein: 2, carbs: 3, fat: 1 }, servings: [] },
});

const hydratedResultFor = (winner: UnifiedCandidate, confidence: number, rawLine: string): FatsecretMappedIngredient => ({
    source: 'off',
    foodId: winner.id,
    foodName: winner.name,
    brandName: winner.brandName ?? null,
    servingId: null,
    servingDescription: '1 cup',
    grams: 241,
    kcal: 75,
    protein: 5,
    carbs: 7,
    fat: 2,
    confidence,
    quality: 'high',
    rawLine,
});

const modelAnswer = (name: string, base: string) => ({
    status: 'success',
    normalizedName: name,
    canonicalBase: base,
    isBranded: false,
    synonyms: [],
    prepPhrases: [],
    sizePhrases: [],
});

const gatherNames = () => (gatherCandidates as jest.Mock).mock.calls.map(c => c[2] as string);
const rerankQueries = () => (simpleRerank as jest.Mock).mock.calls.map(c => c[0] as string);
const savedBase = () => (saveValidatedMapping as jest.Mock).mock.calls.map(c => c[3].canonicalBase as string);
let currentLine = '';

beforeEach(() => {
    jest.clearAllMocks();
    (shouldNormalizeLlm as jest.Mock).mockReturnValue({ shouldCallLlm: true, reason: 'test_gate_call', confidence: 0.2 });
    (getValidatedMapping as jest.Mock).mockResolvedValue(null);
    (getValidatedMappingByNormalizedName as jest.Mock).mockResolvedValue(null);
    (getAiNormalizeCache as jest.Mock).mockResolvedValue(null);
    (saveValidatedMapping as jest.Mock).mockResolvedValue(undefined);
    (findCanonicalName as jest.Mock).mockResolvedValue(null);
    (getKnownSynonyms as jest.Mock).mockReturnValue([]);
    (saveSynonyms as jest.Mock).mockResolvedValue(undefined);
    (getLearnedSynonyms as jest.Mock).mockResolvedValue([]);
    (extractTermsFromIngredient as jest.Mock).mockReturnValue([]);
    (getCachedFoodWithRelations as jest.Mock).mockResolvedValue(null);
    (ensureFoodCached as jest.Mock).mockResolvedValue(null);
    (hydrateSingleCandidate as jest.Mock).mockResolvedValue(true);
    (queueForDeferredHydration as jest.Mock).mockImplementation(() => undefined);
    (backfillOnDemand as jest.Mock).mockResolvedValue({ success: false, reason: 'skip' });
    (insertAiServing as jest.Mock).mockResolvedValue({ success: false, reason: 'skip' });
    mockSimplify.mockResolvedValue(null);
    mockHydrate.mockImplementation(async (winner: UnifiedCandidate, _p, confidence: number) =>
        hydratedResultFor(winner, confidence, currentLine));
});

/** A one-record pool named like the query the test expects to reach rerank (the token filter drops any other). */
function stubPool(name: string) {
    (gatherCandidates as jest.Mock).mockImplementation(async () => [cand('off_s1', name, null, 5)]);
    (simpleRerank as jest.Mock).mockReturnValue({ winner: { id: 'off_s1' }, confidence: 0.9, reason: 'exact_match', sortedCandidates: [] });
}

describe('rewriteSpanishStapleAnswer(): a member answer, when the line holds its words', () => {
    // Every row: a logged line (MappingEventLog, census 2026-12-05) and the model answer it carries.
    it.each([
        ['caldo de pollo', 'un plato de caldo de pollo', 'chicken soup'],
        ['enchiladas rojas', 'una orden de enchiladas rojas', 'red enchiladas'],
        ['quesadilla de queso', 'una quesadilla de queso', 'quesadilla'],
        ['cerveza', 'una lata de 473 ml de cerveza', 'beer'],
        ['chocolate caliente', 'una taza grande de chocolate caliente', 'hot chocolate'],
        ['chocolate caliente', '12 oz de chocolate caliente', 'hot chocolate'],
        ['café con leche', 'una taza de cafe con leche', 'cafe con leche'],
        ['Caldo de Pollo', 'UN PLATO DE CALDO DE POLLO', 'chicken soup'],
        ['un caldo de pollo', 'un tazón de caldo de pollo', 'chicken soup'],
        // s483 ES-DISH: the model trims the vessel or the dish word and answers a member
        ['frijoles', 'una taza de frijoles de la olla', 'pinto beans'],
        ['frijoles', 'un plato de frijoles de la olla', 'pinto beans'],
        ['pozole rojo', 'un plato de pozole rojo', 'pozole'],
        ['pozole rojo', 'un pozole rojo con dos tostadas', 'pozole'],
        ['caldo de res', 'un plato de caldo de res', 'mexican beef soup'],
        ['licuado de platano', 'un licuado de platano', 'banana milk'],
        // s483 ES-DISH-2: answers the model gave on vessel and order lines (offline replay, pin db9c5e93)
        ['sopa de lentejas', 'un plato de sopa de lentejas', 'lentil soup'],
        ['sopa de albóndigas', 'un tazón de sopa de albóndigas', 'meatball soup'],
        ['huevos divorciados', 'una orden de huevos divorciados', 'fried eggs'],
        ['fruta picada', 'un plato de fruta picada', 'fruit salad'],
        ['tinga de pollo', 'un plato de tinga de pollo', 'chicken tinga'],
        ['coctel de camarón', 'un plato de coctel de camaron', 'mexican shrimp cocktail'],
        ['flautas de pollo', 'una orden de flautas de pollo', 'chicken flautas'],
        ['picadillo de res', 'un plato de picadillo de res', 'picadillo'],
        ['calabacitas a la mexicana', 'un plato de calabacitas a la mexicana', 'sauteed zucchini'],
        ['pollo en salsa verde', 'un plato de pollo en salsa verde', 'chicken chile verde'],
        ['arroz con gandules', 'un plato de arroz con gandules', 'puerto rican rice and pigeon peas'],
        ['una corona', 'una corona', 'corona extra'],
        ['corona', 'un vaso de corona', 'corona extra'],
        // s483 ES-DISH-3: answers the model gave on order and wrapper lines (offline replay, pin 4929a1ae)
        ['tacos de bistec', 'una orden de tacos de bistec', 'steak tacos'],
        ['huevo a la mexicana', 'un plato de huevo a la mexicana', 'scrambled eggs'],
        ['sopa de verduras', 'un platito de sopa de verduras', 'vegetable soup'],
        ['huevos estrellados', 'una orden de huevos estrellados', 'fried eggs'],
        ['caldo de pescado', 'un platito de caldo de pescado', 'fish soup'],
        // s483 ES-DISH-4: a wrapper or a trailing word the model trims (the Taco Bell line is AiNormalizeCache `ES:`, 2026-12-08)
        ['quesadillas de queso', 'dos quesadillas de queso', 'quesadillas'],
        ['quesadilla de pollo', 'una quesadilla de pollo de taco bell', 'chicken quesadilla'],
        ['caldo de verduras', 'un plato de caldo de verduras', 'vegetable soup'],
        ['mole de olla', 'un platito de mole de olla', 'mexican beef soup'],
        ['puerco en salsa verde', 'carne de puerco en salsa verde', 'pork chile verde'],
        ['enchilada de pollo', 'una enchilada de pollo verde', 'chicken enchilada'],
        ['ensalada de atun', 'una porción de ensalada de atún', 'tuna salad'],
        ['pure de papa', 'una porción de puré de papa', 'mashed potatoes'],
        ['quesadillas de pollo', 'dos quesadillas de pollo', 'chicken quesadillas'],
        // s483 ES-DISH-5: a wrapper or a trailing word the model trims
        ['caldo de queso', 'un plato hondo de caldo de queso', 'potato cheese soup'],
        ['cuerno', 'un cuerno de mantequilla', 'croissant'],
        ['agua de limon', 'una jarra de agua de limón', 'limeade'],
        ['espagueti blanco', 'un poco de espagueti blanco', 'spaghetti alfredo'],
        ['torta cubana', 'una torta cubana grande', 'cuban sandwich'],
        ['licuado de manzana', 'un licuado de manzana con miel', 'apple smoothie'],
        ['elotes cocidos', 'dos elotes cocidos con limon', 'corn on the cob'],
        ['elote cocido', 'un elote cocido con mantequilla', 'corn on the cob'],
        ['omelettes de queso', 'dos omelettes de queso con jamon', 'cheese omelet'],
        ['higado encebollado', 'un platito de hígado encebollado', 'beef liver'],
        // s483 ES-DISH-6: a wrapper or a trailing word the model trims
        ['caldo de gallina', 'un plato hondo de caldo de gallina', 'chicken soup'],
        ['carne en su jugo', 'un platito de carne en su jugo', 'mexican beef soup'],
        ['sopa de coditos', 'un poco de sopa de coditos', 'mexican noodle soup'],
        ['pescados a la plancha', 'dos pescados a la plancha', 'grilled fish'],
        ['caldos de gallina', 'dos caldos de gallina', 'chicken soup'],
        ['torta ahogada', 'una torta ahogada grande', 'carnitas sandwich'],
        ['natilla', 'un vasito de natilla', 'custard'],
        ['natilla', 'una natilla', 'custard'],
        ['pescado a la plancha', 'un filete de pescado a la plancha', 'grilled fish'],
        ['budin de pan', 'una rebanada de budín de pan', 'bread pudding'],
        ['licuado de chocolate', 'un licuado de chocolate bien frio', 'chocolate milk'],
        // s483 PAN-DULCE-ATOLE: a vessel, a wrapper, a claim or a trailing word the model trims
        ['atole', 'un vaso de atole', 'atole corn meal beverage'],
        ['atole', 'un jarro de atole', 'atole corn meal beverage'],
        ['atole', 'un atole sin azúcar', 'atole corn meal beverage'],
        ['atole', 'un poco de atole', 'atole corn meal beverage'],
        ['atole de elote', 'un atole de elote', 'atole corn meal beverage'],
        ['champurrado', 'un champurrado', 'champurrado corn beverage'],
        ['champurrado', 'una taza de champurrado', 'champurrado corn beverage'],
        ['conchas', 'dos conchas de vainilla', 'concha'],
        ['oreja', 'una oreja grande', 'mexican sweet roll'],
        ['donas', 'dos donas glaseadas', 'donuts'],
        // s485 DRY-FOR-PREPARED: the model's live answer (deploy 80) for a tablet line is the member (a disclosed move); a vessel it trims
        ['chocolate abuelita', 'una tableta de chocolate abuelita', 'hot chocolate'],
        ['capuchino', 'un jarro de capuchino', 'cappuccino coffee'],
        // s485 ES-DISH-8: the model's live answer (deploy 80, MappingEventLog normalizedForm) is the member
        ['pastel', 'un pedazo de pastel', 'cake'],
        ['dona', 'una dona', 'donut'],
        ['dona de chocolate', 'una dona de chocolate', 'chocolate glazed donut'],
        ['torta de milanesa', 'a torta de milanesa', 'steak sandwich'],
        ['elote en vaso', 'un elote en vaso', 'elote style corn'],
        ['elote asado', 'elote asado', 'corn on the cob'],
        ['ensalada verde', 'ensalada verde', 'garden salad'],
        // s490 SALAD-ID: the model collapses a plain-salad line to the bare word (MappingEventLog normalizedForm, last 60 days)
        ['ensalada', 'una ensalada grande', 'garden salad'],
        ['ensalada', 'un poquito de ensalada', 'garden salad'],
        ['ensalada', '200 g de ensalada', 'garden salad'],
        ['salad', '1 salad', 'garden salad'],
        ['salad', 'homemade salad', 'garden salad'],
        // s490 NAMED-SALAD-GUARD: plain-salad lines from MappingEventLog keep the twin (size, portion, count, `sin aderezo`)
        ['salad', 'half a plate of salad', 'garden salad'],
        ['ensalada', 'bastante ensalada', 'garden salad'],
        ['ensalada', 'ensalada sin aderezo', 'garden salad'],
        ['salad', 'a side salad', 'garden salad'],
        ['salad', '100g salad', 'garden salad'],
        ['Salad', 'garden salad', 'garden salad'],
        // s490 SALAD-PLURAL-ID: a plain plural line typed alone
        ['ensaladas', 'ensaladas', 'garden salad'],
        ['Salad', 'garden restaurant salad', 'garden salad'],
        ['salad', '2 1/2 cups of mixed green salad', 'garden salad'],
        ['ensalada', 'ensalada de lechuga', 'garden salad'],
        ['cebollitas', 'carne asada con nopales cebollitas y tortillas', 'green onions'],
        ['papa al horno', 'una papa al horno', 'baked potato'],
        // s485 SPLIT-EXTRA: the model's live answer (deploy 80, MappingEventLog normalizedForm) for a kept-whole item is the member
        ['avena con leche', 'una taza de avena con leche', 'cooked oatmeal'],
        ['atole con leche', 'atole con leche', 'atole corn meal beverage'],
        ['burrito de frijoles con queso', 'un burrito de frijoles con queso', 'bean and cheese burrito'],
        ['carne de res guisada', 'carne de res guisada', 'beef stew'],
        ['gelatina de fresa', 'gelatina de fresa', 'strawberry gelatin'],
        ['carne de puerco en salsa verde', 'carne de puerco en salsa verde', 'pork chile verde'],
        // s487 TLAYUDA: the model's live answer (deploy 83, MappingEventLog normalizedForm, 2026-12-10) is the member
        ['tlayuda', 'tlayuda de tasajo', 'beef and bean tostada'],
        ['tlayuda', 'una tlayuda', 'beef and bean tostada'],
        ['Tlayuda', 'tlayuda mixta', 'beef and bean tostada'],
        // s490 TLAYUDA-2: a new member the line holds
        ['clayuda', 'una clayuda', 'beef and bean tostada'],
        ['tlayuda de chorizo', 'una tlayuda de chorizo', 'beef and bean tostada'],
    ])('answer %s for %s -> %s', (answer, line, english) => {
        expect(rewriteSpanishStapleAnswer(answer, line)).toBe(english);
    });

    it.each([
        // the line never typed the member: a model translation INTO a member is left alone
        ['caldo de pollo', 'consome de pollo'],
        ['cerveza', 'una michelada'],
        ['cafe', 'un cafecito'],
        ['sal', 'salsa verde'],
        ['platano', 'un licuado de banana'],
        // not a member (whole name, one article): the answer keeps its name
        ['beans', 'frijoles'],
        ['refried beans', 'frijoles refritos'],
        ['pozole', 'un plato de pozole rojo'],
        ['oats', 'un tazon de avena'],
        ['licuado de platano', 'un licuado de banana'],
        ['knorr caldo de pollo', 'un sobre de caldo de pollo knorr'],
        ['caldo de pollo con arroz', 'caldo de pollo con arroz'],
        ['chicken soup', 'un plato de caldo de pollo'],
        ['', 'un plato de caldo de pollo'],
        // s483 ES-DISH-2: the cut names stay out; an answer that is no member, or a member the line never typed, is kept
        ['sincronizada', 'una sincronizada'],
        ['hotcakes', 'tres hotcakes'],
        ['fruta', 'un plato de fruta picada'],
        ['lentejas', 'un tazón de sopa de lentejas'],
        ['tinga de pollo', 'tacos de tinga de res'],
        ['sopa de lentejas', 'lentejas con arroz'],
        ['albóndigas en chipotle', 'un plato de albóndigas en chipotle'],
        ['onion', 'una corona'],
        ['arroz con gandules', 'arroz con frijoles'],
        // s483 ES-DISH-3: the cut names stay out, and an answer that is no member keeps its name
        ['tamales de pollo', 'dos tamales de pollo'],
        ['carne molida', 'una taza de carne molida'],
        ['te de canela', 'un te de canela'],
        ['pollo rostizado', 'medio pollo rostizado'],
        ['papaya', 'una taza de papaya picada'],
        ['horchata', 'un vaso de agua de horchata'],
        ['red rice', 'una taza de arroz rojo'],
        ['arroz rojo', 'una taza de arroz blanco'],
        // s483 ES-DISH-4: the cut names stay out; a member the line never typed, or no member, keeps its name
        ['taco de bistec', 'un taco de bistec'],
        ['tortas de jamon', 'dos tortas de jamon'],
        ['licuados de mango', 'dos licuados de mango'],
        ['aguas de horchata', 'dos aguas de horchata'],
        ['ensalada de papa', 'una ensalada de papa'],
        // s490 SALAD-ID: the plural line never typed the singular; a Spanish line never typed `salad`; no member
        ['ensalada', '2 ensaladas'],
        ['salad', 'una ensalada de pollo'],
        ['ensaladas', 'dos ensaladas'],
        // s490 SALAD-PLURAL-ID: a named plural, a sized plural answer (a two-word key), a count word off the plain words
        ['ensaladas', 'dos ensaladas de atun'],
        ['ensaladas', 'tres ensaladas cesar'],
        ['ensaladas grandes', 'dos ensaladas grandes'],
        ['ensaladas chicas', 'ensaladas chicas'],
        ['ensaladas', 'egg salads and ensaladas de pollo'],
        ['side salad', 'a side salad'],
        ['egg salad', 'egg salad'],
        ['pure de papa', 'pure de manzana'],
        ['caldo de verduras', 'un cubito de caldo de res'],
        ['mashed potatoes', 'una taza de pure de papa'],
        // s483 ES-DISH-5: the other number left out, a member the line never typed, or no member, keeps its name
        ['cuerno', 'un cuernito'],
        ['torta de chorizo', 'dos tortas de chorizo'],
        ['licuado de papaya', 'dos licuados de papaya'],
        ['agua de limon', 'una limonada'],
        ['agua de limon', 'un vaso de agua con limón'],
        ['caldo de queso', 'una quesadilla'],
        ['elote cocido', 'un elotito cocido'],
        // s483 ES-DISH-6: the other number left out, a member the line never typed, or a longer name, keeps its name
        ['natilla', 'unas natillas'],
        ['torta ahogada', 'dos tortas ahogadas'],
        ['tortitas de atun', 'una tortita de atun'],
        ['sopa de coditos', 'una ensalada de coditos'],
        ['quesadilla de queso oaxaca', 'una quesadilla de queso'],
        ['crema de calabaza', 'una sopa de flor de calabaza'],
        ['custard', 'una natilla'],
        ['pollo a la crema', 'una pieza de pollo a la crema'],
        ['sopa de coditos', 'una sopa fría de coditos'],
        // s483 PAN-DULCE-ATOLE: the model's own answer for a longer line (live, deploy 80), or a member the line never typed, keeps its name
        ['pork ear', 'una oreja de cerdo'],
        ['pork tacos', 'tacos de oreja'],
        ['besos de moza', 'besos de moza'],
        ['sopa de conchas', 'sopa de conchas'],
        ['conchas de pasta', 'conchas de pasta'],
        ['atole de fresa', 'un atole de fresa'],
        ['champurrado de avena', 'champurrado de avena'],
        ['atole', 'un atolito'],
        ['oreja', 'una orejita'],
        ['donas', 'una dona'],
        // s485 DRY-FOR-PREPARED: the model's live answers (deploy 80) that are no member, the plural, a member the line never typed
        ['capuchino grande', 'un capuchino grande'],
        ['cappuccino', 'un capuchino sin azúcar'],
        ['capuchinos', 'dos capuchinos'],
        ['chocolate abuelita', 'una taza de chocolate'],
        ['chocolate', 'una taza de chocolate abuelita'],
        // s485 ES-DISH-8: the model's live answers (deploy 80) that are no member, a claim it keeps, a member the line never typed
        ['Sugar Free Strawberry Gelatin', 'gelatina de fresa sin azúcar'],
        ['light strawberry gelatin', 'gelatina de fresa light'],
        ['pastel tres leches', 'una rebanada de pastel tres leches'],
        ['pastel de nata', 'a pastel de nata'],
        ['glazed doughnut', 'una dona glaseada de krispy kreme'],
        ['carne guisada', 'carne guisada'],
        ['elote', 'un elote en vaso'],
        ['dona', 'una donita'],
        // s485 SPLIT-EXTRA: live answers that are no member (deploy 80, MappingEventLog), and a member the line never typed
        ['oats with milk', 'avena con leche'],
        ['oat cookies with milk', 'dos galletas de avena con leche'],
        ['avena con leche', 'dos galletas de avena'],
        ['pastel', 'un pastelito'],
        ['cebollitas', 'una cebollita'],
        // s487 TLAYUDA: a member the line never typed, and the tortilla answer the fallback gave
        ['tlayuda', 'una clayuda'],
        ['Tortilla', 'tlayuda'],
        // s490 TLAYUDA-2: the filling answer the fallback gave, and a filling member the line never typed
        ['Chorizo', 'una tlayuda de chorizo'],
        ['tlayuda de chorizo', 'tlayuda'],
        ['clayuda', 'tlayuda'],
        // s490 NAMED-SALAD-GUARD: a named or added-food salad line keeps the model's bare answer (MappingEventLog 2026-07/08/11)
        ['salad', 'egg salad'],
        ['salad', 'salad with chicken'],
        ['ensalada', 'una ensalada pequeña con aguacate'],
        ['ensalada', 'ensalada de pollo'],
        ['ensalada', 'una ensalada de atun'],
        ['ensalada', 'ensalada césar'],
        ['ensalada', 'ensalada rusa'],
        ['salad', 'tuna salad'],
        ['salad', 'caesar salad'],
        ['salad', 'salad dressing'],
        ['salad', 'chicken-salad'],
        ['salad', 'salad salad'],
    ])('answer %s for %s is byte-identical', (answer, line) => {
        expect(rewriteSpanishStapleAnswer(answer, line)).toBe(answer);
    });

    it('the two new members ride the input door too (seat 1)', () => {
        expect(rewriteSpanishStapleNames('una quesadilla de queso')).toBe('quesadilla');
        expect(rewriteSpanishStapleNames('enchiladas rojas')).toBe('red enchiladas');
        expect(rewriteSpanishStapleNames('una orden de enchiladas rojas')).toBe('una orden de enchiladas rojas');
    });
});

describe('s490 TOAST-EN: a pan tostado line keeps its Spanish name when the model answers English toast', () => {
    // The three answers drawn live on deploy 87 (MappingEventLog, 2026-12-11) and their near forms.
    it.each([
        ['toasted bread', 'un pan tostado', 'pan tostado'],
        ['toast', 'un pan tostado', 'pan tostado'],
        ['Toast', 'Un pan tostado', 'pan tostado'],
        ['a slice of toast', 'un pan tostado', 'pan tostado'],
        ['toast', 'pan tostado', 'pan tostado'],
        ['toast', '1 pan tostado', 'pan tostado'],
        ['toasted bread slices', 'dos panes tostados', 'panes tostados'],
        ['2 toasts', 'dos panes tostados', 'panes tostados'],
        ['toasts', 'unos panes tostados', 'panes tostados'],
        ['toasted bread', '3 panes tostados', 'panes tostados'],
        // s490 TOAST-TOSTADAS: the two Spanish answers drawn live (deploy 89, deploy 90) and their near forms
        ['tostadas', 'dos panes tostados', 'panes tostados'],
        ['tostones', 'dos panes tostados', 'panes tostados'],
        ['Tostones', 'Dos panes tostados', 'panes tostados'],
        ['tostón', 'dos panes tostados', 'panes tostados'],
        ['tostadas', '2 panes tostados', 'panes tostados'],
        ['tostadas', 'panes tostados', 'panes tostados'],
        ['tostada', 'un pan tostado', 'pan tostado'],
        ['tostones', 'un pan tostado', 'pan tostado'],
        ['2 tostadas', 'dos panes tostados', 'panes tostados'],
        // s490 TOAST-LINE-AGREE: a count of two to four naming either number (#942 sends the singular ones to the Spanish normalize)
        ['toast', 'dos pan tostado', 'pan tostado'],
        ['toasted bread', '3 pan tostado', 'pan tostado'],
        ['tostadas', 'tres pan tostado', 'pan tostado'],
        ['Toast', 'Dos pan tostado', 'pan tostado'],
        ['toast', '2 pan tostados', 'pan tostado'],
        ['toasted bread slices', 'dos panes tostado', 'panes tostados'],
        ['tostones', 'cuatro pan tostado', 'pan tostado'],
        ['toasts', 'unos pan tostado', 'pan tostado'],
    ])('answer %s for %s -> %s', (answer, line, spanish) => {
        expect(rewriteSpanishStapleAnswer(answer, line)).toBe(spanish);
    });

    it.each([
        // English lines: the user typed toast, the answer stands
        ['toast', 'toast'],
        ['toast', 'a piece of toast'],
        ['toasts', '2 toasts'],
        ['toasted bread', 'toasted bread'],
        // a tostada is not toast, and a longer line is not the whole name
        ['toast', 'una tostada'],
        ['toast', 'pan tostado con mantequilla'],
        ['toast', 'dos rebanadas de pan tostado'],
        ['toast', 'cinco panes tostados'],
        // an answer that is not an English toast name
        ['french toast', 'un pan tostado'],
        ['avocado toast', 'un pan tostado'],
        ['bread', 'un pan tostado'],
        ['pan tostado', 'un pan tostado'],
        // s490 TOAST-TOSTADAS: a tostada or tostones line keeps the model's answer; so does a longer answer
        ['tostadas', 'dos tostadas'],
        ['tostadas', 'una tostada'],
        ['tostones', 'tostones'],
        ['tostones', 'unos tostones'],
        ['tostadas', 'pan tostado con mantequilla'],
        ['tostadas', 'cinco panes tostados'],
        ['tostadas de pollo', 'dos panes tostados'],
        ['fried plantains', 'dos panes tostados'],
        // s490 TOAST-LINE-AGREE: a count outside one to four, a bare mixed-number name, a longer line, a non-toast answer
        ['toast', 'cinco pan tostado'],
        ['toast', '5 pan tostado'],
        ['toast', 'pan tostados'],
        ['toast', 'panes tostado'],
        ['toast', 'dos pan tostado con mantequilla'],
        ['avocado toast', 'dos pan tostado'],
        ['pan tostado', '3 pan tostado'],
    ])('answer %s for %s is byte-identical', (answer, line) => {
        expect(rewriteSpanishStapleAnswer(answer, line)).toBe(answer);
    });

    it('s490 TOAST-LINE-AGREE: every line isCountedToastLine() accepts gets the pull-back', () => {
        const counts = ['un', 'uno', '1', 'unos', 'dos', 'tres', 'cuatro', '2', '3', '4', 'cinco', '5'];
        const names = ['pan tostado', 'pan tostados', 'panes tostado', 'panes tostados'];
        const lines = counts.flatMap((c) => names.map((n) => `${c} ${n}`)).filter((l) => isCountedToastLine(l));
        expect(lines).toHaveLength(31);
        expect(lines.filter((l) => rewriteSpanishStapleAnswer('toast', l) === 'toast')).toEqual([]);
    });
});

describe('the mapper reads the model answer through seat 2', () => {
    it.each([
        // the saved canonicalBase is the canonical key form (sorted, singular): `enchilada red`
        // s483 ES-VESSELS: `plato` is a unit now (seat 1 reads `caldo de pollo`), so seat 2 is pinned on `platito`, still no unit.
        ['un platito de caldo de pollo', 'caldo de pollo', 'chicken soup', 'Chicken Soup', 'chicken soup'],
        ['una orden de enchiladas rojas', 'enchiladas rojas', 'red enchiladas', 'Red Chile Cheese Enchiladas', 'enchilada red'],
        // s485 ES-DISH-8: the 2026-12-08 audit line; `pedazo` is no unit, so only seat 2 reaches the member
        ['un pedazo de pastel', 'pastel', 'cake', 'Cake', 'cake'],
        // s490 TOAST-EN: the model's English answer goes back to the Spanish name the floor row reads; pinned on the
        // bare line since s490 TOAST-KEY (a counted toast line saves nothing: counted-toast-escape.test.ts)
        ['pan tostado', 'toasted bread', 'pan tostado', 'Pan tostado', 'pan tostado'],
        // s490 TOAST-TOSTADAS: a Spanish answer naming another food goes back too, on the bare plural line
        ['panes tostados', 'tostones', 'panes tostados', 'Pan tostado', 'pane tostado'],
    ])('%s -> model %s: the last retrieval query, the rerank query and the saved canonicalBase read %s', async (line, answer, english, record, key) => {
        currentLine = line;
        stubPool(record);
        (aiNormalizeIngredient as jest.Mock).mockResolvedValue(modelAnswer(answer, answer));
        await mapIngredientWithFallback(line);
        const names = gatherNames();
        expect(names[0]).toBe(line);
        expect(names[names.length - 1]).toBe(english);
        expect(rerankQueries().length).toBeGreaterThan(0);
        expect(rerankQueries().every(q => q === english)).toBe(true);
        expect(savedBase()).toEqual([key]);
    });

    it('control: `consome de pollo` -> model `caldo de pollo` keeps the model answer everywhere', async () => {
        currentLine = 'consome de pollo';
        stubPool('Caldo de Pollo');
        (aiNormalizeIngredient as jest.Mock).mockResolvedValue(modelAnswer('caldo de pollo', 'caldo de pollo'));
        await mapIngredientWithFallback(currentLine);
        const names = gatherNames();
        expect(names[names.length - 1]).toBe('caldo de pollo');
        expect(rerankQueries().every(q => q === 'caldo de pollo')).toBe(true);
        expect(savedBase()).toEqual(['caldo de pollo']);
    });

    it('control: an English line whose answer is no member is untouched', async () => {
        currentLine = 'a bowl of chicken noodle soup';
        stubPool('Chicken Noodle Soup');
        (aiNormalizeIngredient as jest.Mock).mockResolvedValue(modelAnswer('chicken noodle soup', 'chicken noodle soup'));
        await mapIngredientWithFallback(currentLine);
        const names = gatherNames();
        expect(names[names.length - 1]).toBe('chicken noodle soup');
        expect(savedBase()).toEqual(['chicken noodle soup']);
    });
});
