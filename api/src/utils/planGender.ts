/**
 * Who a diet or exercise plan is for (its Target Gender in the admin): male, female, other or all.
 * A plan without one is for everyone.
 */
export const PLAN_GENDER_VALUES = ['male', 'female', 'other', 'all'] as const;

type UserGender = 'male' | 'female';

/**
 * The gender a user's plan lists are filtered by: male or female from onboarding (any case).
 * Anyone else (non-binary, or not given) sees every plan rather than an empty list.
 */
export const userGenderKey = (gender: string | null | undefined): UserGender | null => {
  const value = String(gender ?? '').trim().toLowerCase();
  return value === 'male' || value === 'female' ? value : null;
};

/** Whether a plan for `planGender` suits the user: plans for everyone, and plans for their gender. */
export const planSuitsGender = (planGender: string | null | undefined, userGender: UserGender | null) => {
  if (!userGender) return true;
  const value = String(planGender ?? '').trim().toLowerCase();
  return value === '' || value === 'all' || value === userGender;
};

/** planSuitsGender as a database filter on a plan's `gender`. */
export const planGenderWhere = (userGender: UserGender) => ({
  OR: [
    { gender: null },
    { gender: '' },
    { gender: { equals: 'all', mode: 'insensitive' as const } },
    { gender: { equals: userGender, mode: 'insensitive' as const } },
  ],
});

/** A Target Gender sent by the admin: stored lowercase, cleared by '' or null; anything else is refused. */
export const parsePlanGender = (value: unknown): string | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null || String(value).trim() === '') return null;
  const gender = String(value).trim().toLowerCase();
  if (!(PLAN_GENDER_VALUES as readonly string[]).includes(gender)) {
    throw new Error('Target gender must be Male, Female, Other or All.');
  }
  return gender;
};
