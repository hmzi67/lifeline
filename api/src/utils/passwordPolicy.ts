/**
 * Length rules for any password a user or admin sets. Signing in checks no length, so a
 * password set under an older rule (it used to be at least 12, with no maximum) keeps working.
 * The apps (mobile, web, admin) use the same numbers.
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 16;
export const PASSWORD_TOO_SHORT = `Password must be at least ${PASSWORD_MIN_LENGTH} characters long`;
export const PASSWORD_TOO_LONG = `Password must be at most ${PASSWORD_MAX_LENGTH} characters long`;

/** The rule a new password breaks, or null when its length is fine. */
export const passwordLengthProblem = (password: unknown): string | null => {
  const length = String(password ?? '').length;
  if (length < PASSWORD_MIN_LENGTH) return PASSWORD_TOO_SHORT;
  if (length > PASSWORD_MAX_LENGTH) return PASSWORD_TOO_LONG;
  return null;
};
