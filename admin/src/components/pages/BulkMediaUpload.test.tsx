// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import BulkMediaUpload from './BulkMediaUpload';

const { api, uploadFile } = vi.hoisted(() => ({
    api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
    uploadFile: vi.fn(),
}));
vi.mock('@/lib/axios', () => ({ default: api }));
vi.mock('@/services/crudService', () => ({
    uploadFile,
    handleApiError: (error: any) => error?.response?.data?.message ?? error?.message ?? 'Failed',
}));

/** A file as the folder picker hands it over, with its path inside the picked folder. */
const picked = (path: string) => {
    const name = path.split('/').pop()!;
    const file = new File([new Uint8Array(2048)], name);
    Object.defineProperty(file, 'webkitRelativePath', { value: path });
    return file;
};

const pickFolder = (paths: string[]) =>
    fireEvent.change(screen.getByTestId('bulk-folder-input'), { target: { files: paths.map(picked) } });

const SLEEP_STORIES = [
    'Sleep Stories/Ocean Lanterns/Ocean Lanterns.MP3',
    'Sleep Stories/Ocean Lanterns/Screenshot_7.png',
    'Sleep Stories/Moon Harbour/Moon Harbour.mp3',
    'Sleep Stories/Moon Harbour/cover.jpg',
    'Sleep Stories/Only A Picture/pic.png',
    'Sleep Stories/Clip/clip.mp4',
];

const rowFor = (title: string) =>
    screen.getAllByTestId('bulk-row').find(row => (within(row).queryByDisplayValue(title) ?? within(row).queryByText(title)))!;

beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({ data: { success: true, data: [{ id: 's1', title: 'Ocean Lanterns', image: 'https://x/old.png', audioUrl: 'https://example.com/a.mp3' }], total: 1 } });
    api.post.mockResolvedValue({ data: { success: true } });
    api.put.mockResolvedValue({ data: { success: true } });
    uploadFile.mockImplementation(async (file: File, _endpoint: string, onProgress?: (f: number) => void) => {
        onProgress?.(0.5);
        onProgress?.(1);
        return `http://localhost:3000/uploads/${file.type.startsWith('audio') ? 'audio' : 'image'}/${file.name}`;
    });
});
afterEach(cleanup);

describe('BulkMediaUpload', () => {
    it('previews the matches, then uploads every file and saves each story', async () => {
        const onDone = vi.fn();
        render(<BulkMediaUpload kind="sleep-story" onDone={onDone} readDuration={async () => 151} />);
        await screen.findByTestId('bulk-folder-input');
        expect(api.get).toHaveBeenCalledWith('/sleep-stories', { params: { limit: 100, offset: 0 } });

        pickFolder(SLEEP_STORIES);

        expect(screen.getByTestId('bulk-summary').textContent).toBe('1 to update, 1 new, 1 left out, 1 file not used');
        expect(within(rowFor('Ocean Lanterns')).getByText('Update')).toBeTruthy();
        expect(within(rowFor('Moon Harbour')).getByText('Add new')).toBeTruthy();
        expect(within(rowFor('Only A Picture')).getByText('No audio file, and a new sleep story needs one')).toBeTruthy();
        expect(screen.getByText('Sleep Stories/Clip/clip.mp4')).toBeTruthy();
        // Nothing is sent before the admin presses Upload.
        expect(uploadFile).not.toHaveBeenCalled();
        await waitFor(() => expect(within(rowFor('Moon Harbour')).getByText(/2:31/)).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: /Upload 2 sleep stories/ }));

        await waitFor(() => expect(screen.getByTestId('bulk-result').textContent).toBe('2 of 2 saved.'));
        expect(uploadFile.mock.calls.map(([file]: [File]) => [file.name, file.type])).toEqual([
            ['cover.jpg', 'image/jpeg'],
            ['Moon Harbour.mp3', 'audio/mpeg'],
            ['Screenshot_7.png', 'image/png'],
            ['Ocean Lanterns.MP3', 'audio/mpeg'],
        ]);
        expect(api.post).toHaveBeenCalledWith('/sleep-stories', {
            title: 'Moon Harbour', isActive: true, duration: 3,
            image: 'http://localhost:3000/uploads/image/cover.jpg',
            audioUrl: 'http://localhost:3000/uploads/audio/Moon Harbour.mp3',
        });
        expect(api.put).toHaveBeenCalledWith('/sleep-stories/s1', {
            duration: 3,
            image: 'http://localhost:3000/uploads/image/Screenshot_7.png',
            audioUrl: 'http://localhost:3000/uploads/audio/Ocean Lanterns.MP3',
        });
        expect(within(rowFor('Moon Harbour')).getByText('Created')).toBeTruthy();
        expect(within(rowFor('Ocean Lanterns')).getByText('Updated')).toBeTruthy();
        expect(within(rowFor('Ocean Lanterns')).getAllByText('Uploaded')).toHaveLength(2);

        // The page's back button and the one beside the result both go back to the list.
        const backButtons = screen.getAllByRole('button', { name: 'Back to Sleep Stories' });
        expect(backButtons).toHaveLength(2);
        fireEvent.click(backButtons[1]);
        expect(onDone).toHaveBeenCalled();
    });

    it('lets the admin rename or untick an item before uploading', async () => {
        render(<BulkMediaUpload kind="sleep-story" onDone={vi.fn()} readDuration={async () => null} />);
        await screen.findByTestId('bulk-folder-input');
        pickFolder(SLEEP_STORIES.slice(0, 4));

        // Renamed to an existing title, the row would update that story, as the Ocean Lanterns row
        // below it does: only the first of the two may go.
        fireEvent.change(within(rowFor('Moon Harbour')).getByLabelText('Title'), { target: { value: 'ocean lanterns' } });
        expect(within(rowFor('ocean lanterns')).getByText('Update')).toBeTruthy();
        expect(within(rowFor('Ocean Lanterns')).getByText('Same item as "ocean lanterns" above')).toBeTruthy();
        fireEvent.change(within(rowFor('ocean lanterns')).getByLabelText('Title'), { target: { value: 'Harbour Lights' } });

        fireEvent.click(within(rowFor('Ocean Lanterns')).getByRole('checkbox'));
        fireEvent.click(screen.getByRole('button', { name: /Upload 1 sleep story/ }));

        await waitFor(() => expect(screen.getByTestId('bulk-result').textContent).toBe('1 of 1 saved.'));
        expect(api.put).not.toHaveBeenCalled();
        expect(api.post).toHaveBeenCalledWith('/sleep-stories', expect.objectContaining({ title: 'Harbour Lights' }));
        expect(api.post.mock.calls[0][1]).not.toHaveProperty('duration');
    });

    it('shows a failed file, saves nothing for that item, and retries without re-sending what uploaded', async () => {
        uploadFile.mockImplementation(async (file: File) => {
            if (file.name === 'Moon Harbour.mp3') throw { response: { data: { message: 'File content does not match its type' } } };
            return `http://localhost:3000/uploads/x/${file.name}`;
        });
        render(<BulkMediaUpload kind="sleep-story" onDone={vi.fn()} readDuration={async () => null} />);
        await screen.findByTestId('bulk-folder-input');
        pickFolder(SLEEP_STORIES.slice(2, 4));
        fireEvent.click(screen.getByRole('button', { name: /Upload 1 sleep story/ }));

        await waitFor(() => expect(screen.getByTestId('bulk-result').textContent).toBe('0 of 1 saved, 1 failed.'));
        expect(screen.getByText('Upload failed: File content does not match its type')).toBeTruthy();
        expect(screen.getByText('Not saved: a file did not upload')).toBeTruthy();
        expect(api.post).not.toHaveBeenCalled();

        uploadFile.mockClear();
        uploadFile.mockResolvedValue('http://localhost:3000/uploads/audio/fixed.mp3');
        fireEvent.click(screen.getByRole('button', { name: /Retry failed/ }));

        await waitFor(() => expect(screen.getByTestId('bulk-result').textContent).toBe('1 of 1 saved.'));
        expect(uploadFile.mock.calls.map(([file]: [File]) => file.name)).toEqual(['Moon Harbour.mp3']);
        expect(api.post).toHaveBeenCalledWith('/sleep-stories', expect.objectContaining({
            image: 'http://localhost:3000/uploads/x/cover.jpg',
            audioUrl: 'http://localhost:3000/uploads/audio/fixed.mp3',
        }));
    });

    it('types new meditations by their group folder, asks only for the rest, and reads every page of existing ones', async () => {
        api.get
            .mockResolvedValueOnce({ data: { data: Array.from({ length: 100 }, (_, i) => ({ id: `m${i}`, name: `Old ${i}` })), total: 101 } })
            .mockResolvedValueOnce({ data: { data: [{ id: 'm100', name: 'Stress Release Pause' }], total: 101 } });
        render(<BulkMediaUpload kind="meditation" onDone={vi.fn()} readDuration={async () => 56} />);
        await screen.findByTestId('bulk-folder-input');
        expect(api.get).toHaveBeenLastCalledWith('/meditations', { params: { limit: 100, offset: 100 } });

        // Only grouped new tracks and an update: nothing to ask.
        pickFolder([
            'Meditation/Stress Release Pause/Stress Release Pause .mp3.mp3',
            'Meditation/Stress Release Pause/Stress Release Pause.png',
            'Meditation/Focus Reset/Return to the Present/Return to the Present .mp3.mp3',
            'Meditation/Focus Reset/Return to the Present/Return to the Present .jpg.png',
        ]);
        expect(screen.getByText('in Focus Reset')).toBeTruthy();
        expect(within(rowFor('Return to the Present')).getByText('Type: Focus Reset')).toBeTruthy();
        expect(screen.queryByLabelText(/Type for new meditations/)).toBeNull();

        // A new track without a group folder takes the type picked on the page.
        pickFolder([
            'Meditation/Stress Release Pause/Stress Release Pause .mp3.mp3',
            'Meditation/Stress Release Pause/Stress Release Pause.png',
            'Meditation/Focus Reset/Return to the Present/Return to the Present .mp3.mp3',
            'Meditation/Focus Reset/Return to the Present/Return to the Present .jpg.png',
            'Meditation/sleep breathing/Sleepy Breathing .jpg.mp3',
            'Meditation/sleep breathing/Sleepy Breathing .jpg.png',
        ]);
        expect(within(rowFor('Sleepy Breathing')).getByText('Type: Guided')).toBeTruthy();
        fireEvent.change(screen.getByLabelText(/Type for new meditations without a group folder/), { target: { value: 'Mindfulness' } });
        expect(within(rowFor('Sleepy Breathing')).getByText('Type: Mindfulness')).toBeTruthy();
        await waitFor(() => expect(within(rowFor('Return to the Present')).getByText(/0:56/)).toBeTruthy());
        fireEvent.click(screen.getByRole('button', { name: /Upload 3 meditations/ }));

        await waitFor(() => expect(screen.getByTestId('bulk-result').textContent).toBe('3 of 3 saved.'));
        // An existing meditation keeps its type.
        expect(api.put).toHaveBeenCalledWith('/meditations/m100', expect.not.objectContaining({ type: expect.anything() }));
        expect(api.put).toHaveBeenCalledWith('/meditations/m100', expect.objectContaining({ durationMinutes: 1 }));
        expect(api.post).toHaveBeenCalledWith('/meditations', expect.objectContaining({
            name: 'Return to the Present', type: 'Focus Reset', durationMinutes: 1,
        }));
        expect(api.post).toHaveBeenCalledWith('/meditations', expect.objectContaining({
            name: 'Sleepy Breathing', type: 'Mindfulness',
        }));
    });
});
