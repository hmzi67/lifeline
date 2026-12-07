/** Types offered when an admin creates a meditation (editor and bulk upload). */
export const MEDITATION_TYPES = [
    'Guided',
    'Breathing',
    'Mindfulness',
    'Sleep',
    'Body Scan',
    'Visualization',
    'Mantra',
    'Walking',
    'Loving-Kindness',
    'Yoga Nidra',
    'Chakra',
    'Zen',
    'Transcendental',
    'Progressive Relaxation',
    'Sound Bath',
    'Gratitude',
    'Focus & Productivity',
    'Anxiety Relief',
    'Stress Relief',
    'Morning Energy',
    'Other',
];

const typeKey = (type: string) => type.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * A type written the list's way: "breathing" and "stress_relief" (as older seeds wrote them) become
 * "Breathing" and "Stress Relief", so one type never shows as two. Anything else is kept, trimmed.
 * The migration 20261207120000_meditation_type_names does the same to rows already saved.
 */
export function canonicalMeditationType(type: string): string {
    const key = typeKey(type);
    return MEDITATION_TYPES.find(listed => typeKey(listed) === key) ?? type.replace(/\s+/g, ' ').trim();
}
