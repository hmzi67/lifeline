/**
 * Screens a push opens in the app when tapped (`data.screen`). The app checks each against its
 * own list of allowed routes, so a build that doesn't know one simply opens where it was.
 */

/** One challenge: its join / details screen. */
export const challengeScreen = (challengeId: string) => `/(main)/JoinChallenge?challengeId=${encodeURIComponent(challengeId)}`;

/** The Challenges tab, for a challenge the user can no longer open (not approved, removed, refunded). */
export const CHALLENGES_SCREEN = '/(tabs)/challenges';

/** The plans (VIP) screen, for a plan that ended or was refunded. */
export const PLANS_SCREEN = '/(main)/subscriptionPlans';
