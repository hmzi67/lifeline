import { toKg, toMeters } from './bodyUnits.js';

/** The WHO adult BMI bands, as the app's utils/bmi.ts uses them. */
export type BmiBand = 'underweight' | 'normal' | 'overweight' | 'obese';

export const bmiBandOf = (bmi: number | null | undefined): BmiBand | null => {
  if (bmi == null || !Number.isFinite(bmi) || bmi <= 0) return null;
  if (bmi < 18.5) return 'underweight';
  if (bmi < 25) return 'normal';
  if (bmi < 30) return 'overweight';
  return 'obese';
};

type Body = {
  weight?: number | null;
  weightUnit?: string | null;
  height?: number | null;
  heightUnit?: string | null;
};

/** BMI from the onboarding answers (any stored unit); null when weight or height is missing. */
export const bmiOf = (body: Body | null | undefined): number | null => {
  const kg = toKg(body?.weight, body?.weightUnit);
  const meters = toMeters(body?.height, body?.heightUnit);
  if (!kg || !meters) return null;
  const bmi = kg / (meters * meters);
  return Number.isFinite(bmi) && bmi > 0 ? bmi : null;
};

/** The user's BMI band from their onboarding answers, or null when it can't be worked out. */
export const userBmiBand = (body: Body | null | undefined): BmiBand | null => bmiBandOf(bmiOf(body));
