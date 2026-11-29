export {};

jest.mock('../src/config/database.js', () => ({ prisma: {} }));

const { fastTargetProblem } = require('../src/controllers/fastingLogController') as typeof import('../src/controllers/fastingLogController');
const { goalWeightNeedsReview } = require('../src/controllers/questionnaireController') as typeof import('../src/controllers/questionnaireController');

describe('how long a fast may be', () => {
  it('lets anyone fast up to 24 hours, and no longer', () => {
    expect(fastTargetProblem(16 * 60, false)).toBeNull();
    expect(fastTargetProblem(24 * 60, false)).toBeNull();
    expect(fastTargetProblem(24 * 60 + 1, false)).toMatch(/24 hours/);
  });

  it('stops at 16 hours for someone with diabetes', () => {
    expect(fastTargetProblem(16 * 60, true)).toBeNull();
    expect(fastTargetProblem(18 * 60, true)).toMatch(/16 hours/);
    expect(fastTargetProblem(30 * 60, true)).toMatch(/24 hours/);
  });
});

describe('a goal weight after the body changes', () => {
  // 165 cm: a healthy weight starts at 51 kg.
  const saved = { goalWeight: 48, height: 165, weight: 47 };

  it('asks for a new goal weight when a new weight or height makes the old one unsafe', () => {
    // Was 47 kg (allowed to aim for 48); now 60 kg, so 48 would mean losing into underweight.
    expect(goalWeightNeedsReview({ weight: 60 }, { ...saved, weight: 60 })).toBe(true);
    expect(goalWeightNeedsReview({ height: 175 }, { goalWeight: 55, height: 175, weight: 70 })).toBe(true);
  });

  it('says nothing when the goal is still fine, was just set, or nothing about the body changed', () => {
    expect(goalWeightNeedsReview({ weight: 70 }, { goalWeight: 60, height: 165, weight: 70 })).toBe(false);
    expect(goalWeightNeedsReview({ goalWeight: 48, weight: 60 }, { ...saved, weight: 60 })).toBe(false);
    expect(goalWeightNeedsReview({ goal: 'Lose weight' }, { ...saved, weight: 60 })).toBe(false);
  });
});
