/**
 * How many doses a day a medicine has, from the frequency picked in the app's Add Medicine
 * screen ("Daily", "Twice daily", "Three times daily", "Weekly", "Every other day", "As needed").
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
  return 1;
};

/** The most records a day a medicine can hold: its doses, or a few takes of an as-needed one. */
export const MAX_AS_NEEDED_A_DAY = 6;
export const maxDosesADay = (frequency: string | null | undefined): number => (isAsNeeded(frequency) ? MAX_AS_NEEDED_A_DAY : dosesPerDay(frequency));
