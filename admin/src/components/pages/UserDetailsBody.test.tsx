// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import UserDetailsBody from './UserDetailsBody';
import type { AdminUserDetails } from '@/types/user.types';

const { userService } = vi.hoisted(() => ({ userService: { getUserDetails: vi.fn() } }));
vi.mock('@/services/userService', () => ({ userService }));

const details: AdminUserDetails = {
    id: 'u1',
    email: 'ali@example.test',
    displayName: null,
    phone: null,
    role: 'user',
    isEmailVerified: true,
    signedUpAt: '2026-11-01T10:00:00.000Z',
    signInMethods: ['email', 'google'],
    lastActiveAt: '2026-12-05T09:30:00.000Z',
    onboarding: { isComplete: true, completedAt: '2026-11-01T10:10:00.000Z', lastRoute: null },
    profile: {
        gender: 'male',
        dateOfBirth: '2001-03-23',
        age: 25,
        height: 172.72,
        heightUnit: '5.8ft',
        weight: 78.6,
        weightUnit: '173lbs',
        goalWeight: 71,
        goal: 'Lose weight',
        dietType: ['Traditional'],
        isDiabetic: false,
        allergenFood: [],
        fitnessLevel: 'Athletic',
        bodyFocusArea: ['Arms', 'Legs'],
        physicalLimitations: null,
        motivationFor: 'wedding',
        heightCm: 172.7,
        weightKg: 78.6,
        latestWeight: { weight: 77, unit: 'kg', date: '2026-12-04', kg: 77 },
    },
    subscription: {
        vip: false,
        vipUntil: null,
        cancelsAtPeriodEnd: false,
        method: null,
        latestPayment: null,
        freeWeek: { startedAt: '2026-12-03T00:00:00.000Z', endsAt: '2026-12-10T00:00:00.000Z', active: true },
        trialUsedAt: null,
    },
    activeDietPlan: { name: 'Desi Keto', duration: '30 days', currentDay: 4, startedAt: '2026-12-03T00:00:00.000Z', pausedAt: null },
    activeExercisePlan: null,
    referral: { usedCode: 'ALI10', ownCodes: [] },
    activity: { days: 30, meals: 9, foods: 0, water: 3, sleep: 0, weights: 2, fasts: 0, medicationDoses: 0, meditations: 0, workouts: 0, challenges: 1 },
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('UserDetailsBody', () => {
    it('shows the profile, plans, free week, referral and recent activity from the database', async () => {
        userService.getUserDetails.mockResolvedValue({ success: true, data: details });
        render(<UserDetailsBody userId="u1" email="ali@example.test" statusBadge={<span>Active</span>} />);

        expect(await screen.findByText(/Male · 25 years · 172.7 cm \(5.8ft\) · 78.6 kg \(173lbs\) · goal 71 kg/)).toBeTruthy();
        expect(userService.getUserDetails).toHaveBeenCalledWith('u1');
        expect(screen.getByText(/Email & password, Google/)).toBeTruthy();
        expect(screen.getByText(/Lose weight · Diet: Traditional · Fitness: Athletic/)).toBeTruthy();
        expect(screen.getByText(/Free week, ends Dec 10, 2026/)).toBeTruthy();
        expect(screen.getByText(/Desi Keto · day 4 of 30 days/)).toBeTruthy();
        expect(screen.getByText('No active exercise plan')).toBeTruthy();
        expect(screen.getByText('Used code ALI10')).toBeTruthy();
        expect(screen.getByText('Plan meals')).toBeTruthy();
        expect(screen.queryByText('Sleep')).toBeNull(); // zero counts are left out
        expect(screen.getByText('Challenges joined: 1')).toBeTruthy();
        expect(screen.getByText('Active')).toBeTruthy();
    });

    it('says what is missing for a user who never finished onboarding or used the app', async () => {
        userService.getUserDetails.mockResolvedValue({
            success: true,
            data: {
                ...details,
                lastActiveAt: null,
                onboarding: null,
                profile: null,
                activeDietPlan: null,
                referral: { usedCode: null, ownCodes: [] },
                subscription: { ...details.subscription, freeWeek: { startedAt: null, endsAt: null, active: false } },
                activity: { ...details.activity, meals: 0, water: 0, weights: 0, challenges: 0 },
            },
        });
        render(<UserDetailsBody userId="u1" statusBadge={null} />);

        expect(await screen.findByText('Onboarding not finished')).toBeTruthy();
        expect(screen.getByText('No sign-in or log recorded')).toBeTruthy();
        expect(screen.getByText('Not VIP · free week not started')).toBeTruthy();
        expect(screen.getByText('Nothing logged')).toBeTruthy();
        expect(screen.getByText('No referral code')).toBeTruthy();
    });

    it('shows the error when the details cannot load, and still shows the email and id', async () => {
        userService.getUserDetails.mockRejectedValue(new Error('Network down'));
        render(<UserDetailsBody userId="u1" email="ali@example.test" statusBadge={null} />);

        expect(await screen.findByText(/load this user/)).toBeTruthy();
        expect(screen.getByText('ali@example.test')).toBeTruthy();
        expect(screen.getByText('u1')).toBeTruthy();
    });
});
