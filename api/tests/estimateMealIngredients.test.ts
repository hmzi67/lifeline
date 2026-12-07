import { checkCard, cleanIngredients, cleanSteps, fitToCalories, recipeWithIngredients, scaleIngredients } from '../src/database/estimateMealIngredients';
import { nutritionFor } from '../src/services/aiGenerator/usda';

jest.mock('../src/services/aiGenerator/usda', () => ({ ...jest.requireActual('../src/services/aiGenerator/usda'), nutritionFor: jest.fn() }));
const nutritionForMock = nutritionFor as jest.MockedFunction<typeof nutritionFor>;
const totals = (kcal: number) => ({ found: [], missing: [], totals: { kcal, protein: 0, carbs: 0, fat: 0 } });

describe('meal ingredient backfill helpers', () => {
  it('keeps usable items, lower-cases names and rounds grams like portion scaling', () => {
    expect(
      cleanIngredients([
        { name: 'Greek Yogurt, Plain', grams: 168.4 },
        { name: 'almonds', grams: 14.6 },
        { name: '', grams: 10 },
        { name: 'honey', grams: 0 },
        { name: 'water: lots', grams: 5000 },
        'oats',
      ]),
    ).toEqual([
      { name: 'greek yogurt, plain', grams: 170 },
      { name: 'almonds', grams: 15 },
    ]);
  });

  it('gives up on a reply with no usable items', () => {
    expect(cleanIngredients([])).toBeNull();
    expect(cleanIngredients('greek yogurt')).toBeNull();
    expect(cleanIngredients([{ name: 'x', grams: 'lots' }])).toBeNull();
  });

  it('removes colons from names, so the recipe lines stay readable', () => {
    expect(cleanIngredients([{ name: 'dressing: lemon', grams: 10 }])).toEqual([{ name: 'dressing lemon', grams: 10 }]);
  });

  it('caps a list at 10 items', () => {
    expect(cleanIngredients(Array.from({ length: 14 }, (_, i) => ({ name: `item ${i}`, grams: 10 })))).toHaveLength(10);
  });

  it('cleans the steps: takes out numbering and line breaks, ends each with a full stop', () => {
    expect(
      cleanSteps([
        '1. Preheat the oven to 200°C',
        'Step 2: Toss the vegetables\nwith the oil.',
        '3) Bake for 20 minutes, until golden.',
        '10 minutes before serving, slice the salmon.',
        '',
        42,
      ]),
    ).toEqual([
      'Preheat the oven to 200°C.',
      'Toss the vegetables with the oil.',
      'Bake for 20 minutes, until golden.',
      '10 minutes before serving, slice the salmon.',
    ]);
  });

  it('gives up on steps it cannot use, so the old sentence stays', () => {
    expect(cleanSteps(undefined)).toBeNull();
    expect(cleanSteps('Blend everything.')).toBeNull();
    expect(cleanSteps(['Blend everything.'])).toBeNull();
    expect(cleanSteps(Array.from({ length: 12 }, (_, i) => `Step number ${i} here.`))).toHaveLength(8);
  });

  it('fits the grams to the meal calories with the USDA total', () => {
    // A 415 kcal pita list for a 190 kcal snack: every amount comes down by the same factor.
    const fitted = fitToCalories(
      [{ name: 'whole grain pita', grams: 120 }, { name: 'hummus', grams: 25 }, { name: 'banana', grams: 70 }],
      415,
      190,
    );
    expect(fitted?.factor).toBeCloseTo(0.458, 3);
    expect(fitted?.items).toEqual([
      { name: 'whole grain pita', grams: 55 },
      { name: 'hummus', grams: 11 },
      { name: 'banana', grams: 30 },
    ]);
  });

  it('leaves a list it cannot trust: no calories, or more than 3x off', () => {
    expect(fitToCalories([{ name: 'water', grams: 250 }], 0, 100)).toBeNull();
    expect(fitToCalories([{ name: 'olive oil', grams: 50 }], 440, 100)).toBeNull();
    expect(fitToCalories([{ name: 'lettuce', grams: 50 }], 8, 100)).toBeNull();
  });

  it('scales each amount to another meal of the same dish', () => {
    expect(scaleIngredients([{ name: 'salmon', grams: 150 }, { name: 'olive oil', grams: 8 }], 1.2)).toEqual([
      { name: 'salmon', grams: 180 },
      { name: 'olive oil', grams: 10 },
    ]);
  });

  it('puts the ingredients in front of the old instructions, in the format the app reads', () => {
    const recipe = recipeWithIngredients(
      [{ name: 'greek yogurt, plain', grams: 170 }, { name: 'mixed nuts', grams: 15 }],
      'Combine Greek yogurt with mixed nuts.',
    );
    expect(recipe).toBe('Ingredients:\n- greek yogurt, plain: 170 g\n- mixed nuts: 15 g\n\nInstructions:\nCombine Greek yogurt with mixed nuts.');
  });

  it('numbers the new steps in place of the old one-line instructions', () => {
    const recipe = recipeWithIngredients(
      [{ name: 'greek yogurt, plain', grams: 170 }, { name: 'mixed nuts', grams: 15 }],
      'Combine Greek yogurt with mixed nuts.',
      ['Spoon the yogurt into a bowl.', 'Chop the nuts and scatter them on top.'],
    );
    expect(recipe).toBe(
      'Ingredients:\n- greek yogurt, plain: 170 g\n- mixed nuts: 15 g\n\nInstructions:\n' +
        '1. Spoon the yogurt into a bowl.\n2. Chop the nuts and scatter them on top.',
    );
  });

  it('keeps an empty recipe to just the ingredients', () => {
    expect(recipeWithIngredients([{ name: 'banana', grams: 120 }], null)).toBe('Ingredients:\n- banana: 120 g');
  });
});

describe('checking a dish card with USDA values', () => {
  const card = { ingredients: [{ name: 'farro, cooked', grams: 200 }, { name: 'olive oil', grams: 10 }], steps: ['Cook.', 'Serve.'] };

  it('scales the grams to the meal when the list is close enough', async () => {
    nutritionForMock.mockResolvedValueOnce(totals(400));
    const checked = await checkCard(card, 320);
    expect(checked.skip).toBeUndefined();
    expect(checked.ingredients).toEqual([{ name: 'farro, cooked', grams: 160 }, { name: 'olive oil', grams: 8 }]);
  });

  it('skips a list more than 3x off the meal, so nothing is saved for it', async () => {
    nutritionForMock.mockResolvedValueOnce(totals(1081));
    const checked = await checkCard(card, 320);
    expect(checked.skip).toBe(true);
    expect(checked.check).toBe('skipped: list has 1081 kcal, too far from 320');
  });

  it('keeps the model grams when USDA does not know an ingredient', async () => {
    nutritionForMock.mockResolvedValueOnce({ ...totals(0), missing: ['polenta, cooked'] });
    const checked = await checkCard(card, 320);
    expect(checked.skip).toBeUndefined();
    expect(checked.ingredients).toBe(card.ingredients);
    expect(checked.check).toMatch(/^not checked/);
  });
});
