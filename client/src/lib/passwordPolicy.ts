/**
 * Length rules for a password the user sets (sign-up, reset). Must match the API's
 * (api/src/utils/passwordPolicy.ts) and the mobile app's. Signing in checks no length, so
 * passwords set under an older rule keep working.
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 16;

export const PASSWORD_TOO_SHORT = `Password must be at least ${PASSWORD_MIN_LENGTH} characters long`;
export const PASSWORD_TOO_LONG = `Password must be at most ${PASSWORD_MAX_LENGTH} characters long`;

/** What is wrong with a new password's length, or null when it is fine. */
export const passwordLengthProblem = (password: string): string | null => {
  if (password.length < PASSWORD_MIN_LENGTH) return PASSWORD_TOO_SHORT;
  if (password.length > PASSWORD_MAX_LENGTH) return PASSWORD_TOO_LONG;
  return null;
};
