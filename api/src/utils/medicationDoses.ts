/**
 * How many doses a day a medicine has, from the frequency picked in the app's Add Medicine
 * screen ("Daily", "Twice daily", "Three times daily", "Four times daily", "Weekly", "Every other
 * day", "As needed").
 * The app has the same rule in utils/medicationSchedule.ts.
 */
const normalise = (frequency: string | null | undefined) => (frequency ?? '').trim().toLowerCase();

export const isAsNeeded = (frequency: string | null | undefined) => normalise(frequency).includes('needed');

/** Doses due on a day the medicine is due. An as-needed medicine has none that can be missed. */
export const dosesPerDay = (frequency: string | null | undefined): number => {
  const kind = normalise(frequency);
  if (isAsNeeded(frequency)) return 0;
  if (kind === 'twice daily') return 2;
  if (kind === 'three times daily') return 3;
  if (kind === 'four times daily') return 4;
  return 1;
};

const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * The time of each dose ("HH:MM", the phone's wall clock, earliest first), as the app sends them:
 * an array, or a JSON array / comma-separated string from a multipart form. Undefined when none
 * were sent; an error when they don't match the frequency (one per dose, all different).
 */
export const parseDoseTimes = (
  input: unknown,
  frequency: string | null | undefined,
): { times?: string[]; error?: string } => {
  if (input === undefined || input === null || input === '') return {};
  let list: unknown = input;
  if (typeof input === 'string') {
    try {
      list = input.trim().startsWith('[') ? JSON.parse(input) : input.split(',');
    } catch {
      return { error: 'Dose times must be a list of HH:MM times' };
    }
  }
  if (!Array.isArray(list) || !list.every(item => typeof item === 'string' && HH_MM.test(item.trim()))) {
    return { error: 'Dose times must be a list of HH:MM times' };
  }
  const times = [...new Set(list.map(item => (item as string).trim()))].sort();
  if (isAsNeeded(frequency)) return { times: [] };
  const expected = dosesPerDay(frequency);
  if (times.length !== expected) {
    return { error: `${frequency ?? 'This frequency'} needs ${expected} different dose time${expected === 1 ? '' : 's'}` };
  }
  return { times };
};

/** The most records a day a medicine can hold: its doses, or a few takes of an as-needed one. */
export const MAX_AS_NEEDED_A_DAY = 6;
export const maxDosesADay = (frequency: string | null | undefined): number => (isAsNeeded(frequency) ? MAX_AS_NEEDED_A_DAY : dosesPerDay(frequency));
