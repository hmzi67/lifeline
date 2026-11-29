import { byFitnessLevel, userLevelKey } from '../src/utils/planLevel';

it("reads the app's fitness answers", () => {
  expect(userLevelKey('Beginner')).toBe('beginner');
  expect(userLevelKey('Novice')).toBe('beginner');
  expect(userLevelKey('Somewhat Athletic')).toBe('intermediate');
  expect(userLevelKey('Athletic')).toBe('advanced');
  expect(userLevelKey('Very Athletic')).toBe('advanced');
  expect(userLevelKey('3')).toBeNull();
  expect(userLevelKey(null)).toBeNull();
});

it('puts plans at the user\'s level first and the furthest last', () => {
  const plans = [{ id: 'a', level: 'advanced' }, { id: 'b', level: 'beginner' }, { id: 'n', level: null }, { id: 'i', level: 'intermediate' }, { id: 'b2', level: 'Beginner' }];
  expect(byFitnessLevel(plans, 'Beginner').map((p) => p.id)).toEqual(['b', 'b2', 'n', 'i', 'a']);
  expect(byFitnessLevel(plans, 'Very Athletic').map((p) => p.id)).toEqual(['a', 'n', 'i', 'b', 'b2']);
  expect(byFitnessLevel(plans, 'Somewhat Athletic').map((p) => p.id)).toEqual(['i', 'a', 'b', 'n', 'b2']);
});

it('keeps the order when the level is unknown', () => {
  const plans = [{ id: 'a', level: 'advanced' }, { id: 'b', level: 'beginner' }];
  expect(byFitnessLevel(plans, undefined)).toBe(plans);
});
