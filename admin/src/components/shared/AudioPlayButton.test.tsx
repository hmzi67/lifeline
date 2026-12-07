// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AudioPlayButton } from './AudioPlayButton';

// jsdom has no media playback: play/pause flip `paused` and fire the events a browser would.
let paused = true;
beforeEach(() => {
    paused = true;
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused);
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockImplementation(() => 4);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
        paused = false;
        this.dispatchEvent(new Event('play'));
        return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
        paused = true;
        this.dispatchEvent(new Event('pause'));
    });
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

const rows = () => render(
    <div>
        <div data-testid="a"><AudioPlayButton url="https://makelifeline.com/uploads/audio/a.mp3" /></div>
        <div data-testid="b"><AudioPlayButton url="https://makelifeline.com/uploads/audio/b.mp3" /></div>
        <div data-testid="none"><AudioPlayButton url={null} /></div>
    </div>,
);

describe('AudioPlayButton', () => {
    it('plays in the page instead of opening the file, one item at a time', async () => {
        rows();
        expect(screen.queryByRole('link')).toBeNull();
        expect(within(screen.getByTestId('none')).getByText('-')).toBeTruthy();

        await act(async () => { fireEvent.click(within(screen.getByTestId('a')).getByRole('button', { name: 'Play' })); });
        expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
        expect(within(screen.getByTestId('a')).getByRole('button', { name: 'Pause' })).toBeTruthy();
        expect(within(screen.getByTestId('b')).getByRole('button', { name: 'Play' })).toBeTruthy();

        // Starting the other item switches the shared player over to it.
        await act(async () => { fireEvent.click(within(screen.getByTestId('b')).getByRole('button', { name: 'Play' })); });
        expect((HTMLMediaElement.prototype.play as any).mock.contexts.at(-1).src).toBe('https://makelifeline.com/uploads/audio/b.mp3');
        expect(within(screen.getByTestId('a')).getByRole('button', { name: 'Play' })).toBeTruthy();
        expect(within(screen.getByTestId('b')).getByRole('button', { name: 'Pause' })).toBeTruthy();

        await act(async () => { fireEvent.click(within(screen.getByTestId('b')).getByRole('button', { name: 'Pause' })); });
        expect(within(screen.getByTestId('b')).getByRole('button', { name: 'Play' })).toBeTruthy();
    });

    it('says so when the file cannot be played', async () => {
        rows();
        await act(async () => { fireEvent.click(within(screen.getByTestId('a')).getByRole('button', { name: 'Play' })); });
        const audio = (HTMLMediaElement.prototype.play as any).mock.contexts.at(-1) as HTMLMediaElement;
        await act(async () => { audio.dispatchEvent(new Event('error')); });
        expect(within(screen.getByTestId('a')).getByText("Can't play this file")).toBeTruthy();
        expect(within(screen.getByTestId('b')).queryByText("Can't play this file")).toBeNull();
    });

    it('stops the sound when the list closes', async () => {
        const { unmount } = rows();
        await act(async () => { fireEvent.click(within(screen.getByTestId('a')).getByRole('button', { name: 'Play' })); });
        unmount();
        expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    });
});
