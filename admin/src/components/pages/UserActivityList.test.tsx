// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import UserActivityList from './UserActivityList';

const { userService } = vi.hoisted(() => ({ userService: { getUserActivity: vi.fn() } }));
vi.mock('@/services/userService', () => ({ userService }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('UserActivityList', () => {
    it('lists the entries grouped by day, with their details', async () => {
        userService.getUserActivity.mockResolvedValue({
            success: true,
            data: {
                days: 30,
                items: [
                    { kind: 'meal', at: '2026-12-06T12:00:00.000Z', title: 'Plan meal: Aloo paratha', detail: 'Breakfast · 420 kcal' },
                    { kind: 'sleep', at: '2026-12-06T00:00:00.000Z', title: 'Sleep: 7h 30m', detail: 'Good' },
                    { kind: 'weight', at: '2026-12-04T12:00:00.000Z', title: 'Weigh-in: 78.5 kg', detail: null },
                ],
            },
        });
        render(<UserActivityList userId="u1" />);

        expect(await screen.findByText('Plan meal: Aloo paratha')).toBeTruthy();
        expect(userService.getUserActivity).toHaveBeenCalledWith('u1');
        expect(screen.getByText('3 entries in the last 30 days')).toBeTruthy();
        expect(screen.getByText('Breakfast · 420 kcal')).toBeTruthy();
        expect(screen.getByText('Sun, Dec 6, 2026')).toBeTruthy();
        expect(screen.getByText('Fri, Dec 4, 2026')).toBeTruthy();
        expect(screen.getByText('Weigh-in: 78.5 kg')).toBeTruthy();
    });

    it('says so when nothing was logged', async () => {
        userService.getUserActivity.mockResolvedValue({ success: true, data: { days: 30, items: [] } });
        render(<UserActivityList userId="u1" />);
        expect(await screen.findByText('Nothing logged in the last 30 days.')).toBeTruthy();
    });

    it('shows the error when the activity cannot load', async () => {
        userService.getUserActivity.mockRejectedValue(new Error('Network down'));
        render(<UserActivityList userId="u1" />);
        expect(await screen.findByText(/load this user/)).toBeTruthy();
    });
});
