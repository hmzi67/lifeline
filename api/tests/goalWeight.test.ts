import { goalWeightProblem } from '../src/controllers/questionnaireController';

describe('goalWeightProblem', () => {
  it('refuses losing weight into or while underweight', () => {
    expect(goalWeightProblem(36, 189, 42)).toContain('at least 67 kg'); // the reported case
    expect(goalWeightProblem(45, 170, 60)).toContain('at least 54 kg');
  });
  it('allows healthy goals, and steps up for someone underweight', () => {
    expect(goalWeightProblem(60, 170, 80)).toBeNull();
    expect(goalWeightProblem(50, 189, 42)).toBeNull();
    expect(goalWeightProblem(42, 189, 42)).toBeNull();
  });
  it('does not guess without a usable height', () => {
    expect(goalWeightProblem(36, null, 42)).toBeNull();
    expect(goalWeightProblem(36, 1.7, 42)).toBeNull();
  });
});
