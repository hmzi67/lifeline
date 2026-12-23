// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CareersComponent from './CareersComponent';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { confirmLeave } from '@/hooks/useUnsavedChanges';

// The axios instance itself is faked, so the real paths and bodies are checked and nothing leaves the test.
const { api } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/axios', () => ({ default: api }));

const job = {
    id: 'job-1',
    title: 'Dietitian',
    slug: 'dietitian',
    department: 'Health',
    location: 'Lahore',
    employmentType: 'full_time',
    summary: 'Help our users eat well.',
    description: '## Role',
    status: 'published',
    closesAt: '2026-12-31T18:59:00.000Z', // 11:59 PM PKT
    resumeMode: 'required',
    formFields: [
        { id: 'exp', label: 'Years of experience', type: 'number', required: true },
        { id: 'city', label: 'City', type: 'select', required: false, helpText: 'Where you live', options: ['Lahore', 'Karachi'] },
    ],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
};
const row = { ...job, applicationCount: 3, newCount: 2 };

const application = {
    id: 'app-1',
    jobId: 'job-1',
    job: { title: 'Dietitian' },
    fullName: 'Ayesha Khan',
    email: 'ayesha@example.com',
    phone: null,
    answers: [
        { id: 'a', label: 'Skills', type: 'multi_select', value: ['Diet', 'Sport'] },
        { id: 'b', label: 'Portfolio', type: 'url', value: 'https://example.com/me' },
        { id: 'c', label: 'Other link', type: 'url', value: 'javascript:alert(1)' },
        { id: 'd', label: 'Notice period', type: 'short_text', value: '' },
    ],
    status: 'new',
    createdAt: '2026-12-10T08:30:00.000Z',
    resume: { fileName: 'ayesha.pdf', mimeType: 'application/pdf', size: 1000 },
};

const reply = (data: unknown) => ({ data: { success: true, data } });
let applications: (params: any) => unknown;
let resume: () => unknown;

beforeEach(() => {
    applications = () => ({ data: { success: true, data: [application], nextCursor: null } });
    resume = () => ({ data: new Blob(['cv']) });
    api.get.mockImplementation(async (url: string, config: any) => {
        if (url === '/admin/careers/jobs') return reply([row]);
        if (url === '/admin/careers/jobs/job-1') return reply(job);
        if (url === '/admin/careers/jobs/job-1/applications') return applications(config.params);
        if (url === '/admin/careers/applications') return applications(config.params);
        if (url === '/admin/careers/applications/export') return resume();
        if (url === '/admin/careers/applications/app-1/resume') return resume();
        throw new Error(`unexpected ${url}`);
    });
    api.post.mockResolvedValue(reply(job));
    api.put.mockResolvedValue(reply(job));
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (element: Element, value: string) => fireEvent.change(element, { target: { value } });
/** Presses a button of the open confirmation dialog, whose text must match. */
const answerDialog = async (text: string | RegExp, button: string) => {
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByText(text)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: button }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
};
const question = (n: number) => within(screen.getByRole('listitem', { name: `Question ${n}` }));

const openEditor = async () => {
    render(<><CareersComponent /><ConfirmDialog /></>);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await screen.findByText('Edit job: Dietitian');
};
const openNew = async () => {
    render(<><CareersComponent /><ConfirmDialog /></>);
    fireEvent.click(await screen.findByRole('button', { name: /Add New/ }));
};
const openApplications = async () => {
    render(<><CareersComponent /><ConfirmDialog /></>);
    fireEvent.click(await screen.findByRole('button', { name: 'View applications for Dietitian' }));
    await screen.findByText('Ayesha Khan');
};

describe('Job list', () => {
    it('shows the counts and closes a published job with a status-only update', async () => {
        render(<><CareersComponent /><ConfirmDialog /></>);
        expect(await screen.findByText('Dietitian')).toBeTruthy();
        expect(screen.getByText(/2 new/)).toBeTruthy();
        expect(screen.getByText('Thu, 31 Dec 2026')).toBeTruthy();

        click('Close Dietitian');
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/admin/careers/jobs/job-1', { status: 'closed' }));
    });

    it("shows the server's reason when a job with applications cannot be deleted", async () => {
        api.delete.mockRejectedValue({ response: { status: 409, data: { message: 'This job has applications, close it instead' } } });
        render(<><CareersComponent /><ConfirmDialog /></>);
        fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
        await answerDialog('"Dietitian" will be deleted. This cannot be undone.', 'Delete');
        expect(await screen.findByText('This job has applications, close it instead')).toBeTruthy();
        expect(api.delete).toHaveBeenCalledWith('/admin/careers/jobs/job-1');
    });
});

describe('Opening the editor on a slow connection', () => {
    const other = { ...job, id: 'job-2', title: 'Coach', formFields: [] };
    let answer: Record<string, () => void>;

    beforeEach(() => {
        answer = {};
        api.get.mockImplementation((url: string) => {
            if (url === '/admin/careers/jobs') return Promise.resolve(reply([row, { ...row, ...other }]));
            const found = url.endsWith('job-2') ? other : job;
            return new Promise((resolve) => { answer[found.id] = () => resolve(reply(found)); });
        });
    });

    it.each([[['job-1', 'job-2']], [['job-2', 'job-1']]])('edits the job clicked last when answers arrive as %j', async (order) => {
        render(<><CareersComponent /><ConfirmDialog /></>);
        const [first, second] = await screen.findAllByRole('button', { name: 'Edit' });
        fireEvent.click(first);
        fireEvent.click(second);
        for (const id of order) await act(async () => answer[id]());

        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Coach');
        click('Save changes');
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/admin/careers/jobs/job-2', expect.objectContaining({ title: 'Coach', formFields: [] })));
    });

    it('keeps a new job that was started before the answer came', async () => {
        render(<><CareersComponent /><ConfirmDialog /></>);
        fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0]);
        click(/Add New/);
        type(screen.getByLabelText('Title'), 'Brand new');
        await act(async () => answer['job-1']());
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Brand new');
        expect(screen.getByRole('button', { name: 'Create job' })).toBeTruthy();
    });
});

describe('Job editor', () => {
    it('creates a job with its own questions', async () => {
        await openNew();
        type(screen.getByLabelText('Title'), ' Coach ');
        type(screen.getByLabelText('Location'), 'Remote');
        type(screen.getByLabelText(/^Summary/), 'Coach people.');
        type(screen.getByLabelText('Description (Markdown)'), '**Hello**');
        expect(screen.getByText('Hello').tagName).toBe('STRONG');
        type(screen.getByLabelText(/Closing date/), '2026-12-31');

        click('Add question');
        type(question(1).getByLabelText('Question text'), 'Pick a shift');
        type(question(1).getByLabelText('Answer type'), 'select');
        type(question(1).getByLabelText('Options (one per line)'), 'Morning\n\n Evening \n');
        fireEvent.click(question(1).getByLabelText('Required'));
        click('Create job');

        await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
        expect(api.post).toHaveBeenCalledWith('/admin/careers/jobs', {
            title: 'Coach',
            department: null,
            location: 'Remote',
            employmentType: 'full_time',
            summary: 'Coach people.',
            description: '**Hello**',
            status: 'draft',
            closesAt: '2026-12-31T18:59:00.000Z',
            resumeMode: 'required',
            formFields: [
                { id: expect.stringMatching(/^[A-Za-z0-9_-]{1,64}$/), label: 'Pick a shift', type: 'select', required: true, options: ['Morning', 'Evening'] },
            ],
        });
    });

    it('edits, reorders, adds and removes questions without changing existing ids', async () => {
        await openEditor();
        click('Move question 2 up');
        type(question(1).getByLabelText('Question text'), 'Your city');
        type(question(1).getByLabelText('Answer type'), 'short_text'); // drops the options
        type(question(1).getByLabelText('Help text (optional)'), ' ');
        click('Add question');
        click('Add question');
        type(question(3).getByLabelText('Question text'), 'Why us?');
        click('Remove question 4');
        click('Save changes');

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        const [url, body] = api.put.mock.calls[0];
        expect(url).toBe('/admin/careers/jobs/job-1');
        expect(body.formFields).toEqual([
            { id: 'city', label: 'Your city', type: 'short_text', required: false },
            { id: 'exp', label: 'Years of experience', type: 'number', required: true },
            { id: expect.any(String), label: 'Why us?', type: 'short_text', required: false },
        ]);
        expect(await screen.findByText('Job saved.')).toBeTruthy();
    });

    it('shows a question only for one answer of a question above it', async () => {
        await openEditor();
        expect(question(1).queryByLabelText('Show only when')).toBeNull();
        click('Add question');
        type(question(3).getByLabelText('Question text'), 'Area');
        type(question(3).getByLabelText('Show only when'), 'city');
        type(question(3).getByLabelText('is answered with'), 'Karachi');
        click('Move question 3 up');
        click('Save changes');
        expect(await screen.findByText(/Question 2: "Show only when" needs an answer/)).toBeTruthy();
        expect(api.put).not.toHaveBeenCalled();

        click('Move question 2 down');
        click('Save changes');
        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(api.put.mock.calls[0][1].formFields[2].showIf).toEqual({ id: 'city', value: 'Karachi' });
    });

    it('keeps the limits of a number question, and refuses them the wrong way round', async () => {
        await openEditor();
        type(question(1).getByLabelText('Lowest answer allowed'), '5');
        type(question(1).getByLabelText('Highest answer allowed'), '1');
        click('Save changes');
        expect(await screen.findByText('Question 1: the highest number must not be below the lowest (5).')).toBeTruthy();

        type(question(1).getByLabelText('Lowest answer allowed'), '');
        type(question(1).getByLabelText('Highest answer allowed'), '50');
        click('Save changes');
        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(api.put.mock.calls[0][1].formFields[0]).toEqual({ id: 'exp', label: 'Years of experience', type: 'number', required: true, max: 50 });
    });

    it('round-trips the closing date and can clear it', async () => {
        await openEditor();
        const date = screen.getByLabelText(/Closing date/) as HTMLInputElement;
        expect(date.value).toBe('2026-12-31');
        click('Save changes');
        await waitFor(() => expect(api.put.mock.calls[0]?.[1].closesAt).toBe(job.closesAt));

        fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
        type(await screen.findByLabelText(/Closing date/), '');
        click('Save changes');
        await waitFor(() => expect(api.put.mock.calls[1]?.[1].closesAt).toBeNull());
    });

    it('explains what is missing instead of saving', async () => {
        await openEditor();
        type(screen.getByLabelText('Title'), ' ');
        type(question(1).getByLabelText('Question text'), '');
        const options = question(2).getByLabelText('Options (one per line)');
        type(options, 'Lahore\nLahore ');
        click('Save changes');
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toContain('Title is required.');
        expect(alert.textContent).toContain('Question 1: the question text is required.');
        expect(alert.textContent).toContain('Question 2 has the same option twice.');

        type(options, 'Lahore\n');
        click('Save changes');
        expect(await screen.findByText('Question 2 needs at least 2 options.')).toBeTruthy();
        expect(api.put).not.toHaveBeenCalled();
    });

    it("shows every reason of the server's refusal and keeps the form", async () => {
        api.put.mockRejectedValue({
            response: { data: { message: 'Bad label', error: { details: [{ field: 'formFields.1.label', message: 'Bad label' }, { field: 'title', message: 'Bad title' }] } } },
        });
        await openEditor();
        click('Save changes');
        expect(await screen.findByText('Question 2: Bad label')).toBeTruthy();
        expect(screen.getByText('Bad title')).toBeTruthy();
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Dietitian');
    });

    it('asks before unsaved changes are lost', async () => {
        await openEditor();
        expect(await confirmLeave()).toBe(true);
        expect(screen.queryByRole('alertdialog')).toBeNull();

        type(screen.getByLabelText('Title'), 'Senior dietitian');
        const leaving = confirmLeave(); // what the sidebar asks
        await answerDialog(/unsaved changes/, 'Cancel');
        expect(await leaving).toBe(false);
        const unload = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(unload);
        expect(unload.defaultPrevented).toBe(true);
        click('All jobs');
        await answerDialog(/unsaved changes/, 'Cancel');
        expect(screen.getByLabelText('Title')).toBeTruthy();

        click('All jobs');
        await answerDialog(/unsaved changes/, 'Leave without saving');
        expect(await screen.findByText('Dietitian')).toBeTruthy();
        expect(await confirmLeave()).toBe(true);
    });
});

describe('Applications', () => {
    it('shows answers, linking only web addresses', async () => {
        await openApplications();
        expect(screen.getByText((_text, node) => node?.textContent === 'Diet\nSport' && node.tagName === 'DD')).toBeTruthy();
        const link = screen.getByText('https://example.com/me');
        expect(link.getAttribute('rel')).toBe('noopener noreferrer');
        expect(screen.getByText('javascript:alert(1)').closest('a')).toBeNull();
        expect(screen.getByText('No answer')).toBeTruthy();
        expect(screen.getByText('ayesha@example.com').getAttribute('href')).toBe('mailto:ayesha@example.com');
    });

    it('saves a new status and deletes after confirmation', async () => {
        await openApplications();
        api.put.mockResolvedValue(reply({ ...application, status: 'rejected' }));
        const status = screen.getByLabelText('Status of Ayesha Khan') as HTMLSelectElement;
        type(status, 'rejected');
        await waitFor(() => expect(status.value).toBe('rejected'));
        expect(api.put).toHaveBeenCalledWith('/admin/careers/applications/app-1', { status: 'rejected' });

        applications = () => ({ data: { data: [], nextCursor: null } });
        api.delete.mockResolvedValue({});
        await waitFor(() => expect(status.disabled).toBe(false));
        click('Delete application of Ayesha Khan');
        await answerDialog(/Ayesha Khan's application and CV/, 'Cancel');
        expect(api.delete).not.toHaveBeenCalled();
        click('Delete application of Ayesha Khan');
        await answerDialog(/Ayesha Khan's application and CV/, 'Delete');
        expect(await screen.findByText('No applications yet.')).toBeTruthy();
        expect(api.delete).toHaveBeenCalledWith('/admin/careers/applications/app-1');
    });

    it('asks before selecting an applicant, and says when the email failed', async () => {
        await openApplications();
        api.put.mockResolvedValue({ data: { success: true, data: { ...application, status: 'hired' }, emailSent: false } });
        const status = screen.getByLabelText('Status of Ayesha Khan') as HTMLSelectElement;
        type(status, 'hired');
        await answerDialog(/An email will go to ayesha@example.com/, 'Cancel');
        expect(api.put).not.toHaveBeenCalled();
        expect(status.value).toBe('new');
        type(status, 'hired');
        await answerDialog(/An email will go to ayesha@example.com/, 'Select and send email');
        expect((await screen.findByRole('alert')).textContent).toMatch(/write to ayesha@example.com yourself/);
        expect(status.value).toBe('hired');
        expect(api.put).toHaveBeenCalledTimes(1);
    });

    it('loads the next page from the cursor', async () => {
        applications = ({ cursor }) => ({
            data: cursor ? { data: [{ ...application, id: 'app-2', fullName: 'Bilal' }], nextCursor: null } : { data: [application], nextCursor: 'c1' },
        });
        await openApplications();
        click('Load more');
        expect(await screen.findByText('Bilal')).toBeTruthy();
        expect(screen.getByText('Ayesha Khan')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
        expect(api.get).toHaveBeenLastCalledWith('/admin/careers/jobs/job-1/applications', { params: { status: undefined, cursor: 'c1' } });
    });

    it('ignores the late answer of an earlier filter', async () => {
        await openApplications();
        const answer: Record<string, (value: unknown) => void> = {};
        applications = ({ status }) => new Promise((resolve) => { answer[status] = resolve; });
        const page = (fullName: string) => ({ data: { data: [{ ...application, fullName }], nextCursor: null } });

        type(screen.getByLabelText('Filter by status'), 'rejected');
        type(screen.getByLabelText('Filter by status'), 'hired');
        await act(async () => answer.hired(page('Hired One')));
        await act(async () => answer.rejected(page('Rejected One')));
        expect(screen.getByText('Hired One')).toBeTruthy();
        expect(screen.queryByText('Rejected One')).toBeNull();
    });

    it('downloads the CV through axios and frees the object URL', async () => {
        URL.createObjectURL = vi.fn(() => 'blob:cv');
        URL.revokeObjectURL = vi.fn();
        const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();
        await openApplications();
        vi.useFakeTimers();
        await act(async () => click('Download CV of Ayesha Khan'));

        expect(api.get).toHaveBeenLastCalledWith('/admin/careers/applications/app-1/resume', { responseType: 'blob', onDownloadProgress: expect.any(Function) });
        expect(save.mock.contexts[0]).toMatchObject({ href: 'blob:cv', download: 'ayesha.pdf' });
        vi.advanceTimersByTime(60_000);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:cv');
    });

    it("shows everyone's applications and downloads them with the filter in use", async () => {
        URL.createObjectURL = vi.fn(() => 'blob:list');
        const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();
        render(<><CareersComponent /><ConfirmDialog /></>);
        fireEvent.click(await screen.findByRole('button', { name: 'All applications' }));
        expect(await screen.findByText('Applied for Dietitian')).toBeTruthy();
        type(screen.getByLabelText('Filter by status'), 'new');
        await screen.findByText('Ayesha Khan');
        click('Download list');
        await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
        expect(api.get).toHaveBeenLastCalledWith('/admin/careers/applications/export', { params: { jobId: undefined, status: 'new' }, responseType: 'blob' });
        expect(save.mock.contexts[0]).toMatchObject({ download: 'applications-new.csv' });
    });

    it("shows the server's reason when the CV cannot be downloaded", async () => {
        // jsdom's Blob has no text(); browsers do.
        const body = Object.assign(new Blob([]), { text: async () => JSON.stringify({ message: 'No CV on file' }) });
        resume = () => { throw { response: { status: 404, data: body } }; };
        await openApplications();
        click('Download CV of Ayesha Khan');
        expect((await screen.findByRole('alert')).textContent).toBe('No CV on file');
    });
});
