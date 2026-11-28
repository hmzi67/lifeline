/**
 * Length rules for a password set for a user. Must match the API's
 * (api/src/utils/passwordPolicy.ts), which refuses anything else.
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 16;

/** True when a new password's length is within the rules. */
export const isPasswordLengthValid = (password: string): boolean =>
    password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH;
