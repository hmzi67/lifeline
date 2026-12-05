// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CertificateEventComponent from './CertificateEventComponent';

// vi.mock is hoisted above the imports, so the page gets this service.
const { certificateEventService } = vi.hoisted(() => ({
    certificateEventService: {
        list: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
        certificates: vi.fn(),
        resend: vi.fn(),
        previewPdf: vi.fn(),
    },
}));
vi.mock('@/services/certificateEventService', () => ({ certificateEventService }));

// 1:00 PM – 3:00 PM PKT on 10 Dec 2026.
const event = {
    id: 'evt-1',
    name: 'Health Drive FAST',
    venue: 'FAST Lahore',
    startsAt: '2026-12-10T08:00:00.000Z',
    endsAt: '2026-12-10T10:00:00.000Z',
    graceMinutes: 120,
    isActive: true,
    shareMessage: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    certificateCount: 3,
    sentCount: 2,
    failedCount: 1,
    pendingCount: 0,
};

const failedCert = {
    id: 'cert-1',
    number: 123,
    name: 'Ayesha Khan',
    email: 'ayesha@example.com',
    status: 'failed' as const,
    attempts: 2,
    lastError: 'Mailbox unavailable',
    sentAt: null,
    createdAt: '2026-12-10T08:30:00.000Z',
};

beforeEach(() => {
    // Only Date is faked, so testing-library's waits still run on real timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T09:00:00.000Z')); // 2:00 PM PKT, inside the window
    certificateEventService.list.mockResolvedValue([event]);
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
});

const dateInput = () => document.querySelector('input[type="date"]') as HTMLInputElement;
const timeInputs = () => [...document.querySelectorAll('input[type="time"]')] as HTMLInputElement[];

describe('Event Certificates list', () => {
    it('shows each event with its PKT window, live status and certificate counts', async () => {
        render(<CertificateEventComponent />);

        expect(await screen.findByText('Health Drive FAST')).toBeTruthy();
        expect(screen.getByText('FAST Lahore')).toBeTruthy();
        expect(screen.getByText('Thu, 10 Dec 2026')).toBeTruthy();
        expect(screen.getByText('1:00 PM – 3:00 PM PKT')).toBeTruthy();
        expect(screen.getAllByText('Live now').length).toBeGreaterThan(0);
        expect(screen.getByText(/2 sent/)).toBeTruthy();
        expect(screen.getByText(/1 failed/)).toBeTruthy();
        expect(screen.getByRole('button', { name: /Preview PDF/ })).toBeTruthy();
    });

    it('switches an event off with a partial update', async () => {
        certificateEventService.update.mockResolvedValue({ ...event, isActive: false });
        render(<CertificateEventComponent />);
        fireEvent.click(await screen.findByRole('button', { name: 'On' }));

        await waitFor(() => expect(certificateEventService.update).toHaveBeenCalledWith('evt-1', { isActive: false }));
    });
});

describe('Event form', () => {
    it('sends the picked date and times as Pakistan time', async () => {
        certificateEventService.list.mockResolvedValue([]);
        certificateEventService.create.mockResolvedValue(event);
        render(<CertificateEventComponent />);
        fireEvent.click(await screen.findByRole('button', { name: /Add New/ }));

        fireEvent.change(screen.getByPlaceholderText(/LifeLine Health Drive/), { target: { value: 'Health Drive FAST' } });
        fireEvent.change(screen.getByPlaceholderText(/FAST NUCES/), { target: { value: 'FAST Lahore' } });
        fireEvent.change(dateInput(), { target: { value: '2026-12-10' } });
        fireEvent.change(screen.getByPlaceholderText(/Share your photo/), { target: { value: 'Tag @lifeline' } });
        // Start and end keep their 1 PM – 3 PM defaults.
        expect(timeInputs().map((input) => input.value)).toEqual(['13:00', '15:00']);
        fireEvent.click(screen.getByRole('button', { name: 'Create Event' }));

        await waitFor(() => expect(certificateEventService.create).toHaveBeenCalled());
        expect(certificateEventService.create.mock.calls[0][0]).toEqual({
            name: 'Health Drive FAST',
            venue: 'FAST Lahore',
            startsAt: new Date('2026-12-10T13:00:00+05:00').toISOString(),
            endsAt: new Date('2026-12-10T15:00:00+05:00').toISOString(),
            graceMinutes: 120,
            isActive: true,
            shareMessage: 'Tag @lifeline',
        });
        expect(certificateEventService.create.mock.calls[0][0].startsAt).toBe('2026-12-10T08:00:00.000Z');
    });

    it('refuses an end time before the start time', async () => {
        certificateEventService.list.mockResolvedValue([]);
        render(<CertificateEventComponent />);
        fireEvent.click(await screen.findByRole('button', { name: /Add New/ }));

        fireEvent.change(screen.getByPlaceholderText(/LifeLine Health Drive/), { target: { value: 'Drive' } });
        fireEvent.change(screen.getByPlaceholderText(/FAST NUCES/), { target: { value: 'Campus' } });
        fireEvent.change(timeInputs()[1], { target: { value: '12:00' } });
        fireEvent.click(screen.getByRole('button', { name: 'Create Event' }));

        expect(await screen.findByText('The end time must be after the start time.')).toBeTruthy();
        expect(certificateEventService.create).not.toHaveBeenCalled();
    });

    it('fills the edit form with Pakistan date and times', async () => {
        render(<CertificateEventComponent />);
        await screen.findByText('Health Drive FAST');
        fireEvent.click(screen.getByTitle('Edit'));

        await waitFor(() => expect(dateInput().value).toBe('2026-12-10'));
        expect(timeInputs().map((input) => input.value)).toEqual(['13:00', '15:00']);
    });
});

describe('Certificates of an event', () => {
    it('lists the certificates and resends one through its own path', async () => {
        certificateEventService.certificates.mockResolvedValue([failedCert]);
        certificateEventService.resend.mockResolvedValue({ ...failedCert, status: 'sent', attempts: 3, lastError: null, sentAt: '2026-12-10T09:01:00.000Z' });
        render(<CertificateEventComponent />);
        fireEvent.click(await screen.findByRole('button', { name: 'View' }));

        expect(await screen.findByText('Ayesha Khan')).toBeTruthy();
        expect(certificateEventService.certificates).toHaveBeenCalledWith('evt-1');
        expect(screen.getByText('Mailbox unavailable')).toBeTruthy();
        expect(screen.getByText('LL-2026-000123')).toBeTruthy();
        expect(screen.getByText('2 tries')).toBeTruthy();

        // Search reaches the name, email and printed code.
        const search = screen.getByPlaceholderText('Search name or email...');
        fireEvent.change(search, { target: { value: '000123' } });
        expect(screen.getByText('Ayesha Khan')).toBeTruthy();
        fireEvent.change(search, { target: { value: 'nobody' } });
        expect(screen.getByText('No one matches that search.')).toBeTruthy();
        fireEvent.change(search, { target: { value: '' } });
        expect(screen.getByText('10 Dec 2026, 1:30 PM')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Resend to ayesha@example.com' }));
        await waitFor(() => expect(certificateEventService.resend).toHaveBeenCalledWith('evt-1', 'cert-1'));
        expect(await screen.findByText('Certificate sent to ayesha@example.com.')).toBeTruthy();
        expect(screen.queryByText('Mailbox unavailable')).toBeNull();
    });
});
