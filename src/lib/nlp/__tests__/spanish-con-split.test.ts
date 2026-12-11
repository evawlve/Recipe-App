import { CON_KEEP_WHOLE, splitSpanishCon } from '../spanish-con-split';
import { KEPT_DISH_NAMES } from '../kept-dish-names';

type It = { rawText: string; mealType: string; brand: string; normalizedForm: string };
const it_ = (rawText: string, normalizedForm = rawText, brand = ''): It => ({ rawText, mealType: 'breakfast', brand, normalizedForm });
const texts = (items: It[]): string[] => splitSpanishCon(items).items.map(i => i.rawText);

describe('splitSpanishCon: two foods (Diego 2026-12-01)', () => {
  it.each([
    ['huevos con chorizo', ['huevos', 'chorizo']],
    ['pan con mantequilla', ['pan', 'mantequilla']],
    ['huevos con jamon', ['huevos', 'jamon']],
    ['huevos con jamón', ['huevos', 'jamón']],
    ['cereal con leche', ['cereal', 'leche']],
    ['papas con huevo', ['papas', 'huevo']],
    ['dos huevos con chorizo', ['dos huevos', 'chorizo']],
    ['pan con dos cucharadas de mantequilla', ['pan', 'dos cucharadas de mantequilla']],
    ['una ensalada pequeña con aguacate', ['una ensalada pequeña', 'aguacate']],
    ['pollo con arroz', ['pollo', 'arroz']],
    ['Huevos CON Chorizo', ['Huevos', 'Chorizo']],
    ['pan  con   mantequilla', ['pan', 'mantequilla']],
    ['pan con mantequilla con mermelada', ['pan', 'mantequilla', 'mermelada']],
    ['arroz con pollo con frijoles', ['arroz con pollo', 'frijoles']],
  ])('%s -> %j', (raw, parts) => {
    expect(texts([it_(raw)])).toEqual(parts);
  });

  it('parts keep mealType and brand, and carry normalizedForm ""', () => {
    const { items, splits } = splitSpanishCon([it_('huevos con chorizo', 'huevos con chorizo')]);
    expect(items).toEqual([
      { rawText: 'huevos', mealType: 'breakfast', brand: '', normalizedForm: '' },
      { rawText: 'chorizo', mealType: 'breakfast', brand: '', normalizedForm: '' },
    ]);
    expect(splits).toEqual([{ index: 0, rawText: 'huevos con chorizo', parts: ['huevos', 'chorizo'] }]);
  });

  it('splits in place among other items', () => {
    expect(texts([it_('cafe'), it_('pan con mantequilla'), it_('un jugo')])).toEqual(['cafe', 'pan', 'mantequilla', 'un jugo']);
  });
});

describe('splitSpanishCon: kept whole', () => {
  it.each([...KEPT_DISH_NAMES, ...CON_KEEP_WHOLE])('kept name %s', (name) => {
    const items = [it_(name)];
    const out = splitSpanishCon(items);
    expect(out.items[0]).toBe(items[0]);
    expect(out.splits).toEqual([]);
  });

  it.each([
    'una taza de arroz con pollo', 'un café con leche', 'un vaso de leche con chocolate', 'una hamburguesa doble con queso',
    'un cuarto de libra con queso', 'una barra de chocolate con leche', 'galletas con chispas de chocolate', 'un plato de arroz con frijoles',
    'huevos con sal', 'agua con hielo', 'café con canela', 'té con limón', 'huevos con sal y pimienta',
    'un licuado hecho con platano', 'tacos preparados con carne', 'con refresco', 'pan con', 'conchas', 'pan concha', 'chili con carne',
    'tacos con todo', 'dos tacos de pollo con cebolla y cilantro', 'chiles rellenos con queso', 'mona de pascua bañada con huevo sorpresa',
    'pan cubierto con chocolate', 'un burrito que hice con arroz', 'un vaso de agua con azúcar', 'pollo con mole',
    // s485 SPLIT-EXTRA: the con part is inside the dish (the 2026-12-08 home-week audit lines first)
    'una taza de avena con leche', 'media taza de avena con leche', 'dos tazas de avena con leche', 'un tazón de avena con leche',
    'un plato de avena con leche', 'una avena con leche', 'una avena con leche y una manzana', 'atole con leche', 'un atole con leche',
    'un vaso de atole con leche', 'dos atoles con leche', 'un burrito de frijoles con queso', 'dos burritos de frijoles con queso',
    'un burrito de frijol con queso', 'dos burritos de frijol con queso', 'Un Burrito De Frijoles Con Queso', 'un atole con leche de almendra',
  ])('%s', (raw) => {
    const items = [it_(raw)];
    const out = splitSpanishCon(items);
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toBe(items[0]);
  });

  // s483 CON-DIM: a listed diminutive counts as its base word inside a kept name, on a Spanish line.
  it.each([
    'un cafecito con leche', 'una lechita con chocolate', 'un arrocito con frijolitos', 'una aguita con miel', 'cafecito con leche',
    'una tacita de lechita con chocolate', 'unas fresitas con crema',
  ])('diminutive kept whole: %s', (raw) => {
    const items = [it_(raw)];
    const out = splitSpanishCon(items);
    expect(out.items[0]).toBe(items[0]);
    expect(out.splits).toEqual([]);
  });

  it.each([
    ['unos huevitos con chorizo', ['unos huevitos', 'chorizo']],
    ['una lechita con fresa', ['una lechita', 'fresa']],
    ['lechita con chocolate', ['lechita', 'chocolate']],
    ['un cafecito con leche con pan', ['un cafecito con leche', 'pan']],
    // the fast-path list is masked FIRST: an overlap with CON_KEEP_WHOLE (`chocolate con leche`) keeps the fast-path name
    ['una lechita con chocolate con lechita', ['una lechita con chocolate', 'lechita']],
  ])('diminutive still split: %s -> %j', (raw, parts) => {
    expect(texts([it_(raw)])).toEqual(parts);
  });

  // s485 SPLIT-EXTRA: still two foods, each measured or a longer name the list must not reach (the module comment)
  it.each([
    ['avena con leche', ['avena', 'leche']],
    ['dos galletas de avena con leche', ['dos galletas de avena', 'leche']],
    ['un licuado de avena con leche', ['un licuado de avena', 'leche']],
    ['avena con platano', ['avena', 'platano']],
    ['dos quesadillas de harina con queso', ['dos quesadillas de harina', 'queso']],
    ['quesadillas con queso', ['quesadillas', 'queso']],
    ['una taza de nescafe con leche', ['una taza de nescafe', 'leche']],
    ['gelatina de fresa con leche', ['gelatina de fresa', 'leche']],
    ['un burrito de pollo con queso', ['un burrito de pollo', 'queso']],
    ['frijoles con queso', ['frijoles', 'queso']],
    ['un tamal con atole', ['un tamal', 'atole']],
  ])('s485 SPLIT-EXTRA still split: %s -> %j', (raw, parts) => {
    expect(texts([it_(raw)])).toEqual(parts);
  });

  it('a branded item is never split', () => {
    const items = [it_('nachos con queso', 'nachos con queso', 'taco bell')];
    expect(splitSpanishCon(items).items[0]).toBe(items[0]);
  });

  it('a part another item already carries leaves the host as it is (the segmenter echo)', () => {
    const items = [it_('un pozole rojo con dos tostadas', 'pozole rojo'), it_('dos tostadas')];
    const out = splitSpanishCon(items);
    expect(out.items).toHaveLength(2);
    expect(out.items[0]).toBe(items[0]);
    expect(out.splits).toEqual([]);
  });

  it('never mutates its input', () => {
    const items = [it_('huevos con chorizo')];
    const copy = JSON.parse(JSON.stringify(items));
    splitSpanishCon(items);
    expect(items).toEqual(copy);
  });

  it('every CON_KEEP_WHOLE entry is lowercase ascii, has a con joiner, and is not already in KEPT_DISH_NAMES', () => {
    for (const name of CON_KEEP_WHOLE) {
      expect(name).toMatch(/^[a-z ]+$/);
      expect(name).toMatch(/\bcon\b/);
      expect(KEPT_DISH_NAMES).not.toContain(name);
    }
  });
});

// s485 SEG-REJOIN: the segmenter itself cut these at their `con` (live, deploy 81, warm nosave: MappingEventLog rawLine and
// the parse wire's item rawText). With the line passed, a cup, bowl or plate avena name reaches the mapper whole.
describe('splitSpanishCon(items, line): a kept name the segmenter cut is joined back (s485 SEG-REJOIN)', () => {
  const run = (line: string, parts: string[]) => splitSpanishCon(parts.map(p => it_(p, '')), line);

  it.each([
    ['una taza de avena con leche', ['una taza de avena', 'leche'], ['una taza de avena con leche']],
    ['un plato de avena con leche', ['un plato de avena', 'leche'], ['un plato de avena con leche']],
    ['dos tazas de avena con leche', ['dos tazas de avena', 'leche'], ['dos tazas de avena con leche']],
    ['un tazon de avena con leche', ['un tazon de avena', 'leche'], ['un tazon de avena con leche']],
    ['un tazón de avena con leche', ['un tazón de avena', 'leche'], ['un tazón de avena con leche']],
    ['Una Taza de Avena con Leche', ['Una Taza de Avena', 'Leche'], ['Una Taza de Avena con Leche']],
    ['dos tazas de avena con leche y un platano', ['dos tazas de avena', 'leche', 'un platano'], ['dos tazas de avena con leche', 'un platano']],
    ['una avena con leche y una taza de avena con leche', ['una avena', 'leche', 'una taza de avena', 'leche'], ['una avena', 'leche', 'una taza de avena con leche']],
    // the #906 milk tails: the kept name ends at a word edge, so the tail rides inside the joined item
    ['una taza de avena con leche deslactosada', ['una taza de avena', 'leche deslactosada'], ['una taza de avena con leche deslactosada']],
    ['una taza de avena con leche de almendra', ['una taza de avena', 'leche de almendra'], ['una taza de avena con leche de almendra']],
    ['dos tazas de avena con leche light', ['dos tazas de avena', 'leche light'], ['dos tazas de avena con leche light']],
    // the user's echo: the joined host keeps its echoed head, as a kept-whole segmenter answer does
    ['una taza de avena con leche, una taza de avena', ['una taza de avena', 'leche', 'una taza de avena'], ['una taza de avena con leche', 'una taza de avena']],
  ])('joined: %s', (line, parts, want) => {
    expect(run(line, parts).items.map(i => i.rawText)).toEqual(want);
  });

  it.each([
    ['dos galletas de avena con leche', ['dos galletas de avena', 'leche']],
    ['un licuado de avena con leche', ['un licuado de avena', 'leche']],
    ['avena con leche', ['avena', 'leche']],
    ['cafe con pan', ['cafe', 'pan']],
    ['una taza de avena y leche', ['una taza de avena', 'leche']],
    ['una taza de avena, con leche', ['una taza de avena', 'leche']],
    ['una taza de avena con un vaso de leche', ['una taza de avena', 'un vaso de leche']],
    ['una taza de avena con 1 taza de leche', ['una taza de avena', '1 taza de leche']],
    ['dos tazas de avena con leche', ['2 tazas de avena', 'leche']],
    ['un burrito de pollo con queso', ['un burrito de pollo', 'queso']],
    // (`dos quesadillas de harina con queso` moved to the s490 SPLIT-EXTRA block: never joined, its cheese part is dropped)
    ['oatmeal with milk', ['oatmeal', 'milk']],
    ['a cup of oatmeal with milk', ['a cup of oatmeal', 'milk']],
    ['una taza de avena con leche', ['leche', 'una taza de avena']],
    ['una taza de avenas con leche', ['una taza de avena', 'leche']],
    ['una taza de avena con lechecita', ['una taza de avena', 'leche']],
    // cut live too, but NOT joined: whole, the bare `un`/`una` count bills the category lexicon's default (40 g, 28 g) until a portion row
    ['una avena con leche', ['una avena', 'leche']],
    ['un burrito de frijoles con queso', ['un burrito de frijoles', 'queso']],
    ['dos burritos de frijoles con queso', ['dos burritos de frijoles', 'queso']],
    ['un burrito de frijol con queso', ['un burrito de frijol', 'queso']],
    // KEPT_DISH_NAMES and the other CON_KEEP_WHOLE names are not RE-JOIN members (0 of 5 live sends were cut)
    ['un cafe con leche y un pan dulce', ['un cafe', 'leche', 'un pan dulce']],
    ['un arrocito con frijolitos', ['un arrocito', 'frijolitos']],
  ])('not joined: %s', (line, parts) => {
    const items = parts.map(p => it_(p, ''));
    const out = splitSpanishCon(items, line);
    expect(out.items).toEqual(items);
    expect(out.joins).toEqual([]);
  });

  // s485 REJOIN-2 (live, deploy 82, warm nosave: MappingEventLog rawLine; item sends bill the joined text as the kept-whole line does)
  it.each([
    // (a) the segmenter cut the part WITH its `con`: that `con` reads as the gap's
    ['dos tazas de avena con leche light', ['dos tazas de avena', 'con leche light'], ['dos tazas de avena con leche light']],
    ['una taza de avena con leche', ['una taza de avena', 'con leche'], ['una taza de avena con leche']],
    ['Una Taza de Avena Con Leche', ['Una Taza de Avena', 'Con Leche'], ['Una Taza de Avena con Leche']],
    ['un plato de avena con leche y un platano', ['un plato de avena', 'con leche', 'un platano'], ['un plato de avena con leche', 'un platano']],
    // (b) the atoles: the staple door names `atole con <b>` as it names `atole con leche`
    ['dos atoles con leche de soya', ['dos atoles', 'leche de soya'], ['dos atoles con leche de soya']],
    ['un atole con leche entera', ['un atole', 'leche entera'], ['un atole con leche entera']],
    ['un atole con leche', ['un atole', 'leche'], ['un atole con leche']],
    ['dos atoles con leche', ['dos atoles', 'leche'], ['dos atoles con leche']],
    ['atole con leche', ['atole', 'leche'], ['atole con leche']],
    ['una taza de atole con leche', ['una taza de atole', 'leche'], ['una taza de atole con leche']],
    ['un vaso de atole con leche', ['un vaso de atole', 'leche'], ['un vaso de atole con leche']],
    ['un atole con leche deslactosada', ['un atole', 'leche deslactosada'], ['un atole con leche deslactosada']],
    ['un atole con leche de almendra', ['un atole', 'leche de almendra'], ['un atole con leche de almendra']],
    ['Un Atole con Leche Entera', ['Un Atole', 'Leche Entera'], ['Un Atole con Leche Entera']],
    // (3) reads the tail with the parser's diminutive fold, as the door reads parsed.name
    ['una taza de avena con lechita', ['una taza de avena', 'lechita'], ['una taza de avena con lechita']],
    ['un atole con lechita', ['un atole', 'lechita'], ['un atole con lechita']],
    ['un atole con leche y un pan dulce', ['un atole', 'leche', 'un pan dulce'], ['un atole con leche', 'un pan dulce']],
    // (a) and (b) together
    ['un atole con leche entera', ['un atole', 'con leche entera'], ['un atole con leche entera']],
  ])('REJOIN-2 joined: %s <- %j', (line, parts, want) => {
    const out = run(line, parts);
    expect(out.items.map(i => i.rawText)).toEqual(want);
    expect(out.joins).toHaveLength(1);
  });

  it.each([
    // (a) joins only what (1)-(3) already join: a `con` part changes no membership
    ['dos galletas de avena con leche', ['dos galletas de avena', 'con leche']],
    ['cafe con pan', ['cafe', 'con pan']],
    ['una avena con leche', ['una avena', 'con leche']],
    ['un burrito de frijoles con queso', ['un burrito de frijoles', 'con queso']],
    ['una taza de avena con un vaso de leche', ['una taza de avena', 'con un vaso de leche']],
    ['una taza de avena y leche', ['una taza de avena', 'con leche']],
    ['una taza de avena con leche', ['con leche', 'una taza de avena']],
    // (3) the door does not name these tails, so they stay as cut (whole they bill another food: measured, deploy 82 item sends)
    ['un atole con leche de vainilla', ['un atole', 'leche de vainilla']],
    ['una taza de avena con leche de vainilla', ['una taza de avena', 'leche de vainilla']],
    ['una taza de avena con leche condensada', ['una taza de avena', 'leche condensada']],
    ['una taza de avena con leche de vaca', ['una taza de avena', 'leche de vaca']],
    ['una taza de avena con leche de vainilla', ['una taza de avena', 'con leche de vainilla']],
    ['un atole con leche de vainilla', ['un atole', 'con leche de vainilla']],
    ['un atole con leche condensada', ['un atole', 'leche condensada']],
    ['un atole de vainilla con leche', ['un atole de vainilla', 'leche']],
    ['dos atoles con un vaso de leche', ['dos atoles', 'un vaso de leche']],
    ['un atole y leche', ['un atole', 'leche']],
    ['atole with milk', ['atole', 'milk']],
    ['un champurrado con leche', ['un champurrado', 'leche']],
  ])('REJOIN-2 not joined: %s <- %j', (line, parts) => {
    const items = parts.map(p => it_(p, ''));
    const out = splitSpanishCon(items, line);
    expect(out.items).toEqual(items);
    expect(out.joins).toEqual([]);
  });

  it('a branded part is never joined', () => {
    const items = [it_('una taza de avena', ''), it_('leche', '', 'lala')];
    expect(splitSpanishCon(items, 'una taza de avena con leche lala').items).toEqual(items);
  });

  it('a branded atole part is never joined (s485 REJOIN-2)', () => {
    const items = [it_('un atole', ''), it_('leche', '', 'lala')];
    expect(splitSpanishCon(items, 'un atole con leche lala').items).toEqual(items);
  });

  it('the joined item keeps the first part mealType and brand, gets normalizedForm empty, and is reported in joins', () => {
    const items = [{ ...it_('dos tazas de avena', 'oats'), mealType: 'lunch' }, it_('leche', 'milk')];
    const out = splitSpanishCon(items, 'dos tazas de avena con leche');
    expect(out.items).toEqual([{ rawText: 'dos tazas de avena con leche', mealType: 'lunch', brand: '', normalizedForm: '' }]);
    expect(out.joins).toEqual(['dos tazas de avena con leche']);
    expect(out.splits).toEqual([]);
  });

  it('without a line nothing is joined (offline callers split exactly as before)', () => {
    const items = [it_('una taza de avena', ''), it_('leche', '')];
    const out = splitSpanishCon(items);
    expect(out.items[0]).toBe(items[0]);
    expect(out.items[1]).toBe(items[1]);
    expect(out.joins).toEqual([]);
  });

  it('nothing joined: the same objects come back, and the input is never mutated', () => {
    const items = [it_('huevos', ''), it_('chorizo', ''), it_('una taza de avena', ''), it_('leche', '')];
    const copy = JSON.parse(JSON.stringify(items));
    const out = splitSpanishCon(items, 'huevos con chorizo y una taza de avena con leche');
    expect(out.items.map(i => i.rawText)).toEqual(['huevos', 'chorizo', 'una taza de avena con leche']);
    expect(out.items[0]).toBe(items[0]);
    expect(items).toEqual(copy);
  });
});

describe('splitSpanishCon(items, line): a cheese tail on a dish that holds its cheese is dropped (s490 SPLIT-EXTRA)', () => {
  const run = (line: string, parts: string[]): string[] => splitSpanishCon(parts.map(p => it_(p, '')), line).items.map(i => i.rawText);

  // Live, deploy 83, warm: each line billed the dish plus a bare `queso` part 30 g (off_9339687266388).
  it.each([
    ['dos quesadillas de harina con queso', ['dos quesadillas de harina con queso'], ['dos quesadillas de harina']],
    ['dos quesadillas de harina con queso', ['dos quesadillas de harina', 'queso'], ['dos quesadillas de harina']],
    ['quesadilla con queso', ['quesadilla', 'queso'], ['quesadilla']],
    ['una quesadilla con queso', ['una quesadilla con queso'], ['una quesadilla']],
    ['quesadilla de pollo con queso', ['quesadilla de pollo', 'queso'], ['quesadilla de pollo']],
    ['Quesadilla de Pollo con Queso', ['Quesadilla de Pollo con Queso'], ['Quesadilla de Pollo']],
    ['molletes con queso', ['molletes', 'queso'], ['molletes']],
    ['unos molletes con queso', ['unos molletes con queso'], ['unos molletes']],
    ['3 quesadillas con queso', ['3 quesadillas', 'con queso'], ['3 quesadillas']],
    ['una quesadillita con quesito', ['una quesadillita', 'quesito'], ['una quesadillita']],
    ['una quesadilla grande con queso', ['una quesadilla grande', 'queso'], ['una quesadilla grande']],
    ['una quesadilla con queso y frijoles', ['una quesadilla', 'queso', 'frijoles'], ['una quesadilla', 'frijoles']],
    ['huevos con chorizo y dos quesadillas con queso', ['huevos', 'chorizo', 'dos quesadillas', 'queso'], ['huevos', 'chorizo', 'dos quesadillas']],
  ])('%s %j -> %j', (line, parts, out) => {
    expect(run(line, parts)).toEqual(out);
  });

  // Controls: the cheese is real added cheese, or the dish's cheese is optional, or the line never reads `<dish> con queso`.
  it.each([
    ['burrito con queso extra', ['burrito', 'queso extra'], ['burrito', 'queso extra']],
    ['un burrito de frijoles con queso', ['un burrito de frijoles', 'queso'], ['un burrito de frijoles', 'queso']],
    ['tacos con queso', ['tacos con queso'], ['tacos', 'queso']],
    ['enchiladas con queso', ['enchiladas', 'queso'], ['enchiladas', 'queso']],
    ['dos tostadas de frijol con queso', ['dos tostadas de frijol con queso'], ['dos tostadas de frijol', 'queso']],
    ['quesadilla con queso oaxaca', ['quesadilla', 'queso oaxaca'], ['quesadilla', 'queso oaxaca']],
    ['quesadilla con mucho queso', ['quesadilla con mucho queso'], ['quesadilla', 'mucho queso']],
    ['quesadilla y queso', ['quesadilla', 'queso'], ['quesadilla', 'queso']],
    ['quesadilla con crema', ['quesadilla con crema'], ['quesadilla', 'crema']],
    ['quesadilla con queso', ['quesadilla', 'queso panela'], ['quesadilla', 'queso panela']],
    ['tacos de quesadilla con queso', ['tacos de quesadilla', 'queso'], ['tacos de quesadilla', 'queso']],
    ['pan con mantequilla', ['pan con mantequilla'], ['pan', 'mantequilla']],
  ])('control %s %j -> %j', (line, parts, out) => {
    expect(run(line, parts)).toEqual(out);
  });

  it('a branded cheese part or a branded dish is never dropped', () => {
    expect(splitSpanishCon([it_('quesadilla', ''), it_('queso', '', 'lala')], 'quesadilla con queso lala').items.map(i => i.rawText)).toEqual(['quesadilla', 'queso']);
    expect(splitSpanishCon([it_('quesadilla', '', 'taco bell'), it_('queso', '')], 'quesadilla con queso').items.map(i => i.rawText)).toEqual(['quesadilla', 'queso']);
  });

  it('the dish item is the same object, the drop is reported, and the input is never mutated', () => {
    const items = [it_('dos quesadillas de harina', 'quesadillas'), it_('queso', 'cheese')];
    const copy = JSON.parse(JSON.stringify(items));
    const out = splitSpanishCon(items, 'dos quesadillas de harina con queso');
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toBe(items[0]);
    expect(out.drops).toEqual(['queso']);
    expect(items).toEqual(copy);
  });

  it('without a line nothing is dropped (offline callers split exactly as before)', () => {
    const out = splitSpanishCon([it_('quesadilla con queso')]);
    expect(out.items.map(i => i.rawText)).toEqual(['quesadilla', 'queso']);
    expect(out.drops).toEqual([]);
  });
});
