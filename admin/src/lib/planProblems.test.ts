import { describe, expect, it } from 'vitest';
import { planProblems } from './planProblems';

const plan = { caloriesPerDay: '1500', caloriesMin: '', caloriesMax: '' };
const meal = (calories: string, macros = '10') => ({ calories, protein: macros, carbs: macros, fats: macros });

describe('planProblems', () => {
    it('finds days that do not add up and meals without macros', () => {
        expect(planProblems(plan, [{ day: 1, meals: [meal('2000', '')] }, { day: 2, meals: [meal('1500')] }])).toEqual([
            "The meals don't add up to 1500 kcal (day 1: 2000).",
            '1 of 2 meals have no protein, carbs or fat.',
        ]);
    });
    it('allows rounding and uses the range', () => {
        expect(planProblems(plan, [{ day: 1, meals: [meal('1570')] }])).toEqual([]);
        expect(planProblems({ ...plan, caloriesMin: '1490', caloriesMax: '1510' }, [{ day: 1, meals: [meal('1570')] }])).toHaveLength(1);
    });
    it('needs daily calories, counts zero macros, and leaves an empty plan alone', () => {
        expect(planProblems({ caloriesPerDay: '', caloriesMin: '', caloriesMax: '' }, [{ day: 1, meals: [meal('100', '0')] }])).toEqual(["Enter the plan's daily calories."]);
        expect(planProblems(plan, [{ day: 1, meals: [] }])).toEqual([]);
    });
});
