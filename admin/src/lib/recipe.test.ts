import { describe, expect, it } from 'vitest';
import { parseRecipe } from './recipe';

const plain = (recipe: string) => {
    const { ingredients, instructions } = parseRecipe(recipe);
    return { ingredients: ingredients.map(({ name, quantity, unit }) => ({ name, quantity, unit })), instructions };
};

describe('parseRecipe', () => {
    it('reads what the editor saves', () => {
        expect(plain('Ingredients:\n- Oats: 50 grams\n- Milk: 1 cup\n\nInstructions:\nMix and serve.')).toEqual({
            ingredients: [{ name: 'Oats', quantity: '50', unit: 'grams' }, { name: 'Milk', quantity: '1', unit: 'cup' }],
            instructions: 'Mix and serve.',
        });
    });

    it('reads AI recipes: "g" is grams, and the steps are kept with or without the heading', () => {
        const expected = {
            ingredients: [{ name: 'egg, whole, raw', quantity: '100', unit: 'grams' }, { name: 'roti', quantity: '120', unit: 'grams' }],
            instructions: '1. Cook the eggs.\n2. Warm the roti.',
        };
        expect(plain('Ingredients:\n- egg, whole, raw: 100 g\n- roti: 120 g\n\nInstructions:\n1. Cook the eggs.\n2. Warm the roti.')).toEqual(expected);
        expect(plain('Ingredients:\n- egg, whole, raw: 100 g\n- roti: 120 g\n\n1. Cook the eggs.\n2. Warm the roti.')).toEqual(expected);
    });

    it('keeps a recipe with no ingredient list as the instructions', () => {
        expect(plain('Instructions:\nHeat and eat.')).toEqual({ ingredients: [], instructions: 'Heat and eat.' });
        expect(plain('Just boil it.')).toEqual({ ingredients: [], instructions: 'Just boil it.' });
        expect(plain('Ingredients:\n- Dal: 1 cup')).toEqual({ ingredients: [{ name: 'Dal', quantity: '1', unit: 'cup' }], instructions: '' });
    });
});
