export {};

import { recipeText } from '../src/services/aiGenerator/dietTools';
import { splitRecipe } from '../src/services/aiGenerator/revise';

const meal = {
  ingredientList: [{ name: 'egg, whole, cooked', grams: 100 }, { name: 'roti', grams: 120.4 }],
  recipe: '1. Cook the eggs.\n2. Warm the roti.',
} as Parameters<typeof recipeText>[0];

it('writes the steps under "Instructions:", the format the app and the Diet editor read', () => {
  expect(recipeText(meal)).toBe('Ingredients:\n- egg, whole, cooked: 100 g\n- roti: 120 g\n\nInstructions:\n1. Cook the eggs.\n2. Warm the roti.');
});

it('reads that format back without the heading', () => {
  expect(splitRecipe(recipeText(meal))).toEqual({
    ingredients: [{ name: 'egg, whole, cooked', grams: 100 }, { name: 'roti', grams: 120 }],
    recipe: '1. Cook the eggs.\n2. Warm the roti.',
  });
});

it('still reads recipes saved before the heading, and ones the Diet editor saved in grams', () => {
  expect(splitRecipe('Ingredients:\n- dal: 150 g\n\n1. Boil the dal.').recipe).toBe('1. Boil the dal.');
  expect(splitRecipe('Ingredients:\n- dal: 150 grams\n- rice: 90 grams\n\nInstructions:\n1. Boil.\r\n2. Serve.')).toEqual({
    ingredients: [{ name: 'dal', grams: 150 }, { name: 'rice', grams: 90 }],
    recipe: '1. Boil.\n2. Serve.',
  });
  expect(splitRecipe('Instructions:\nJust heat it.')).toEqual({ ingredients: [], recipe: 'Just heat it.' });
});
