// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MeditationEditor from './MeditationEditor';

const { api } = vi.hoisted(() => ({ api: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/axios', () => ({ default: api }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('MeditationEditor', () => {
    it("keeps a type that isn't in the list, such as a bulk upload's group folder", async () => {
        api.get.mockResolvedValue({ data: { success: true, data: {
            id: 'm1', name: 'Let Go of the Day', type: 'Evening Body Scan', description: '',
            image: 'http://localhost:3000/uploads/image/a.png', soundUrl: 'http://localhost:3000/uploads/audio/a.mp3', duration: 1,
        } } });
        api.put.mockResolvedValue({ data: { success: true } });
        const onSave = vi.fn();
        const { container } = render(<MeditationEditor meditationId="m1" onSave={onSave} />);

        const select = await waitFor(() => {
            const found = container.querySelector('select') as HTMLSelectElement;
            expect(found.value).toBe('Evening Body Scan');
            return found;
        });
        expect([...select.options].map(o => o.value)).toContain('Guided');

        fireEvent.submit(container.querySelector('form')!);
        await waitFor(() => expect(onSave).toHaveBeenCalled());
        expect(api.put).toHaveBeenCalledWith('/meditations/m1', expect.objectContaining({ type: 'Evening Body Scan' }));
        expect(screen.queryByText('Type is required')).toBeNull();
    });

    it("shows an older seed's spelling as the list's one, and saves it that way", async () => {
        api.get.mockResolvedValue({ data: { success: true, data: {
            id: 'm2', name: 'Stress Release Pause', type: 'stress_relief', description: '',
            image: '', soundUrl: 'http://localhost:3000/uploads/audio/b.mp3', duration: 5,
        } } });
        api.put.mockResolvedValue({ data: { success: true } });
        const onSave = vi.fn();
        const { container } = render(<MeditationEditor meditationId="m2" onSave={onSave} />);

        const select = await waitFor(() => {
            const found = container.querySelector('select') as HTMLSelectElement;
            expect(found.value).toBe('Stress Relief');
            return found;
        });
        // No second, lower-case "stress_relief" option beside the listed one.
        expect([...select.options].filter(o => o.value.toLowerCase().replace('_', ' ') === 'stress relief')).toHaveLength(1);

        fireEvent.submit(container.querySelector('form')!);
        await waitFor(() => expect(onSave).toHaveBeenCalled());
        expect(api.put).toHaveBeenCalledWith('/meditations/m2', expect.objectContaining({ type: 'Stress Relief' }));
    });
});
