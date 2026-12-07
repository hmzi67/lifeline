import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MEDITATION_TYPES, canonicalMeditationType } from './meditationTypes';

describe('canonicalMeditationType', () => {
    it("writes an older seed's spelling the list's way", () => {
        expect(canonicalMeditationType('breathing')).toBe('Breathing');
        expect(canonicalMeditationType('mindfulness')).toBe('Mindfulness');
        expect(canonicalMeditationType('stress_relief')).toBe('Stress Relief');
        expect(canonicalMeditationType('body_scan')).toBe('Body Scan');
        expect(canonicalMeditationType('  SLEEP ')).toBe('Sleep');
        expect(canonicalMeditationType('focus & productivity')).toBe('Focus & Productivity');
    });

    it('keeps a type the list does not have, trimmed', () => {
        expect(canonicalMeditationType('Evening  Body Scan ')).toBe('Evening Body Scan');
        expect(canonicalMeditationType('4-7-8 Breathing Technique')).toBe('4-7-8 Breathing Technique');
        expect(canonicalMeditationType('')).toBe('');
    });

    it('matches the list the data migration uses', () => {
        const sql = readFileSync(
            resolve(__dirname, '../../../api/prisma/migrations/20261207120000_meditation_type_names/migration.sql'),
            'utf8',
        );
        const values = sql.slice(sql.indexOf('(VALUES'), sql.indexOf(') AS t(name)'));
        const inMigration = [...values.matchAll(/\('([^']+)'\)/g)].map(m => m[1]);
        expect(inMigration).toEqual(MEDITATION_TYPES);
    });
});
