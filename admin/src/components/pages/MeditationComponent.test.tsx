// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import MeditationComponent from './MeditationComponent';
import { useBulkUploadStore } from '@/store/useBulkUploadStore';

const { api } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/axios', () => ({ default: api }));

beforeEach(() => {
    vi.clearAllMocks();
    useBulkUploadStore.setState({ run: null, viewing: null, openRequest: null });
    api.get.mockResolvedValue({ data: { success: true, data: [
        { id: 'm1', name: 'Let Go of the Day', type: 'Evening Body Scan', soundUrl: 'https://makelifeline.com/uploads/audio/a.mp3' },
    ], total: 1 } });
});
afterEach(cleanup);

describe('Meditation list', () => {
    it("plays audio in the page instead of linking to the file", async () => {
        render(<MeditationComponent />);
        const row = (await screen.findByText('Let Go of the Day')).closest('tr')!;
        expect(within(row).getByRole('button', { name: 'Play' })).toBeTruthy();
        expect(within(row).queryByRole('link')).toBeNull();
    });

    it("opens the Bulk Upload page when the progress card's View details asks for it", async () => {
        render(<MeditationComponent />);
        await screen.findByText('Let Go of the Day');
        await act(async () => { useBulkUploadStore.getState().requestOpen('meditation'); });
        expect(await screen.findByText('Bulk Upload Meditations')).toBeTruthy();
        expect(useBulkUploadStore.getState().openRequest).toBeNull();
        expect(useBulkUploadStore.getState().viewing).toBe('meditation');
    });
});
