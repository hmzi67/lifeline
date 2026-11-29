import { describe, expect, it } from 'vitest';
import { calorieWarnings, usualCaloriesHint } from './planCalories';

const usual = { weight_loss: { min: 1400, max: 2000 }, weight_gain: { min: 2400, max: 3200 } };
const label = (goal: string) => ({ weight_loss: 'Lose weight', weight_gain: 'Gain weight' })[goal] ?? goal;

describe('calorieWarnings', () => {
    it('warns for each picked goal the calories do not suit', () => {
        expect(calorieWarnings(['weight_loss'], '2700', '2900', usual, label)).toEqual(['About 2800 kcal a day is high for a “Lose weight” plan (usually 1400-2000).']);
        expect(calorieWarnings(['weight_loss', 'weight_gain'], '1600', '1800', usual, label)).toEqual(['About 1700 kcal a day is low for a “Gain weight” plan (usually 2400-3200).']);
    });

    it('says nothing when they suit, when a box is empty, or before the ranges load', () => {
        expect(calorieWarnings(['weight_loss'], '1600', '1900', usual, label)).toEqual([]);
        expect(calorieWarnings(['weight_loss'], '', '2900', usual, label)).toEqual([]);
        expect(calorieWarnings(['weight_loss'], '2700', '2900', undefined, label)).toEqual([]);
    });
});

describe('usualCaloriesHint', () => {
    it('lists the usual range of each picked goal', () => {
        expect(usualCaloriesHint(['weight_loss', 'weight_gain'], usual, label)).toBe('Usual: 1400-2000 for Lose weight; 2400-3200 for Gain weight.');
        expect(usualCaloriesHint(['weight_loss'], undefined, label)).toBeNull();
    });
});
