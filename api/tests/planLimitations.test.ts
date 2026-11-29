import { limitationNotes, limitationsOf, plansForLimitations } from '../src/utils/planLimitations';

const plan = (id: string, names: string[]) => ({
  id,
  exercisePlanWeeks: [{ exercisePlanSchedule: names.map((name) => ({ exercise: { name } })) }],
});
const jumpy = plan('jumpy', ['Burpees', 'High Knees', 'Box Jumps', 'Plank']);
const gentle = plan('gentle', ['Glute Bridges', 'Bird Dog', 'Dumbbell Rows', 'Walking Lunges', 'Squats']);
const ids = (list: { id: string }[]) => list.map((p) => p.id).join();

describe('physical limitations', () => {
  it('reads the stored answer', () => {
    expect(limitationsOf('Back Pain, Knee Pain')).toEqual(['Back Pain', 'Knee Pain']);
    expect(limitationsOf('None')).toEqual([]);
    expect(limitationsOf(null)).toEqual([]);
  });

  it('leaves out mostly unsuitable plans and names the exercises in the rest', () => {
    const shown = plansForLimitations([jumpy, gentle], ['Knee Pain']);
    expect(ids(shown)).toBe('gentle');
    expect(shown[0].limitationNotes).toEqual([{ limitation: 'Knee Pain', exercises: ['Walking Lunges'] }]);
  });

  it('keeps a started plan, after the suitable ones', () => {
    expect(ids(plansForLimitations([jumpy, gentle], ['Knee Pain'], ['jumpy']))).toBe('gentle,jumpy');
  });

  it('never empties the list', () => {
    expect(ids(plansForLimitations([jumpy], ['Knee Pain']))).toBe('jumpy');
  });

  it('changes nothing without limitations', () => {
    expect(plansForLimitations([jumpy, gentle], [])).toEqual([jumpy, gentle]);
  });

  it('uses the labels and intensity, and knows leg presses', () => {
    const facts = {
      exercisePlanWeeks: [{
        exercisePlanSchedule: [
          { exercise: { name: 'Mystery Move', tags: { impact: 'high' } } },
          { exercise: { name: 'Fast Rowing', met: '8.5' } },
          { exercise: { name: 'Leg Press' } },
          { exercise: { name: 'Overhead Press' } },
        ],
      }],
    };
    expect(limitationNotes(facts, ['Obesity'])[0].exercises).toEqual(['Mystery Move']);
    expect(limitationNotes(facts, ['Asthma'])[0].exercises).toEqual(['Fast Rowing']);
    expect(limitationNotes(facts, ['Shoulder Injury'])[0].exercises).toEqual(['Overhead Press']);
  });
});
