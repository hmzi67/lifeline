import { useEffect, useState } from 'react';
import { Pause, Play, Volume2 } from 'lucide-react';

/*
 * Plays an item's audio inside the admin page. Opening the file's link in its own tab does not
 * work: uploads are served with a "sandbox" Content-Security-Policy, and Chrome then refuses to
 * play an audio file opened on its own (the player stays at 0:00). One player is shared, so
 * starting one item stops the one before it.
 */

let shared: HTMLAudioElement | null = null;
let current: string | null = null;
const listeners = new Set<(event: string) => void>();
const notify = (event = 'change') => listeners.forEach(fn => fn(event));

const player = () => {
    if (!shared) {
        shared = new Audio();
        shared.preload = 'none';
        for (const event of ['play', 'pause', 'ended', 'error', 'waiting', 'playing']) {
            shared.addEventListener(event, () => notify(event));
        }
    }
    return shared;
};

/** Stops whatever is playing (used when a list page closes). */
export const stopAdminAudio = () => {
    if (shared && !shared.paused) shared.pause();
};

interface AudioPlayButtonProps {
    url?: string | null;
}

export function AudioPlayButton({ url }: AudioPlayButtonProps) {
    const [, rerender] = useState(0);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const update = (event: string) => {
            if (event === 'error' && current === url) setFailed(true);
            rerender(n => n + 1);
        };
        listeners.add(update);
        return () => {
            listeners.delete(update);
            // Leaving the page stops the sound it started.
            if (current === url) stopAdminAudio();
        };
    }, [url]);

    if (!url) return <span className="text-sm text-gray-400">-</span>;

    const audio = shared;
    const isThis = current === url && !!audio;
    const playing = isThis && !audio!.paused && !audio!.ended;
    const loading = playing && audio!.readyState < 3;

    const toggle = () => {
        const a = player();
        if (playing) {
            a.pause();
            return;
        }
        setFailed(false);
        if (current !== url) {
            current = url;
            a.src = url;
        }
        a.play().catch((err: unknown) => {
            // A pause that interrupts loading rejects with AbortError; anything else did not play.
            notify((err as { name?: string })?.name === 'AbortError' ? 'change' : 'error');
        });
        notify();
    };

    return (
        <div className="flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-gray-400" />
            <button
                type="button"
                onClick={toggle}
                aria-label={playing ? 'Pause' : 'Play'}
                className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-700 hover:underline"
            >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {loading ? 'Loading…' : playing ? 'Pause' : 'Play'}
            </button>
            {failed && <span className="text-xs text-red-500">{"Can't play this file"}</span>}
        </div>
    );
}
