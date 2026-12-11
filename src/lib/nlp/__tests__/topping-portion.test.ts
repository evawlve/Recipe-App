/**
 * toppingPortion() - a bare topping named after `con` / `with` maps as `<grams> g <words>` (s490 TOPPING-PORTION).
 * Splits are the live segmenter's (deploy 83, warm nosave, MappingEventLog rawLine order); controls never fire.
 */
import { toppingPortion, TOPPING_PORTIONS } from '../topping-portion';

const it_ = (texts: string[]) => texts.map(rawText => ({ rawText }));

describe('toppingPortion fires on a bare topping after con / with', () => {
  test.each([
    ['un cuernito con jamon y queso', ['un cuernito', 'jamon', 'queso'], 1, '30 g jamon'],
    ['dos huevos revueltos con jamón', ['dos huevos revueltos', 'jamón'], 1, '30 g jamón'],
    ['desayune dos huevos con jamon frijoles y una tortilla', ['dos huevos', 'jamon', 'frijoles', 'una tortilla'], 1, '30 g jamon'],
    ['huevos revueltos con chorizo frijoles y cafe', ['huevos revueltos', 'chorizo', 'frijoles', 'cafe'], 1, '40 g chorizo'],
    ['sopa de tortilla con aguacate', ['sopa de tortilla', 'aguacate'], 1, '35 g aguacate'],
    ['un plato de pozole con tostadas y aguacate', ['un plato de pozole', 'tostadas', 'aguacate'], 2, '35 g aguacate'],
    ['tres tacos de pastor con piña y una horchata', ['tacos de pastor', 'piña', 'horchata'], 1, '20 g piña'],
    ['tostadas de tinga con crema y lechuga', ['tostadas de tinga', 'crema', 'lechuga'], 2, '15 g lechuga'],
    ['licuado de platano con avena y miel', ['licuado de platano', 'avena', 'miel'], 1, '30 g avena'],
    ['toast with avocado', ['toast', 'avocado'], 1, '35 g avocado'],
    ['a burger with tomato, lettuce', ['a burger', 'tomato', 'lettuce'], 2, '15 g lettuce'],
    // s490 SIDE-SALAD: the side salad of a plate (live splits, deploy 83).
    ['milanesa de pollo con ensalada', ['milanesa de pollo', 'ensalada'], 1, '120 g ensalada'],
    ['pechuga asada con ensalada y arroz', ['pechuga asada', 'ensalada', 'arroz'], 1, '120 g ensalada'],
    ['pollo asado con papas y ensalada', ['pollo asado', 'papas', 'ensalada'], 2, '120 g ensalada'],
    ['en la comida sopa de fideo arroz y un bistec con ensalada', ['sopa de fideo', 'arroz', 'bistec', 'ensalada'], 3, '120 g ensalada'],
    ['steak with fries and salad', ['steak', 'fries', 'salad'], 2, '120 g salad'],
    // s490 TOPPING-CON-ITEM: the segmenter kept the connector on the part (live splits, deploy 86, MappingEventLog rawLine).
    ['un cuernito con jamon y queso', ['un cuernito', 'con jamon', 'y queso'], 1, '30 g jamon'],
    ['un cuernito con jamón', ['un cuernito', 'con jamón'], 1, '30 g jamón'],
    ['huevos con frijoles y chorizo', ['huevos', 'frijoles', 'y chorizo'], 2, '40 g chorizo'],
    ['toast w/ avocado', ['toast', 'w/ avocado'], 1, '35 g avocado'],
  ])('%s -> item %#', (line, texts, index, mapLine) => {
    expect(toppingPortion(line, it_(texts as string[]), index as number)?.mapLine).toBe(mapLine);
  });
});

describe('toppingPortion leaves every other item alone', () => {
  test.each([
    ['the first item', 'jamon con huevos', ['jamon', 'huevos'], 0],
    ['the first item of a line that opens with con (no host)', 'con jamon y huevos', ['jamon', 'huevos'], 0],
    ['an amount on the item', 'huevos con 2 rebanadas de jamon', ['huevos', '2 rebanadas de jamon'], 1],
    ['an amount in the line the segmenter dropped', 'pan con un aguacate', ['pan', 'aguacate'], 1],
    ['a size word in the line', 'huevos con mucho jamon', ['huevos', 'jamon'], 1],
    ['an amount right after the word (the split orphans it)', 'huevos con jamon, 100 g', ['huevos', 'jamon', '100 g'], 1],
    ['a side of', 'eggs with a side of avocado', ['eggs', 'avocado'], 1],
    ['no con / with in the line', 'huevos y jamon', ['huevos', 'jamon'], 1],
    ['the word also before the con', 'chorizo y huevos con chorizo', ['chorizo', 'huevos', 'chorizo'], 2],
    ['beans are a side, not in the table', 'huevos con frijoles', ['huevos', 'frijoles'], 1],
    ['yogurt is not in the table', 'fruta picada con yogur y granola', ['fruta picada', 'yogur', 'granola'], 1],
    ['a two-word topping', 'pan con jamon de pavo', ['pan', 'jamon de pavo'], 1],
    // s490 SIDE-SALAD: a salad the line opens with, an amount, a named salad or no con / with keeps today's answer.
    ['a salad the line opens with', 'ensalada con pollo', ['ensalada', 'pollo'], 0],
    ['a main salad with a con after it', 'una ensalada de pollo con aderezo', ['una ensalada de pollo', 'aderezo'], 0],
    ['an amount on the salad', 'pollo con una ensalada', ['pollo', 'ensalada'], 1],
    ['a named salad', 'pollo con ensalada verde', ['pollo', 'ensalada verde'], 1],
    ['no con / with in the line', 'arroz y ensalada', ['arroz', 'ensalada'], 1],
    // s490 TOPPING-CON-ITEM: a kept connector is read past once; every other rule still holds.
    ['a kept connector before a non-table word', 'un cuernito con jamon y queso', ['un cuernito', 'con jamon', 'y queso'], 2],
    ['a kept connector before an amount', 'pan con un aguacate', ['pan', 'con un aguacate'], 1],
    ['a kept connector, no con / with in the line', 'huevos y jamon', ['huevos', 'y jamon'], 1],
    ['a kept connector on the first item', 'con jamon y huevos', ['con jamon', 'huevos'], 0],
    ['a word that is not a connector', 'pan dulce con jamon', ['pan dulce', 'serrano jamon'], 1],
    ['two kept connectors', 'huevos con y jamon', ['huevos', 'con y jamon'], 1],
  ])('%s: %s', (_label, line, texts, index) => {
    expect(toppingPortion(line as string, it_(texts as string[]), index as number)).toBeNull();
  });

  test('a branded item never fires', () => {
    expect(toppingPortion('huevos con jamon', [{ rawText: 'huevos' }, { rawText: 'jamon', brand: 'fud' }], 1)).toBeNull();
  });

  test('the table is the measured topping grams', () => {
    expect(TOPPING_PORTIONS).toEqual({
      jamon: 30, ham: 30, chorizo: 40, aguacate: 35, avocado: 35, pina: 20, pineapple: 20, lechuga: 15, lettuce: 15, avena: 30, oats: 30,
      ensalada: 120, salad: 120,
    });
  });
});
