export interface User {
  id: string;
  email: string;
  name: string;
  avatar?: string;
}

export interface AuthUser extends User {
  token: string;
}



export interface UserProfile {
  id?: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  email?: string;
  dateOfBirth?: string;
  gender?: string;
  height?: number;
  weight?: number;
  activityLevel: string;
  role?: string;
  isEmailVerified?: boolean;
  profileImage?: string;
  createdAt?: string;
  /** null or "active"; "suspended" (or the older "blocked") can't sign in or use the app. */
  status?: string | null;
  /** Last signed-in request from the app or site; for people not seen since 2026-12-02, their newest sign-in or log. */
  lastActiveAt?: string | null;
}

/** GET /user/admin/users/:id/details: what the Users page's details pop-up shows. */
export interface AdminUserDetails {
  id: string;
  email: string;
  displayName: string | null;
  phone: string | null;
  role: string | null;
  isEmailVerified: boolean;
  signedUpAt: string;
  signInMethods: ('email' | 'google' | 'apple')[];
  lastActiveAt: string | null;
  onboarding: { isComplete: boolean; completedAt: string | null; lastRoute: string | null } | null;
  /** The onboarding answers; null when the user never answered them. */
  profile: {
    gender: string | null;
    dateOfBirth: string | null;
    age: number | null;
    height: number | null;
    heightUnit: string | null;
    weight: number | null;
    weightUnit: string | null;
    goalWeight: number | null;
    goal: string | null;
    dietType: string[];
    isDiabetic: boolean | null;
    allergenFood: string[];
    fitnessLevel: string | null;
    bodyFocusArea: string[];
    physicalLimitations: string | null;
    motivationFor: string | null;
    /** height/weight in cm/kg, worked out from the stored value and unit. */
    heightCm: number | null;
    weightKg: number | null;
    latestWeight: { weight: number; unit: string | null; date: string; kg: number | null } | null;
  } | null;
  subscription: {
    vip: boolean;
    /** null with vip true: no end date. */
    vipUntil: string | null;
    cancelsAtPeriodEnd: boolean;
    method: string | null;
    latestPayment: {
      planName: string | null;
      amount: number | null;
      method: string | null;
      status: string | null;
      createdAt: string | null;
      currentPeriodEnd: string | null;
    } | null;
    freeWeek: { startedAt: string | null; endsAt: string | null; active: boolean };
    trialUsedAt: string | null;
  };
  activeDietPlan: { name: string | null; duration: string | null; currentDay: number; startedAt: string; pausedAt: string | null } | null;
  activeExercisePlan: { name: string; durationWeeks: number | null; currentWeek: number; startedAt: string; pausedAt: string | null } | null;
  referral: {
    usedCode: string | null;
    ownCodes: { code: string; currentUses: number; maxUses: number; isActive: boolean }[];
  };
  /** Entries in the last `days` days (challenges: all time). */
  activity: {
    days: number;
    meals: number;
    foods: number;
    water: number;
    sleep: number;
    weights: number;
    fasts: number;
    medicationDoses: number;
    meditations: number;
    workouts: number;
    challenges: number;
  };
}

export interface UserPreferences {
  dietaryRestrictions?: string[];
  allergies?: string[];
  fitnessGoals?: string[];
  notificationsEnabled?: boolean;
  privacy?: string;
}

export interface Plan {
  id: string;
  title: string;
  description: string;
  category: string;
  progress: number;
  participants?: number;
  endDate?: string;
}

export interface Challenge {
  id: string;
  title: string;
  description: string;
  reward?: string;
  deadline?: string;
  participants?: number;
  completed?: boolean;
}

export interface Achievement {
  id: string;
  title: string;
  description: string;
  icon?: string;
  earned?: string;
}

export type UserActivityKind =
  | 'meal' | 'food' | 'water' | 'sleep' | 'weight' | 'fast' | 'medication' | 'meditation' | 'workout' | 'challenge';

/** GET /user/admin/users/:id/activity: logged entries of the last `days` days, newest first (at most 200). */
export interface AdminUserActivity {
  days: number;
  items: { kind: UserActivityKind; at: string; title: string; detail: string | null }[];
}
