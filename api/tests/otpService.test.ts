import { burnedOtp, checkOtp, failedAttempt, hashOtp, issueOtp, MAX_OTP_ATTEMPTS, OTP_TTL_MS, otpErrorMessage } from '../src/services/otpService';

const now = new Date('2026-10-20T10:00:00Z');

describe('otpService', () => {
  it('issues a 6-digit code that expires after the TTL', () => {
    const { code, columns } = issueOtp('reset_password', now);
    expect(code).toMatch(/^\d{6}$/);
    expect(columns.otpExpiresAt.getTime() - now.getTime()).toBe(OTP_TTL_MS);
    expect(columns.otpAttempts).toBe(0);
  });

  it('stores a keyed hash, never the code', () => {
    const { code, columns } = issueOtp('verify_email', now);
    expect(columns.otp).toMatch(/^[0-9a-f]{64}$/);
    expect(columns.otp).toBe(hashOtp(code, 'verify_email'));
    // The stored value itself is not a usable code, and another purpose hashes differently.
    expect(checkOtp(columns, columns.otp, 'verify_email', now)).toBe('invalid');
    expect(hashOtp(code, 'reset_password')).not.toBe(columns.otp);
  });

  it('accepts the right code for the right purpose only', () => {
    const { code, columns: user } = issueOtp('verify_email', now);
    expect(checkOtp(user, code, 'verify_email', now)).toBe('ok');
    // A verification code must not reset a password.
    expect(checkOtp(user, code, 'reset_password', now)).toBe('invalid');
    expect(checkOtp(user, '000000', 'verify_email', now)).toBe('invalid');
    expect(checkOtp(user, undefined, 'verify_email', now)).toBe('invalid');
  });

  it('rejects expired and legacy codes without an expiry', () => {
    const { code, columns: user } = issueOtp('reset_password', now);
    const later = new Date(now.getTime() + OTP_TTL_MS + 1);
    expect(checkOtp(user, code, 'reset_password', later)).toBe('expired');
    expect(checkOtp({ ...user, otpExpiresAt: null }, code, 'reset_password', now)).toBe('expired');
  });

  it('burns the code on the last wrong guess and then says to request a new one', () => {
    const issued = issueOtp('verify_email', now);
    let user: any = { ...issued.columns };
    for (let i = 0; i < MAX_OTP_ATTEMPTS; i++) {
      expect(checkOtp(user, '000000', 'verify_email', now)).toBe('invalid');
      user = { ...user, ...failedAttempt(user) };
    }
    expect(user).toMatchObject(burnedOtp);
    // Even the right code no longer works, and the reply says why.
    expect(checkOtp(user, issued.code, 'verify_email', now)).toBe('locked');
    expect(otpErrorMessage('locked')).toBe('Too many incorrect attempts. Please request a new code.');
    // A fresh code starts over.
    const reissued = issueOtp('verify_email', now);
    const fresh = { ...user, ...reissued.columns };
    expect(checkOtp(fresh, reissued.code, 'verify_email', now)).toBe('ok');
  });

  it('keeps a burned code for one purpose from locking the other', () => {
    const burned = { ...issueOtp('verify_email', now).columns, ...burnedOtp };
    expect(checkOtp(burned, '123456', 'reset_password', now)).toBe('invalid');
  });
});
