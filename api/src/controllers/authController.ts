import { prisma } from '../config/database.js';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { verifyAccessToken, verifyRefreshToken } from '../utils/accessToken.js';
import passport from 'passport';
import { z } from 'zod';
import { config } from '../config/index.js';
import { sendEmailVerificationEmail, sendPasswordResetEmail } from '../services/emailService.js';
import { isSuspended } from '../utils/accountAccess.js';
import { burnedOtp, checkOtp, clearedOtp, failedAttempt, isLastAttempt, issueOtp, MAX_OTP_ATTEMPTS, otpErrorMessage } from '../services/otpService.js';
import { claimResetSend, RESET_DAILY_FAILURES, resetBudgetCleared, resetWindowOpen } from '../services/passwordResetBudget.js';
import {
  AppleIdentityConfigurationError,
  AppleIdentityProviderError,
  verifyAppleIdentityToken,
} from '../services/appleIdentityService.js';
import { encryptAppleToken, exchangeAppleAuthorizationCode } from '../services/appleTokenService.js';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, PASSWORD_TOO_LONG, PASSWORD_TOO_SHORT, passwordLengthProblem } from '../utils/passwordPolicy.js';
import { isAdminOnMobile, MOBILE_ADMIN_DENIAL } from '../utils/adminRole.js';
import { findSignupReferral, normalizeReferralCode, recordSignupReferral, ReferralError } from '../services/referralService.js';


// JWT Payload interfaces
interface JWTPayload {
  userId: string;
  email: string;
  roleId?: string;
}

interface RefreshTokenPayload {
  userId: string;
}

const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Validation schemas
const signupSchema = z.object({
  email: z.string().email('Please provide a valid email address'),
  username: z.string().min(1, 'Username is required').optional(),
  name: z.string().min(1, 'Name is required').optional(),
  password: z.string().min(PASSWORD_MIN_LENGTH, PASSWORD_TOO_SHORT).max(PASSWORD_MAX_LENGTH, PASSWORD_TOO_LONG),
  // Optional; an empty field means none. Checked against the admin's referral codes below.
  referralCode: z.string().max(100).nullish(),
});

const loginSchema = z.object({
  email: z.string().email('Please provide a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

// Helper function to generate JWT tokens
export const generateTokens = (userId: string, email: string, roleId?: string) => {
  const accessToken = jwt.sign(
    { userId, email, roleId },
    config.jwt.secret,
    // Short-lived (JWT_EXPIRES_IN, 15m by default): a leaked access token is soon useless,
    // and refresh resends a lost replacement, so frequent refreshes cannot strand a client.
    { expiresIn: config.jwt.expiresIn as jwt.SignOptions['expiresIn'], algorithm: 'HS256' }
  );

  // jwtid keeps two refresh tokens issued in the same second distinct (token is @unique)
  const refreshToken = jwt.sign(
    { userId },
    config.jwt.refreshSecret,
    { expiresIn: '7d', jwtid: randomBytes(16).toString('hex'), algorithm: 'HS256' }
  );

  return { accessToken, refreshToken };
};

// Helper function to generate unique username
const generateUniqueUsername = async (baseUsername: string): Promise<string> => {
  let finalUsername = baseUsername.toLowerCase().replace(/[^a-zA-Z0-9]/g, '');
  let counter = 1;

  while (await prisma.user.findUnique({ where: { username: finalUsername } })) {
    finalUsername = `${baseUsername.toLowerCase().replace(/[^a-zA-Z0-9]/g, '')}${counter}`;
    counter++;
  }

  return finalUsername;
};

// Signup function
export const signup = async (req: Request, res: Response) => {
  try {
    // Validate request body
    const validatedData = signupSchema.parse(req.body);
    const { email, username, name, password } = validatedData;
    const referralCode = normalizeReferralCode(validatedData.referralCode);

    const orConditions: any[] = [{ email }];
    if (username) {
      orConditions.push({ username });
    }

    // Check if a user already exists
    const existingUser = await prisma.user.findFirst({
      where: {
        OR: orConditions
      },
    });

    // A sign-up that was never verified (a mistyped address, an abandoned attempt) does not
    // hold the email: signing up again replaces its password and sends a fresh code. Only
    // whoever can read the inbox can finish it, as with a first sign-up.
    const unverifiedSignup = existingUser
      && existingUser.email === email
      && existingUser.status === 'pending'
      && !existingUser.isEmailVerified
      && !existingUser.googleId
      && !existingUser.subject
      ? existingUser
      : null;
    if (unverifiedSignup && username && username !== unverifiedSignup.username
      && await prisma.user.findUnique({ where: { username } })) {
      return res.status(400).json({
        success: false,
        message: 'User with this username already exists',
      });
    }

    if (existingUser && !unverifiedSignup) {
      const field = existingUser.email === email ? 'email' : 'username';
      return res.status(400).json({
        success: false,
        message: `User with this ${field} already exists`,
      });
    }

    // An unknown or used-up referral code is refused before anything is saved.
    const referral = referralCode ? await findSignupReferral(prisma, referralCode) : null;

    // Hash password
    const saltRounds = 12;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // The typed name is a display name and need not be unique; the username is
    // generated from the email unless the client chose one.
    const finalUsername = unverifiedSignup
      ? username || unverifiedSignup.username
      : username || (await generateUniqueUsername(email.split('@')[0]));
    const displayName = name?.trim() || null;

    // Generate OTP for email verification
    const verification = issueOtp('verify_email');
    const otp = verification.code;

    const signupSelect = {
      id: true,
      email: true,
      username: true,
      displayName: true,
      roleId: true,
      isEmailVerified: true,
      status: true,
      createdAt: true,
    } as const;

    // Create the user, or restart an unverified sign-up (its old sessions end).
    const user = unverifiedSignup
      ? (await prisma.$transaction([
        prisma.refreshToken.deleteMany({ where: { userId: unverifiedSignup.id } }),
        prisma.user.update({
          where: { id: unverifiedSignup.id },
          data: {
            username: finalUsername,
            displayName,
            password: hashedPassword,
            ...verification.columns,
          },
          select: signupSelect,
        }),
      ]))[1]
      : await prisma.user.create({
        data: {
          username: finalUsername,
          displayName,
          email,
          password: hashedPassword,
          ...verification.columns,
          status: 'pending', // Set status as pending until email verification
          isEmailVerified: false,
        },
        select: signupSelect,
      });

    if (referral) {
      // The account exists either way; a code that filled up a moment ago is just not recorded.
      try {
        await recordSignupReferral(prisma, user.id, referral.id);
      } catch (referralError) {
        console.error('Failed to record signup referral:', referralError);
      }
    }

    // Generate tokens - user.id is already a string (CUID)
    const { accessToken, refreshToken } = generateTokens(
      user.id,
      user.email,
      user.roleId || undefined
    );

    // Save a refresh token to a database
    await prisma.refreshToken.create({
      data: {
        token: refreshToken,
        userId: user.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
      },
    });

    // Set the refresh token as httpOnly cookie
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    // Send email verification with OTP
    try {
      await sendEmailVerificationEmail(user.email, user.username || '', otp);
      console.log(`Verification email sent successfully to ${user.email}`);
    } catch (emailError) {
      console.error('Failed to send verification email:', emailError);

      // Don't delete user, but inform about email failure
      return res.status(201).json({
        success: true,
        message: 'Account created successfully, but verification email failed to send. You can request a new verification email.',
        data: {
          user,
          accessToken,
          // Native clients cannot rely on the httpOnly browser cookie.
          refreshToken,
        },
      });
    }

    res.status(201).json({
      success: true,
      message: 'Account created successfully. Please check your email for verification.',
      data: {
        user,
        accessToken,
        // Native clients cannot rely on the httpOnly browser cookie.
        refreshToken,
      },
    });
  } catch (error) {
    if (error instanceof ReferralError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }

    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors: error.issues.map(err => ({
          field: err.path.join('.'),
          message: err.message,
        })),
      });
    }

    console.error('Signup error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

// Resend verification email with OTP
export const resendVerificationEmail = async (req: Request, res: Response) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email',
      });
    }

    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    if (user.isEmailVerified) {
      return res.status(400).json({
        success: false,
        message: 'User is already verified',
      });
    }

    // Generate new OTP
    const verification = issueOtp('verify_email');
    const otp = verification.code;

    // Update user with new OTP
    await prisma.user.update({
      where: { id: user.id },
      data: verification.columns,
    });

    // Send email with new OTP
    try {
      await sendEmailVerificationEmail(user.email, user.username || '', otp);
      console.log(`Verification email sent successfully to ${user.email}`);
    } catch (emailError) {
      console.error('Failed to send verification email:', emailError);
      return res.status(500).json({
        success: false,
        message: 'Failed to send verification email. Please try again later.',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Verification email sent successfully',
    });
  } catch (error) {
    console.error('Error in resendVerificationEmail:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

// Check email verification status
export const checkVerificationStatus = async (req: Request, res: Response) => {
  try {
    const { email } = req.query;

    if (!email || typeof email !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Email query parameter is required',
      });
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: { isEmailVerified: true },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    return res.status(200).json({
      success: true,
      data: { isVerified: user.isEmailVerified },
      message: user.isEmailVerified ? 'Email is verified' : 'Email is not verified',
    });
  } catch (error) {
    console.error('Error checking verification status:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

// Email verification with OTP
export const verify = async (req: Request, res: Response) => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Email and OTP are required',
      });
    }

    const user = await prisma.user.findFirst({ where: { email } });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: otpErrorMessage('invalid'),
      });
    }

    const result = checkOtp(user, otp, 'verify_email');
    if (result !== 'ok') {
      const burnsCode = result === 'invalid' && user.otpPurpose === 'verify_email' && !!user.otp;
      if (burnsCode) {
        await prisma.user.update({ where: { id: user.id }, data: failedAttempt(user) });
      }
      return res.status(400).json({
        success: false,
        // The guess that uses up the last attempt already gets the "request a new code" reply.
        message: otpErrorMessage(burnsCode && isLastAttempt(user) ? 'locked' : result),
      });
    }

    // Update user as verified
    await prisma.user.update({
      where: { id: user.id },
      data: {
        isEmailVerified: true,
        ...clearedOtp,
        status: 'active', // Update status to active
      },
    });

    res.status(200).json({
      success: true,
      message: 'Email verified successfully',
    });
  } catch (error) {
    console.error('Email verification error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

// Login function
export const login = async (req: Request, res: Response) => {
  try {
    // Validate request body
    const validatedData = loginSchema.parse(req.body);
    const { email, password } = validatedData;

    // Find the user by email with role information
    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        role: true,
      },
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    // Check if the user has a password (not OAuth user)
    if (!user.password) {
      return res.status(401).json({
        success: false,
        message: 'Please use Google sign in for this account',
      });
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    // Check if email is verified
    if (!user.isEmailVerified) {
      return res.status(403).json({
        success: false,
        message: 'Please verify your email before logging in',
      });
    }

    // Check if an account is active
    if (user.status === 'blocked' || user.status === 'suspended') {
      return res.status(403).json({
        success: false,
        message: 'Your account has been suspended. Please contact support.',
      });
    }

    // Admin accounts can't sign in to the mobile app.
    if (await isAdminOnMobile(req, user.roleId)) {
      return res.status(403).json({ success: false, ...MOBILE_ADMIN_DENIAL });
    }

    // Generate tokens - user.id is already a string (CUID)
    const { accessToken, refreshToken } = generateTokens(
      user.id,
      user.email,
      user.roleId || undefined
    );

    // Keep the latest 5 sessions. A session is its newest token; a refreshed token
    // waiting for its replacement's first use belongs to the same session and goes with it.
    const sessions = await prisma.refreshToken.findMany({
      where: { userId: user.id, replacedById: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });

    if (sessions.length >= 5) {
      const staleIds = sessions.slice(4).map(token => token.id);
      await prisma.refreshToken.deleteMany({
        where: { OR: [{ id: { in: staleIds } }, { replacedById: { in: staleIds } }] },
      });
    }

    // Save a new refresh token to a database
    await prisma.refreshToken.create({
      data: {
        token: refreshToken,
        userId: user.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
      },
    });

    // Set the refresh token as httpOnly cookie
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    // Remove sensitive data from response
    const {
      password: _,
      otp: __,
      otpPurpose: ___,
      otpExpiresAt: ____,
      otpAttempts: _____,
      appleRefreshToken: ______,
      appleClientId: _______,
      ...userWithoutSensitiveData
    } = user;

    // Native clients cannot rely on the httpOnly browser cookie, so include
    // the refresh token in the JSON session contract and prevent token caching.
    res.set({
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    });

    return res.status(200).json({
      success: true,
      message: 'Login successful',
      data: {
        user: userWithoutSensitiveData,
        accessToken,
        refreshToken,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors: error.issues.map(err => ({
          field: err.path.join('.'),
          message: err.message,
        })),
      });
    }

    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

// Logout function
export const logout = async (req: Request, res: Response) => {
  try {
    // Accept refresh token from request body (for React Native) or cookie (for web)
    const refreshToken = req.body?.refreshToken || readCookie(req, 'refreshToken');
    const pushToken = typeof req.body?.pushToken === 'string' ? req.body.pushToken : null;

    if (refreshToken) {
      // Remove the token and the rest of its session: the token it replaced and its replacement.
      const stored = await prisma.refreshToken.findUnique({
        where: { token: refreshToken },
        select: { id: true, replacedById: true, userId: true },
      });
      if (stored) {
        // The phone signing out keeps its push token (deleting it there raced a quick sign-in),
        // so the server forgets it for this account. Only that token: the account may still be
        // signed in on another phone.
        if (pushToken) {
          await prisma.appSetting.deleteMany({
            where: { scope: `user:${stored.userId}`, key: 'push_token', value: pushToken },
          });
        }
        await prisma.refreshToken.deleteMany({
          where: {
            OR: [
              { id: stored.id },
              { replacedById: stored.id },
              ...(stored.replacedById ? [{ id: stored.replacedById }] : []),
            ],
          },
        });
      }
    }

    // Clear refresh token cookie
    res.clearCookie('refreshToken');

    res.status(200).json({
      success: true,
      message: 'Logout successful',
    });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

// Refresh token function
export const refreshToken = async (req: Request, res: Response) => {
  try {
    // Accept refresh token from request body (for React Native) or cookie (for web)
    const refreshToken = req.body?.refreshToken || readCookie(req, 'refreshToken');

    if (!refreshToken) {
      return res.status(401).json({
        success: false,
        message: 'Refresh token not provided',
      });
    }

    // remove tokens older than 7 days
    await prisma.refreshToken.deleteMany({
      where: {
        createdAt: {
          lt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), // older than 7 days
        },
      },
    });

    // Verify refresh token
    const decoded = verifyRefreshToken(refreshToken) as RefreshTokenPayload;

    // Check if the refresh token exists in a database and is not expired
    // No need to parse userId as integer - it's already a string (CUID)
    const storedToken = await prisma.refreshToken.findFirst({
      where: {
        token: refreshToken,
        userId: decoded.userId,
        expiresAt: {
          gt: new Date(),
        },
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            roleId: true,
            status: true,
          },
        },
      },
    });

    if (!storedToken) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired refresh token',
      });
    }

    // A suspended account loses its sessions. (Unverified accounts may refresh:
    // signup issues these tokens before the code is entered.)
    if (isSuspended(storedToken.user.status)) {
      await prisma.refreshToken.deleteMany({ where: { userId: storedToken.user.id } });
      return res.status(403).json({
        success: false,
        message: 'Your account has been suspended. Please contact support.',
        code: 'ACCOUNT_SUSPENDED',
      });
    }

    // Admin accounts can't sign in to the mobile app.
    if (await isAdminOnMobile(req, storedToken.user.roleId)) {
      return res.status(403).json({ success: false, ...MOBILE_ADMIN_DENIAL });
    }

    // Rotate without ever stranding the client: the presented token stays valid until
    // its replacement is first used, which proves the client received it.
    const now = new Date();
    const existing = storedToken.replacedById
      ? await prisma.refreshToken.findFirst({
          where: { id: storedToken.replacedById, expiresAt: { gt: now } },
          select: { id: true, token: true, replacedById: true },
        })
      : null;

    // Reuse detection: this token's replacement has itself been used, so the client already
    // moved past this token. Presenting it again means it was copied: end every session.
    if (existing?.replacedById) {
      await prisma.refreshToken.deleteMany({ where: { userId: storedToken.user.id } });
      res.clearCookie('refreshToken');
      return res.status(401).json({
        success: false,
        message: 'This session is no longer valid. Please sign in again.',
        code: 'REFRESH_TOKEN_REUSED',
      });
    }
    let replacement: { id: string; token: string } | null = existing;

    // No replacement yet (or it expired): issue one. When the token already has an unused
    // replacement, the reply carrying it was lost or two refreshes raced, so it is sent again.
    if (!replacement) {
      const { refreshToken: issued } = generateTokens(
        storedToken.user.id,
        storedToken.user.email,
        storedToken.user.roleId || undefined
      );
      replacement = await prisma.$transaction(async (tx) => {
        const created = await tx.refreshToken.create({
          data: {
            token: issued,
            userId: storedToken.user.id,
            expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
          },
          select: { id: true, token: true },
        });
        const claimed = await tx.refreshToken.updateMany({
          where: { id: storedToken.id, replacedById: storedToken.replacedById },
          data: { replacedById: created.id },
        });
        if (claimed.count === 1) return created;

        // A parallel refresh with the same token got there first: hand out its replacement.
        await tx.refreshToken.delete({ where: { id: created.id } });
        const current = await tx.refreshToken.findUnique({ where: { id: storedToken.id }, select: { replacedById: true } });
        return current?.replacedById
          ? tx.refreshToken.findUnique({ where: { id: current.replacedById }, select: { id: true, token: true } })
          : null;
      });
    }

    if (!replacement) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired refresh token',
      });
    }

    // Using this token proves the client received it. The token it replaced is kept one more
    // generation as the reuse tripwire above; the ones before that can go.
    const parent = await prisma.refreshToken.findFirst({ where: { replacedById: storedToken.id }, select: { id: true } });
    if (parent) await prisma.refreshToken.deleteMany({ where: { replacedById: parent.id } });

    const { accessToken } = generateTokens(
      storedToken.user.id,
      storedToken.user.email,
      storedToken.user.roleId || undefined
    );
    const newRefreshToken = replacement.token;

    res.cookie('refreshToken', newRefreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    res.set({
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    });

    res.status(200).json({
      success: true,
      message: 'Token refreshed successfully',
      data: {
        accessToken,
        refreshToken: newRefreshToken,
      },
    });
  } catch (error) {
    console.error('Refresh token error:', error);
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({
        success: false,
        message: 'Invalid refresh token',
      });
    }
    if (error instanceof jwt.TokenExpiredError) {
      return res.status(401).json({
        success: false,
        message: 'Refresh token expired',
      });
    }
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

// Get current user function
export const getCurrentUser = async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'No token provided',
      });
    }

    const token = authHeader.substring(7);
    const decoded = verifyAccessToken(token) as JWTPayload;

    // No need to parse userId as integer - it's already a string (CUID)
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      include: {
        role: true,
        questionnaires: true,
      },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Remove sensitive data
    const { password, otp, otpPurpose, otpExpiresAt, otpAttempts, appleRefreshToken, appleClientId, ...userWithoutSensitiveData } = user;

    res.status(200).json({
      success: true,
      data: { user: userWithoutSensitiveData },
    });
  } catch (error) {
    console.error('Get current user error:', error);
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({
        success: false,
        message: 'Invalid access token',
      });
    }
    if (error instanceof jwt.TokenExpiredError) {
      return res.status(401).json({
        success: false,
        message: 'Access token expired',
      });
    }
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

// Password reset request
export const requestPasswordReset = async (req: Request, res: Response) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Email is required',
      });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address',
      });
    }

    // Check if a user exists
    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      select: {
        id: true,
        email: true,
        username: true,
        passwordResetWindowStart: true,
        passwordResetSentCount: true,
        passwordResetLastSentAt: true,
        passwordResetFailedCount: true,
      },
    });

    const genericReply = () =>
      res.status(200).json({
        success: true,
        message: 'If an account with this email exists, a password reset OTP has been sent.',
      });

    // Always return success to prevent email enumeration attacks
    if (!user) return genericReply();

    // Per-account cooldown and daily caps; a throttled account gets the same reply, so
    // this endpoint still cannot be used to tell which emails have accounts.
    const budget = claimResetSend(user);
    if (!budget) return genericReply();

    // Generate OTP for password reset
    const reset = issueOtp('reset_password');
    const resetOTP = reset.code;

    // Conditional on the last-sent time read above, so two requests at once send one code.
    const { count: claimed } = await prisma.user.updateMany({
      where: { id: user.id, passwordResetLastSentAt: user.passwordResetLastSentAt },
      data: { ...reset.columns, ...budget },
    });
    if (!claimed) return genericReply();

    // Send email with reset OTP
    try {
      await sendPasswordResetEmail(user.email, user.username || '', resetOTP);
      console.log(`Password reset email sent successfully to ${user.email}`);
    } catch (emailError) {
      console.error('Failed to send password reset email:', emailError);

      // Clear the OTP since email failed
      await prisma.user.update({
        where: { id: user.id },
        data: clearedOtp,
      });

      return res.status(500).json({
        success: false,
        message: 'Failed to send password reset email. Please try again later.',
      });
    }

    // Same wording as the unknown-email reply above, so the response can't be used to probe for accounts.
    res.status(200).json({
      success: true,
      message: 'If an account with this email exists, a password reset OTP has been sent.',
    });
  } catch (error) {
    console.error('Password reset request error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

/**
 * Checks a reset code, spending one guess of its budget. Sends the refusal and returns null
 * unless the code is right.
 */
const claimResetCode = async (email: unknown, otp: unknown, res: Response) => {
    // Same normalisation as requestPasswordReset, which issued the code.
    const user = await prisma.user.findFirst({ where: { email: String(email).trim().toLowerCase() } });

    if (!user) {
      res.status(400).json({ success: false, message: otpErrorMessage('invalid') });
      return null;
    }

    const result = checkOtp(user, otp, 'reset_password');
    if (result === 'expired' || result === 'locked' || !user.otp || user.otpPurpose !== 'reset_password') {
      res.status(400).json({
        success: false,
        message: otpErrorMessage(result === 'ok' ? 'invalid' : result),
      });
      return null;
    }

    // Claim one guess before comparing (it is refunded by clearing on success), so
    // parallel requests cannot go past the per-code or the per-account budget.
    const inWindow = resetWindowOpen(user);
    const { count: claimed } = await prisma.user.updateMany({
      where: {
        id: user.id,
        otp: user.otp,
        otpAttempts: { lt: MAX_OTP_ATTEMPTS },
        ...(inWindow
          ? { passwordResetFailedCount: { lt: RESET_DAILY_FAILURES } }
          // The 24h window has run out: this guess starts a new one.
          : { passwordResetWindowStart: user.passwordResetWindowStart }),
      },
      data: {
        otpAttempts: { increment: 1 },
        ...(inWindow
          ? { passwordResetFailedCount: { increment: 1 } }
          : { passwordResetWindowStart: new Date(), passwordResetSentCount: 0, passwordResetFailedCount: 1 }),
      },
    });
    if (!claimed) {
      await prisma.user.updateMany({ where: { id: user.id, otp: user.otp }, data: clearedOtp });
      res.status(429).json({
        success: false,
        message: 'Too many incorrect codes. Please try again later.',
        code: 'OTP_ATTEMPTS_EXCEEDED',
      });
      return null;
    }

    if (result !== 'ok') {
      // The last allowed guess for this code was wrong: burn it.
      const { count: burned } = await prisma.user.updateMany({
        where: { id: user.id, otp: user.otp, otpAttempts: { gte: MAX_OTP_ATTEMPTS } },
        data: burnedOtp,
      });
      res.status(400).json({
        success: false,
        message: otpErrorMessage(burned ? 'locked' : result),
      });
      return null;
    }
    return user;
};

/** "Verify code" step: says whether the code is right before asking for a new password. */
export const verifyResetCode = async (req: Request, res: Response) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ success: false, message: 'Email and code are required' });
    }
    const user = await claimResetCode(email, otp, res);
    if (!user) return;
    // Right: give the guess back, so checking first costs nothing.
    await prisma.user.updateMany({
      where: { id: user.id, otp: user.otp },
      data: { otpAttempts: { decrement: 1 }, passwordResetFailedCount: { decrement: 1 } },
    });
    return res.status(200).json({ success: true, message: 'Code accepted' });
  } catch (error) {
    console.error('Reset code check error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// Reset password with OTP
export const resetPassword = async (req: Request, res: Response) => {
  try {
    const { email, otp, newPassword } = req.body;

    if (!email || !otp || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Email, OTP, and new password are required',
      });
    }

    const passwordProblem = passwordLengthProblem(newPassword);
    if (passwordProblem) {
      return res.status(400).json({
        success: false,
        message: passwordProblem,
      });
    }

    const user = await claimResetCode(email, otp, res);
    if (!user) return;

    // Hash new password
    const saltRounds = 12;
    const hashedPassword = await bcrypt.hash(newPassword, saltRounds);

    // Update user password and clear OTP, also invalidate all refresh tokens
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          password: hashedPassword,
          ...clearedOtp, // Clear OTP after a successful reset
          ...resetBudgetCleared,
        },
      }),
      prisma.refreshToken.deleteMany({
        where: { userId: user.id },
      }),
    ]);

    res.status(200).json({
      success: true,
      message: 'Password has been reset successfully',
    });
  } catch (error) {
    console.error('Password reset error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

// Web OAuth hand-off. After a Google or Apple web sign-in the browser is sent
// back to the client with a single-use code instead of tokens, so no
// credential ends up in browser history, proxy logs or Referer headers. The
// code is bound to the browser by an httpOnly cookie and expires in a minute.
const OAUTH_LOGIN_CODE_TTL_MS = 60 * 1000;
const OAUTH_LOGIN_COOKIE = 'oauth_login';
const OAUTH_LOGIN_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/api/auth/oauth',
};

const hashSecret = (value: string) => createHash('sha256').update(value).digest('hex');

const issueOAuthLoginCode = async (res: Response, userId: string) => {
  const code = randomBytes(32).toString('base64url');
  const binding = randomBytes(32).toString('base64url');

  await prisma.oauthLoginCode.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await prisma.oauthLoginCode.create({
    data: {
      codeHash: hashSecret(code),
      bindingHash: hashSecret(binding),
      userId,
      expiresAt: new Date(Date.now() + OAUTH_LOGIN_CODE_TTL_MS),
    },
  });

  res.cookie(OAUTH_LOGIN_COOKIE, binding, {
    ...OAUTH_LOGIN_COOKIE_OPTIONS,
    maxAge: OAUTH_LOGIN_CODE_TTL_MS,
  });

  return code;
};

// Web OAuth: trade the single-use code from /auth/callback for a session
export const exchangeOAuthLoginCode = async (req: Request, res: Response) => {
  const binding = readCookie(req, OAUTH_LOGIN_COOKIE);
  res.clearCookie(OAUTH_LOGIN_COOKIE, OAUTH_LOGIN_COOKIE_OPTIONS);
  res.set({
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
  });

  const rejectCode = () => res.status(401).json({
    success: false,
    message: 'Sign-in link is invalid or has expired. Please sign in again.',
  });

  const code = req.body?.code;
  if (typeof code !== 'string' || !code || !binding) {
    return rejectCode();
  }

  try {
    const record = await prisma.oauthLoginCode.findUnique({
      where: { codeHash: hashSecret(code) },
      include: { user: { select: { id: true, email: true, roleId: true, status: true } } },
    });
    if (!record) {
      return rejectCode();
    }

    // Burn the code on its first use, whatever the outcome. The count check
    // makes concurrent exchanges of the same code succeed at most once.
    const { count } = await prisma.oauthLoginCode.deleteMany({ where: { id: record.id } });
    if (
      count !== 1 ||
      record.expiresAt <= new Date() ||
      !safeEqual(hashSecret(binding), record.bindingHash)
    ) {
      return rejectCode();
    }

    const { user } = record;
    if (user.status === 'blocked' || user.status === 'suspended') {
      return res.status(403).json({
        success: false,
        message: 'Your account has been suspended. Please contact support.',
      });
    }

    const { accessToken, refreshToken } = generateTokens(user.id, user.email, user.roleId || undefined);

    await prisma.refreshToken.create({
      data: {
        token: refreshToken,
        userId: user.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
      },
    });

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    return res.status(200).json({
      success: true,
      message: 'Login successful',
      data: { accessToken },
    });
  } catch (error) {
    console.error('OAuth code exchange error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

// Google OAuth functions
export const googleAuth = (req: Request, res: Response) => {
  passport.authenticate('google', {
    scope: ['profile', 'email'],
  })(req, res);
};

export const googleAuthCallback = (req: Request, res: Response) => {
  passport.authenticate(
    'google',
    {
      failureRedirect: `${process.env.FRONTEND_URL}/auth/callback?error=oauth_failed`,
    },
    async (err: any, user: any) => {
      if (err) {
        console.error('Google OAuth callback error:', err);
        return res.redirect(`${process.env.FRONTEND_URL}/auth/callback?error=oauth_error`);
      }

      if (!user) {
        return res.redirect(`${process.env.FRONTEND_URL}/auth/callback?error=oauth_denied`);
      }

      try {
        // Tokens are only issued when the client exchanges this code
        const code = await issueOAuthLoginCode(res, user.id);
        res.redirect(`${process.env.FRONTEND_URL}/auth/callback?${new URLSearchParams({ code })}`);
      } catch (error) {
        console.error('Error generating tokens for Google OAuth:', error);
        res.redirect(`${process.env.FRONTEND_URL}/auth/callback?error=token_generation_failed`);
      }
    }
  )(req, res);
};

// Google Mobile Authentication - For mobile apps using ID tokens
export const googleMobileAuth = async (req: Request, res: Response) => {
  try {
    const { idToken } = req.body;

    if (!idToken) {
      return res.status(400).json({
        success: false,
        message: 'ID token is required',
      });
    }

    // Web OAuth and the native app may use clients from different Google
    // projects. Only accept the explicit server-side allowlist so a token for
    // an unrelated Google application can never be used here.
    const allowedAudiences = [
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_ANDROID_CLIENT_ID,
    ]
      .flatMap(value => value?.split(',') ?? [])
      .map(value => value.trim())
      .filter((value, index, values) => value && values.indexOf(value) === index);

    if (allowedAudiences.length === 0) {
      console.error('Google authentication is not configured');
      return res.status(500).json({
        success: false,
        message: 'Google authentication is not configured',
      });
    }

    // Verify the ID token with Google
    const client = new OAuth2Client();
    
    let ticket;
    try {
      ticket = await client.verifyIdToken({
        idToken,
        audience: allowedAudiences,
      });
    } catch (error) {
      const verificationError = error instanceof Error ? error.message : String(error);
      if (verificationError.includes('Wrong recipient')) {
        console.error(
          'Google ID token audience mismatch. Ensure GOOGLE_ANDROID_CLIENT_ID matches the mobile app EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID.'
        );
      } else {
        console.error('Google ID token verification failed:', verificationError);
      }
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired Google ID token',
      });
    }

    const payload = ticket.getPayload();
    
    if (!payload || !payload.email) {
      return res.status(400).json({
        success: false,
        message: 'Invalid token payload - email not found',
      });
    }

    // The account is found, linked or created by this email, so Google must vouch for it.
    // Without this, a Google account carrying someone else's unverified address could sign in
    // as them (Google marks Gmail and verified Workspace addresses true).
    if (payload.email_verified !== true) {
      return res.status(401).json({
        success: false,
        message: 'Your Google account email is not verified',
      });
    }

    const { email, sub: googleId, name, picture } = payload;

    // Check if user already exists
    let user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        username: true,
        googleId: true,
        profileImage: true,
        roleId: true,
        isEmailVerified: true,
        status: true,
      },
    });

    if (user) {
      // User exists, update their Google ID if not set
      if (!user.googleId) {
        user = await prisma.user.update({
          where: { id: user.id },
          data: { googleId },
          select: {
            id: true,
            email: true,
            username: true,
            googleId: true,
            profileImage: true,
            roleId: true,
            isEmailVerified: true,
            status: true,
          },
        });
      }
    } else {
      // Generate a unique username from email
      const baseUsername = email.split('@')[0].toLowerCase().replace(/[^a-zA-Z0-9]/g, '');
      let username = baseUsername;
      let counter = 1;
      
      while (await prisma.user.findUnique({ where: { username } })) {
        username = `${baseUsername}${counter}`;
        counter++;
      }

      // Create new user
      user = await prisma.user.create({
        data: {
          username,
          email,
          // Printed on event certificates.
          displayName: typeof name === 'string' && name.trim() ? name.trim().slice(0, 100) : null,
          profileImage: picture || null,
          googleId,
          isEmailVerified: true, // Google emails are verified
          status: 'active',
        },
        select: {
          id: true,
          email: true,
          username: true,
          googleId: true,
          profileImage: true,
          roleId: true,
          isEmailVerified: true,
          status: true,
        },
      });
    }

    // Admin accounts can't sign in to the mobile app.
    if (await isAdminOnMobile(req, user.roleId)) {
      return res.status(403).json({ success: false, ...MOBILE_ADMIN_DENIAL });
    }

    // Generate JWT tokens for the app
    const { accessToken, refreshToken } = generateTokens(
      user.id,
      user.email,
      user.roleId || undefined
    );

    // Save refresh token to database
    await prisma.refreshToken.create({
      data: {
        token: refreshToken,
        userId: user.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
      },
    });

    // Return tokens and user info to mobile app
    return res.status(200).json({
      success: true,
      message: 'Google authentication successful',
      data: {
        user,
        accessToken,
        refreshToken,
      },
    });
  } catch (error) {
    console.error('Google mobile auth error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error during authentication',
    });
  }
};

// ---------------------------------------------------------------------------
// Sign in with Apple
// ---------------------------------------------------------------------------

const appleUserSelect = {
  id: true,
  email: true,
  username: true,
  subject: true,
  profileImage: true,
  roleId: true,
  isEmailVerified: true,
  status: true,
} as const;

class AppleAccountConflictError extends Error {}

/**
 * Finds the Lifeline account for an Apple identity, linking it to an existing
 * account with the same verified email or creating a new one. Shared by the
 * native (iOS) and web flows so both resolve to the same user.
 */
const findOrCreateAppleUser = async (
  appleUserId: string,
  email: string | undefined,
  firstName: unknown,
  lastName?: unknown,
) => {
  // The provider subject is authoritative. Only fall back to a verified
  // Apple email when this identity has not been linked before.
  let user = await prisma.user.findUnique({
    where: { subject: appleUserId },
    select: appleUserSelect,
  });

  if (!user && email) {
    user = await prisma.user.findUnique({
      where: { email },
      select: appleUserSelect,
    });
  }

  if (user) {
    if (user.subject && user.subject !== appleUserId) {
      throw new AppleAccountConflictError('This email is already linked to a different Apple account');
    }

    if (!user.subject) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { subject: appleUserId },
        select: appleUserSelect,
      });
    }
    return user;
  }

  // Apple may not provide email on subsequent sign-ins, so we use the appleUserId as fallback
  const userEmail = email || `${appleUserId}@privaterelay.appleid.com`;

  const baseUsername = (
    (typeof firstName === 'string' ? firstName : '') ||
    email?.split('@')[0] ||
    'appleuser'
  ).toLowerCase().replace(/[^a-zA-Z0-9]/g, '') || 'appleuser';
  let username = baseUsername;
  let counter = 1;

  while (await prisma.user.findUnique({ where: { username } })) {
    username = `${baseUsername}${counter}`;
    counter++;
  }

  // Apple sends the name only on the first sign-in, which is when the account is created; it is
  // printed on event certificates.
  const fullName = [firstName, lastName]
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
    .map((part) => part.trim())
    .join(' ')
    .slice(0, 100);

  return prisma.user.create({
    data: {
      username,
      email: userEmail,
      displayName: fullName || null,
      subject: appleUserId,
      isEmailVerified: true, // Apple emails are verified
      status: 'active',
    },
    select: appleUserSelect,
  });
};

const issueAppleSession = async (user: { id: string; email: string; roleId: string | null }) => {
  const tokens = generateTokens(user.id, user.email, user.roleId || undefined);

  await prisma.refreshToken.create({
    data: {
      token: tokens.refreshToken,
      userId: user.id,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
    },
  });

  return tokens;
};

const APPLE_AUTHORIZE_URL = 'https://appleid.apple.com/auth/authorize';
const APPLE_WEB_STATE_COOKIE = 'apple_oauth';
const APPLE_WEB_STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  // Apple returns with a cross-site form POST, so the cookie must be
  // SameSite=None (which browsers only accept together with Secure).
  secure: true,
  sameSite: 'none' as const,
  path: '/api/auth/apple',
};

const getAppleWebConfig = () => {
  const clientId = process.env.APPLE_WEB_SERVICES_ID?.trim();
  const redirectUri = process.env.APPLE_WEB_REDIRECT_URI?.trim();
  return clientId && redirectUri ? { clientId, redirectUri } : null;
};

const readCookie = (req: Request, name: string): string | undefined => {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator > 0 && part.slice(0, separator).trim() === name) {
      try {
        return decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        return undefined; // malformed percent-encoding: treat as no cookie
      }
    }
  }
  return undefined;
};

const safeEqual = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

const redirectToAppleResult = (res: Response, params: Record<string, string>) => (
  res.redirect(`${process.env.FRONTEND_URL}/auth/callback?${new URLSearchParams(params)}`)
);

// Apple OAuth - web: redirect the browser to Apple's consent screen
export const appleAuth = (req: Request, res: Response) => {
  const appleConfig = getAppleWebConfig();
  if (!appleConfig) {
    console.error('Sign in with Apple (web) is not configured: set APPLE_WEB_SERVICES_ID and APPLE_WEB_REDIRECT_URI');
    return redirectToAppleResult(res, { error: 'apple_not_configured' });
  }

  // Apple posts back to the registered return URL's host, and the state
  // cookie is only sent there. Start on that host (e.g. www) so the flow also
  // works when the site was opened without "www". The flag stops a loop if a
  // proxy hides the original Host header.
  const callbackOrigin = new URL(appleConfig.redirectUri).origin;
  if (req.get('host') !== new URL(callbackOrigin).host && req.query.canonical !== '1') {
    return res.redirect(`${callbackOrigin}/api/auth/apple?canonical=1`);
  }

  const state = randomBytes(32).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');

  res.cookie(APPLE_WEB_STATE_COOKIE, `${state}.${nonce}`, {
    ...APPLE_WEB_STATE_COOKIE_OPTIONS,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: appleConfig.clientId,
    redirect_uri: appleConfig.redirectUri,
    // Apple returns the signed id_token directly, so no client secret or
    // code exchange is needed to identify the user.
    response_type: 'code id_token',
    response_mode: 'form_post',
    scope: 'name email',
    state,
    nonce,
  });

  return res.redirect(`${APPLE_AUTHORIZE_URL}?${params}`);
};

// Apple OAuth - web: Apple form-POSTs the result here (mounted before CORS in app.ts)
export const appleAuthCallback = async (req: Request, res: Response) => {
  const stored = readCookie(req, APPLE_WEB_STATE_COOKIE);
  res.clearCookie(APPLE_WEB_STATE_COOKIE, APPLE_WEB_STATE_COOKIE_OPTIONS);

  const { state, id_token: identityToken, user: userJson, error, code: appleCode } = req.body ?? {};

  if (error) {
    return redirectToAppleResult(res, {
      error: error === 'user_cancelled_authorize' ? 'apple_cancelled' : 'apple_failed',
    });
  }

  const [expectedState, expectedNonce] = stored?.split('.') ?? [];
  if (
    !expectedState ||
    !expectedNonce ||
    typeof state !== 'string' ||
    typeof identityToken !== 'string' ||
    !safeEqual(state, expectedState)
  ) {
    return redirectToAppleResult(res, { error: 'apple_failed' });
  }

  try {
    const payload = await verifyAppleIdentityToken(identityToken);
    if (typeof payload.nonce !== 'string' || !safeEqual(payload.nonce, expectedNonce)) {
      return redirectToAppleResult(res, { error: 'apple_failed' });
    }

    // Apple sends the user's name only on the first authorization, as JSON.
    let firstName: unknown;
    let lastName: unknown;
    if (typeof userJson === 'string') {
      try {
        const name = JSON.parse(userJson)?.name;
        firstName = name?.firstName;
        lastName = name?.lastName;
      } catch {
        firstName = undefined;
      }
    }

    const user = await findOrCreateAppleUser(payload.sub, payload.email, firstName, lastName);
    if (typeof appleCode === 'string' && appleCode) {
      await storeAppleRefreshToken(user.id, appleCode, payload.aud);
    }
    // Tokens are only issued when the client exchanges this code
    const code = await issueOAuthLoginCode(res, user.id);

    return redirectToAppleResult(res, { code });
  } catch (error) {
    if (error instanceof AppleAccountConflictError) {
      return redirectToAppleResult(res, { error: 'apple_account_conflict' });
    }
    if (error instanceof AppleIdentityConfigurationError) {
      console.error('Apple authentication is not configured:', error.message);
      return redirectToAppleResult(res, { error: 'apple_not_configured' });
    }
    console.error('Apple web auth error:', error);
    return redirectToAppleResult(res, { error: 'apple_failed' });
  }
};

// Apple Mobile Authentication - For mobile apps using identity tokens
const storeAppleRefreshToken = async (userId: string, code: string, audience: string | string[] | undefined) => {
  const clientId = Array.isArray(audience) ? audience[0] : audience;
  if (!clientId) return;
  try {
    const appleRefreshToken = await exchangeAppleAuthorizationCode(code, clientId);
    if (!appleRefreshToken) return;
    await prisma.user.update({
      where: { id: userId },
      data: { appleRefreshToken: encryptAppleToken(appleRefreshToken), appleClientId: clientId },
    });
  } catch (error) {
    console.error('Could not store the Apple refresh token:', error instanceof Error ? error.message : error);
  }
};

export const appleMobileAuth = async (req: Request, res: Response) => {
  try {
    const { identityToken, firstName, lastName, authorizationCode, nonce } = req.body;

    if (!identityToken) {
      return res.status(400).json({
        success: false,
        message: 'Identity token is required',
      });
    }

    let payload;
    try {
      payload = await verifyAppleIdentityToken(identityToken);
    } catch (error) {
      if (error instanceof AppleIdentityConfigurationError) {
        console.error('Apple authentication is not configured:', error.message);
        return res.status(503).json({
          success: false,
          message: 'Apple authentication is not configured',
        });
      }

      if (error instanceof AppleIdentityProviderError) {
        console.error('Apple identity provider unavailable:', error.message);
        return res.status(503).json({
          success: false,
          message: 'Apple authentication is temporarily unavailable',
        });
      }

      console.error('Apple identity token verification failed:', error);
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired Apple identity token',
      });
    }

    // A token requested with a nonce carries its SHA-256; only the app that asked knows the raw
    // value, so a replayed token is refused. Tokens from older app builds carry no nonce.
    if (payload.nonce !== undefined) {
      const expected = typeof nonce === 'string' && nonce
        ? createHash('sha256').update(nonce).digest('hex')
        : '';
      if (typeof payload.nonce !== 'string' || !expected || !safeEqual(payload.nonce, expected)) {
        return res.status(401).json({
          success: false,
          message: 'Invalid or expired Apple identity token',
        });
      }
    }

    let user;
    try {
      user = await findOrCreateAppleUser(payload.sub, payload.email, firstName, lastName);
    } catch (error) {
      if (error instanceof AppleAccountConflictError) {
        return res.status(409).json({ success: false, message: error.message });
      }
      throw error;
    }

    // Keep an Apple refresh token so deleting the account can revoke it. Never blocks sign-in.
    if (typeof authorizationCode === 'string' && authorizationCode) {
      await storeAppleRefreshToken(user.id, authorizationCode, payload.aud);
    }

    // Admin accounts can't sign in to the mobile app.
    if (await isAdminOnMobile(req, user.roleId)) {
      return res.status(403).json({ success: false, ...MOBILE_ADMIN_DENIAL });
    }

    const { accessToken, refreshToken } = await issueAppleSession(user);

    // Return tokens and user info to mobile app
    return res.status(200).json({
      success: true,
      message: 'Apple authentication successful',
      data: {
        user,
        accessToken,
        refreshToken,
      },
    });
  } catch (error) {
    console.error('Apple mobile auth error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error during authentication',
    });
  }
};

// Logout from all devices
export const logoutFromAllDevices = async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'No token provided',
      });
    }

    const token = authHeader.substring(7);
    const decoded = verifyAccessToken(token) as JWTPayload;

    // Delete all refresh tokens for this user
    await prisma.refreshToken.deleteMany({
      where: { userId: decoded.userId },
    });

    // Clear refresh token cookie
    res.clearCookie('refreshToken');

    res.status(200).json({
      success: true,
      message: 'Logged out from all devices successfully',
    });
  } catch (error) {
    console.error('Logout from all devices error:', error);
    if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired token',
      });
    }
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};
