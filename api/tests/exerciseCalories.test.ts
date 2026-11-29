import { activeSeconds, durationSeconds, exerciseKcal, metForExercise, rowKcal } from '../src/utils/exerciseCalories';

describe('exercise calories', () => {
  it('rates exercises by name, specific names first', () => {
    expect(metForExercise('March in Place')).toBe(3.5);
    expect(metForExercise('Goblet Squats')).toBe(5);
    expect(metForExercise('Jump Squats')).toBe(8);
    expect(metForExercise('Burpees')).toBe(8);
    expect(metForExercise('Incline Push-Ups')).toBe(4);
    expect(metForExercise('Forearm Plank')).toBe(3.8);
    expect(metForExercise('Hamstring Stretch')).toBe(2.5);
    expect(metForExercise('Mystery Move', 'cardio')).toBe(7);
    expect(metForExercise('Mystery Move')).toBe(4);
  });

  it('counts only the time spent exercising: sets x time per set, no rest', () => {
    expect(activeSeconds({ sets: 3, duration: '45 sec' })).toBe(135);
    expect(activeSeconds({ sets: 3, duration: '28 min' })).toBe(1680);
    expect(activeSeconds({ sets: null, duration: null }, '30 sec')).toBe(30);
    expect(durationSeconds('2 min 30 sec')).toBe(150);
  });

  it('uses MET x 3.5 x kg / 200 per minute, with 70 kg when the weight is unknown', () => {
    expect(exerciseKcal(5, 600)).toBe(61); // 5 MET, 10 min, 70 kg
    expect(exerciseKcal(5, 600, 90)).toBe(79);
    expect(exerciseKcal(5, 600, 'nonsense')).toBe(61);
    expect(exerciseKcal(0, 600)).toBe(0);
  });

  it('gives a plan row a believable number (it was 148 kcal for 3 x 45 sec of goblet squats)', () => {
    expect(rowKcal({ sets: 3, duration: '45 sec', exercise: { met: 5, name: 'Goblet Squats' } })).toBe(14);
    // No MET stored yet: rated from the name.
    expect(rowKcal({ sets: 3, duration: '45 sec', exercise: { name: 'March in Place' } })).toBe(10);
  });

  it('matches whole words only: crunches are not running, a spinal twist is not a spin class', () => {
    expect(metForExercise('Bicycle Crunches', 'core')).toBe(3.8);
    expect(metForExercise('Trunk Rotation')).toBe(3.8);
    expect(metForExercise('Spinal Twist')).toBe(3.8);
    expect(metForExercise('Narrow Push-Up')).toBe(4);
    expect(metForExercise('Stability Ball Squat')).toBe(5);
    expect(metForExercise('Butterfly Stretch')).toBe(2.5);
    expect(metForExercise('Treadmill Run')).toBe(9);
    expect(metForExercise('Band Pull-Apart', 'core')).toBe(4);
  });
});
