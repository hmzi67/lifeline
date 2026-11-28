export {};

import { DIET_GOALS, goalText } from '../src/services/aiGenerator/constants';
import { macroTargets } from '../src/services/aiGenerator/macros';
import { defaultCalories } from '../src/services/aiGenerator/validate';
import { PLAN_GOALS } from '../src/utils/planGoals';

it('offers only goals a diet plan can be saved and listed with', () => {
  for (const goal of DIET_GOALS) expect(PLAN_GOALS[goal]).toBeDefined();
});

it('tells the model what the goals without a calorie direction ask for', () => {
  expect(goalText('weight_loss')).toBe('weight_loss');
  expect(goalText('modify_diet')).toMatch(/^modify_diet \(healthier everyday eating at maintenance calories/);
  expect(goalText('manage_stress')).toMatch(/^manage_stress \(regular, steady meals .*make no medical claims\)$/);
});

it('gives them maintenance calories and the default macros', () => {
  for (const goal of ['modify_diet', 'manage_stress']) {
    expect(defaultCalories(goal)).toBe(2200);
    expect(macroTargets(goal, 'Traditional')).toEqual(macroTargets('unknown', 'Traditional'));
  }
});
