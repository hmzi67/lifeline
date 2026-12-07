import { describe, expect, it } from 'vitest';
import {
    type ExistingItem, type PickedFile,
    groupFiles, matchGroups, meditationTypeFor, minutesFromSeconds, normalizeTitle, saveRequest, titleFromFileName, uploadTypeFor,
} from './bulkMedia';

const file = (name: string, size = 1000, type = '') => new File([new Uint8Array(size)], name, { type });
/** A path inside the picked folder, as the folder picker gives it. */
const at = (path: string, size?: number): PickedFile => {
    const parts = path.split('/');
    return { file: file(parts[parts.length - 1], size), folders: parts.slice(0, -1) };
};

// The layout of the client's export (LifeLine/Meditation, Sleep Sounds, Sleep Stories), trimmed.
const EXPORT = [
    'LifeLine/Meditation/4-7-8 Breathing Technique/1/4-7-8 Breathing Technique 1.mp3',
    'LifeLine/Meditation/4-7-8 Breathing Technique/1/4-7-8 Breathing Technique 1.png',
    'LifeLine/Meditation/4-7-8 Breathing Technique/2/4-7-8 Breathing Technique 2.mp4',
    'LifeLine/Meditation/4-7-8 Breathing Technique/2/ElevenLabs_2026-11-24T11_54_32_Wren - Warm.mp3',
    'LifeLine/Meditation/Body Scan Meditation/ Release Physical Tension/ Release Physical Tension.jpg',
    'LifeLine/Meditation/Body Scan Meditation/ Release Physical Tension/ Release Physical Tension.mp3',
    'LifeLine/Meditation/Deep Sleep Relaxation/ Drift Into Deep Sleep/deep_sleep_relaxation_1.jpg',
    'LifeLine/Meditation/Deep Sleep Relaxation/ Drift Into Deep Sleep/ElevenLabs_2026-11-25T08_15_02_Ava.mp3',
    'LifeLine/Meditation/Evening Gratitude/A Moment of Gratitude/A Moment of Gratitude .jpg.png',
    'LifeLine/Meditation/Evening Gratitude/A Moment of Gratitude/A Moment of Gratitude .mp3.mp3',
    'LifeLine/Meditation/sleep breathing/Sleepy Breathing .jpg.mp3',
    'LifeLine/Meditation/sleep breathing/Sleepy Breathing .jpg.png',
    'LifeLine/Meditation/Stress Release Pause/Stress Release Pause .mp3.mp3',
    'LifeLine/Meditation/Stress Release Pause/Stress Release Pause.png',
    'LifeLine/Sleep Sounds/Brown Noise Calm/Brown Noise Calm.MP3',
    'LifeLine/Sleep Sounds/Brown Noise Calm/Brown Noise Calm.png',
    'LifeLine/Sleep Stories/Desert Stars at Midnight/Desert Stars at Midnight(1).MP3',
    'LifeLine/Sleep Stories/Desert Stars at Midnight/Screenshot_9.png',
    'LifeLine/Sleep Stories/Ocean Lanterns/Ocean Lanterns.MP3',
    'LifeLine/Sleep Stories/Ocean Lanterns/Screenshot_7.png',
    'LifeLine/Sleep Stories/desktop.ini',
].map(path => at(path));

const existing = (title: string, id = title): ExistingItem => ({ id, title, image: null, audio: null });

describe('titles from names', () => {
    it('normalises case, punctuation and spacing', () => {
        expect(normalizeTitle('  Be Present, Begin Again ')).toBe('be present begin again');
        expect(normalizeTitle('Rain & Thunder')).toBe('rain and thunder');
        expect(normalizeTitle('Café Calm')).toBe('cafe calm');
        // Other scripts are kept, so their titles don't all read as one.
        expect(normalizeTitle('雨の音 (Rain)')).toBe('雨の音 rain');
        expect(normalizeTitle('雨の音')).not.toBe(normalizeTitle('風の音'));
        expect(normalizeTitle('Sueño Profundo')).toBe('sueno profundo');
    });

    it('strips every media extension and copy markers from file names', () => {
        expect(titleFromFileName('A Moment of Gratitude .jpg.png')).toBe('A Moment of Gratitude');
        expect(titleFromFileName('Prepare Your Body for Rest .mp3.mp3')).toBe('Prepare Your Body for Rest');
        expect(titleFromFileName('Desert Stars at Midnight(1).MP3')).toBe('Desert Stars at Midnight');
        expect(titleFromFileName('deep_sleep_relaxation_1.jpg')).toBe('deep sleep relaxation 1');
    });

    it('sends the type the extension says, whatever the browser guessed', () => {
        expect(uploadTypeFor(file('Brown Noise Calm.MP3'))).toBe('audio/mpeg');
        expect(uploadTypeFor(file('x .jpg.png', 10, 'image/jpeg'))).toBe('image/png');
        expect(uploadTypeFor(file('cover.JPG'))).toBe('image/jpeg');
    });
});

describe('groupFiles', () => {
    it('makes one meditation per folder from the export and leaves the other sections out', () => {
        const { groups, ignored } = groupFiles(EXPORT, 'meditation');
        expect(groups.map(g => [g.title, g.parent, g.image?.name ?? null, g.audio?.name ?? null])).toEqual([
            ['4-7-8 Breathing Technique 1', '4-7-8 Breathing Technique', '4-7-8 Breathing Technique 1.png', '4-7-8 Breathing Technique 1.mp3'],
            ['4-7-8 Breathing Technique 2', '4-7-8 Breathing Technique', null, 'ElevenLabs_2026-11-24T11_54_32_Wren - Warm.mp3'],
            ['Release Physical Tension', 'Body Scan Meditation', ' Release Physical Tension.jpg', ' Release Physical Tension.mp3'],
            ['Drift Into Deep Sleep', 'Deep Sleep Relaxation', 'deep_sleep_relaxation_1.jpg', 'ElevenLabs_2026-11-25T08_15_02_Ava.mp3'],
            ['A Moment of Gratitude', 'Evening Gratitude', 'A Moment of Gratitude .jpg.png', 'A Moment of Gratitude .mp3.mp3'],
            ['Sleepy Breathing', null, 'Sleepy Breathing .jpg.png', 'Sleepy Breathing .jpg.mp3'],
            ['Stress Release Pause', null, 'Stress Release Pause.png', 'Stress Release Pause .mp3.mp3'],
        ]);
        // The folder name stays a way to find an existing item when the files gave the title.
        expect(groups.find(g => g.title === 'Sleepy Breathing')?.altTitles).toEqual(['sleep breathing']);
        expect(ignored).toEqual([
            { path: 'LifeLine/Meditation/4-7-8 Breathing Technique/2/4-7-8 Breathing Technique 2.mp4', reason: 'Video files are not used for these items' },
            { path: '6 files', reason: "In another section's folder, not Meditations" },
        ]);
    });

    it('takes sleep stories from their folder names when the files are named otherwise', () => {
        const { groups } = groupFiles(EXPORT, 'sleep-story');
        expect(groups.map(g => [g.title, g.image?.name, g.audio?.name])).toEqual([
            ['Desert Stars at Midnight', 'Screenshot_9.png', 'Desert Stars at Midnight(1).MP3'],
            ['Ocean Lanterns', 'Screenshot_7.png', 'Ocean Lanterns.MP3'],
        ]);
    });

    it('pairs loose files by name, and a folder holding several items too', () => {
        const loose = ['Soft Rain.mp3', 'Soft Rain.png', 'Ocean Tide.MP3', 'Ocean Tide.jpg', 'Ocean Tide (1).jpg', 'notes.txt'].map(name => ({ file: file(name), folders: [] }));
        const { groups, ignored } = groupFiles(loose, 'sleep-sound');
        expect(groups.map(g => [g.title, g.image?.name, g.audio?.name])).toEqual([
            ['Ocean Tide', 'Ocean Tide.jpg', 'Ocean Tide.MP3'],
            ['Soft Rain', 'Soft Rain.png', 'Soft Rain.mp3'],
        ]);
        expect(ignored).toEqual([
            { path: 'notes.txt', reason: 'Not a picture or audio file' },
            { path: 'Ocean Tide (1).jpg', reason: 'Another file already has this name' },
        ]);

        const inOneFolder = groupFiles(loose.map(p => ({ ...p, folders: ['Sleep Sounds'] })), 'sleep-sound');
        expect(inOneFolder.groups.map(g => g.title)).toEqual(['Ocean Tide', 'Soft Rain']);
    });

    it('leaves out files over 100 MB and empty files', () => {
        const { groups, ignored } = groupFiles([at('Sleep Sounds/Big/Big.mp3', 100 * 1024 * 1024 + 1), at('Sleep Sounds/Big/Big.png', 0)], 'sleep-sound');
        expect(groups).toEqual([]);
        expect(ignored.map(i => i.reason)).toEqual(['Larger than 100 MB', 'The file is empty']);
    });
});

describe('matchGroups', () => {
    const { groups } = groupFiles(EXPORT, 'meditation');

    it('updates items with the same name, adds the rest, and needs audio for a new item', () => {
        const rows = matchGroups(groups, [existing('stress release pause', 'm1'), existing('Sleep Breathing', 'm2')], 'meditation');
        const status = Object.fromEntries(rows.map(r => [r.title, r.status.state === 'update' ? `update ${r.status.item.id}` : r.status.state]));
        expect(status).toEqual({
            '4-7-8 Breathing Technique 1': 'create',
            '4-7-8 Breathing Technique 2': 'create',
            'Release Physical Tension': 'create',
            'Drift Into Deep Sleep': 'create',
            'A Moment of Gratitude': 'create',
            'Sleepy Breathing': 'update m2',
            'Stress Release Pause': 'update m1',
        });

        const pictureOnly = matchGroups([{ ...groups[0], audio: null }], [], 'meditation');
        expect(pictureOnly[0].status).toEqual({ state: 'blocked', reason: 'No audio file, and a new meditation needs one' });
    });

    it('refuses ambiguous names, empty or too-long titles, and two rows for one item', () => {
        const [first, second] = groups;
        expect(matchGroups([first], [existing(first.title, 'a'), existing(first.title, 'b')], 'meditation')[0].status.state).toBe('blocked');
        expect(matchGroups([{ ...first, title: ' ,, ' }], [], 'meditation')[0].status).toEqual({ state: 'blocked', reason: 'Give it a title' });
        expect(matchGroups([{ ...first, title: 'x'.repeat(101) }], [], 'meditation')[0].status.state).toBe('blocked');
        expect(matchGroups([{ ...first, title: 'x'.repeat(101) }], [], 'sleep-story')[0].status.state).toBe('create');

        const twice = matchGroups([first, { ...second, title: first.title.toUpperCase() }], [], 'meditation');
        expect(twice.map(r => r.status.state)).toEqual(['create', 'blocked']);
    });
});

describe('saveRequest', () => {
    const input = { title: ' Ocean Lanterns ', imageUrl: 'http://api/uploads/image/a.png', audioUrl: 'http://api/uploads/audio/a.mp3', durationMinutes: 4, meditationType: 'Sleep' };

    it('creates new items with the title, files and length', () => {
        expect(saveRequest('meditation', { state: 'create' }, input)).toEqual({
            method: 'post', url: '/meditations',
            body: { name: 'Ocean Lanterns', type: 'Sleep', image: input.imageUrl, soundUrl: input.audioUrl, durationMinutes: 4 },
        });
        expect(saveRequest('sleep-story', { state: 'create' }, input).body).toEqual({
            title: 'Ocean Lanterns', isActive: true, image: input.imageUrl, audioUrl: input.audioUrl, duration: 4,
        });
        // An empty duration means a sleep sound loops.
        expect(saveRequest('sleep-sound', { state: 'create' }, input).body).toEqual({
            name: 'Ocean Lanterns', isActive: true, image: input.imageUrl, soundUrl: input.audioUrl,
        });
    });

    it('gives an existing item only its new files', () => {
        const update = { state: 'update' as const, item: existing('Ocean Lanterns', 's1') };
        expect(saveRequest('sleep-story', update, { ...input, audioUrl: null })).toEqual({
            method: 'put', url: '/sleep-stories/s1', body: { image: input.imageUrl },
        });
        expect(saveRequest('sleep-sound', update, input)).toEqual({
            method: 'put', url: '/sleep-sounds/s1', body: { image: input.imageUrl, soundUrl: input.audioUrl },
        });
    });

    it('gives a new meditation its group folder as its type, or the picked one without a group', () => {
        const { groups } = groupFiles(EXPORT, 'meditation');
        const types = Object.fromEntries(groups.map(g => [g.title, meditationTypeFor(g, 'Guided')]));
        expect(types).toMatchObject({
            '4-7-8 Breathing Technique 2': '4-7-8 Breathing Technique',
            'Release Physical Tension': 'Body Scan Meditation',
            'A Moment of Gratitude': 'Evening Gratitude',
            'Sleepy Breathing': 'Guided',
            'Stress Release Pause': 'Guided',
        });
        expect(meditationTypeFor({ parent: '  Morning   Mindfulness ' }, 'Guided')).toBe('Morning Mindfulness');
        // A group folder named like a listed type takes the list's spelling.
        expect(meditationTypeFor({ parent: 'breathing' }, 'Guided')).toBe('Breathing');
        expect(meditationTypeFor({ parent: 'stress_relief' }, 'Guided')).toBe('Stress Relief');
        // The type column holds 50 characters.
        expect(meditationTypeFor({ parent: 'x'.repeat(51) }, 'Guided')).toBe('Guided');
        expect(meditationTypeFor({ parent: 'x'.repeat(50) }, 'Guided')).toBe('x'.repeat(50));
    });

    it('rounds audio lengths to whole minutes the API accepts', () => {
        expect(minutesFromSeconds(56)).toBe(1);
        expect(minutesFromSeconds(20)).toBe(1);
        expect(minutesFromSeconds(151)).toBe(3);
        expect(minutesFromSeconds(99999)).toBe(600);
        expect(minutesFromSeconds(NaN)).toBeNull();
        expect(minutesFromSeconds(null)).toBeNull();
    });
});
