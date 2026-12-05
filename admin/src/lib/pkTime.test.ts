import { describe, expect, it } from 'vitest';
import { formatPkDate, formatPkDateTime, formatPkTime, formatPkWindow, isoToPk, isWithinWindow, pkToIso } from './pkTime';

describe('pkToIso', () => {
    it('reads the date and time as Pakistan time (UTC+5)', () => {
        expect(pkToIso('2026-12-10', '13:00')).toBe('2026-12-10T08:00:00.000Z');
        expect(pkToIso('2026-12-10', '15:00')).toBe('2026-12-10T10:00:00.000Z');
    });

    it('lands on the previous UTC day for early-morning times', () => {
        expect(pkToIso('2026-12-10', '02:30')).toBe('2026-12-09T21:30:00.000Z');
    });

    it('rejects an empty or broken date', () => {
        expect(() => pkToIso('', '13:00')).toThrow();
        expect(() => pkToIso('2026-12-10', '')).toThrow();
    });
});

describe('isoToPk', () => {
    it('gives back the Pakistan date and time the admin picked', () => {
        expect(isoToPk('2026-12-10T08:00:00.000Z')).toEqual({ date: '2026-12-10', time: '13:00' });
        expect(isoToPk('2026-12-09T21:30:00.000Z')).toEqual({ date: '2026-12-10', time: '02:30' });
        expect(isoToPk('2026-12-10T19:15:00.000Z')).toEqual({ date: '2026-12-11', time: '00:15' });
    });

    it('round-trips with pkToIso', () => {
        for (const [date, time] of [['2026-01-01', '00:00'], ['2026-06-30', '23:59'], ['2026-12-10', '13:00']]) {
            expect(isoToPk(pkToIso(date, time))).toEqual({ date, time });
        }
    });
});

describe('formatting', () => {
    const start = '2026-12-10T08:00:00.000Z'; // 1:00 PM PKT
    const end = '2026-12-10T10:00:00.000Z'; // 3:00 PM PKT

    it('prints Pakistan time, not the browser zone', () => {
        expect(formatPkTime(start)).toBe('1:00 PM');
        expect(formatPkDate(start)).toBe('Thu, 10 Dec 2026');
        expect(formatPkDateTime('2026-12-10T08:05:00.000Z')).toBe('10 Dec 2026, 1:05 PM');
    });

    it('prints the window', () => {
        expect(formatPkWindow(start, end)).toBe('1:00 PM – 3:00 PM PKT');
        expect(formatPkWindow('2026-12-10T17:00:00.000Z', '2026-12-10T20:00:00.000Z')).toBe('10:00 PM – 11 Dec 2026, 1:00 AM PKT');
    });

    it('knows when the window is open', () => {
        expect(isWithinWindow(start, end, new Date('2026-12-10T09:00:00.000Z'))).toBe(true);
        expect(isWithinWindow(start, end, new Date(start))).toBe(true);
        expect(isWithinWindow(start, end, new Date('2026-12-10T07:59:00.000Z'))).toBe(false);
        expect(isWithinWindow(start, end, new Date('2026-12-10T10:01:00.000Z'))).toBe(false);
    });
});
