// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { api } = vi.hoisted(() => ({ api: { post: vi.fn() } }));
vi.mock('@/lib/axios', () => ({ default: api }));

import { ApplicationForm } from './ApplicationForm';
import type { Job } from '@/types/career.types';

const job: Job = {
  id: 'j1', slug: 'coach', title: 'Coach', department: null, location: 'Lahore', employmentType: 'full_time',
  summary: 's', description: 'd', closesAt: null, createdAt: '2026-01-01', resumeMode: 'required',
  formFields: [
    { id: 'short', label: 'Short', type: 'short_text', required: true, helpText: 'One line' },
    { id: 'long', label: 'Long', type: 'long_text', required: false },
    { id: 'num', label: 'Years', type: 'number', required: true, max: 50 },
    { id: 'url', label: 'Portfolio', type: 'url', required: true },
    { id: 'date', label: 'Start', type: 'date', required: true },
    { id: 'pick', label: 'City', type: 'select', required: true, options: ['Lahore', 'Karachi'] },
    { id: 'many', label: 'Skills', type: 'multi_select', required: true, options: ['Yoga', 'Running', 'Diet'] },
    { id: 'yn', label: 'Can relocate', type: 'yes_no', required: true },
  ],
};

const setup = (overrides: Partial<Job> = {}) =>
  render(<MemoryRouter><ApplicationForm job={{ ...job, ...overrides }} /></MemoryRouter>);
const input = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: RegExp, value: string) => fireEvent.change(input(label), { target: { value } });
const attach = (file: File) => fireEvent.change(input(/^CV/), { target: { files: [file] } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Send application' }));

const cv = new File(['cv'], 'My CV.PDF', { type: 'application/pdf' });
const fillAll = () => {
  type(/^Full name/, ' Sara Khan ');
  type(/^Email/, 'sara@example.com');
  type(/^Short/, 'Hello');
  type(/^Years/, '3.5');
  type(/^Portfolio/, 'https://example.com/me');
  type(/^Start/, '2026-12-31');
  type(/^City/, 'Karachi');
  fireEvent.click(input(/^Yoga/));
  fireEvent.click(input(/^Diet/));
  fireEvent.click(input(/^No$/));
  attach(cv);
  fireEvent.click(input(/^I confirm/));
};

describe('ApplicationForm', () => {
  afterEach(() => { cleanup(); vi.resetAllMocks(); });

  it('renders each question type, and the CV upload only when the job asks for one', () => {
    setup();
    expect(input(/^Short/).type).toBe('text');
    expect(input(/^Short/).getAttribute('aria-describedby')).toBe('answers.short-help');
    expect(input(/^Long/).tagName).toBe('TEXTAREA');
    expect(input(/^Years/).inputMode).toBe('decimal');
    expect(input(/^Portfolio/).type).toBe('url');
    expect(input(/^Start/).type).toBe('date');
    expect(input(/^City/).tagName).toBe('SELECT');
    expect(screen.getByRole('group', { name: /^Skills/ }).querySelectorAll('[type=checkbox]')).toHaveLength(3);
    expect(screen.getByRole('group', { name: /^Can relocate/ }).querySelectorAll('[type=radio]')).toHaveLength(2);
    expect(input(/^CV/).accept).toBe('.pdf,.doc,.docx');

    cleanup();
    setup({ resumeMode: 'hidden' });
    expect(screen.queryByLabelText(/^CV/)).toBeNull();
  });

  it('blocks missing required answers and focuses the first one', () => {
    setup();
    type(/^Full name/, 'Sara');
    type(/^Email/, 'sara@example.com');
    submit();

    expect(api.post).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input(/^Short/));
    expect(input(/^Short/).getAttribute('aria-invalid')).toBe('true');
    expect(input(/^Short/).getAttribute('aria-describedby')).toBe('answers.short-help answers.short-error');
    expect(screen.getAllByText('Please answer this question.')).toHaveLength(6);
    expect(screen.getByText('Please pick at least one option.')).toBeTruthy();
    expect(screen.getByText('Please attach your CV.')).toBeTruthy();
    expect(input(/^Long/).getAttribute('aria-invalid')).toBe('false');
  });

  it('blocks a bad number, link or CV', () => {
    setup();
    fillAll();
    type(/^Years/, 'three');
    type(/^Portfolio/, 'example.com');
    attach(new File(['x'], 'cv.png'));
    submit();
    expect(screen.getByText(/enter a number/)).toBeTruthy();
    expect(screen.getByText(/full link/)).toBeTruthy();
    expect(screen.getByText(/must be a PDF/)).toBeTruthy();

    attach(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'cv.pdf'));
    submit();
    expect(screen.getByText(/5 MB or smaller/)).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([
    [/^Full name/, 'Ali 123', /real full name/],
    [/^Full name/, 'aaaa', /real full name/],
    [/^Phone/, '00000000000', /real phone number/],
    [/^Phone/, '1234567890', /real phone number/],
    [/^Phone/, '12345', /real phone number/],
    [/^Years/, '999', 'Please enter a number from 0 to 50.'],
    [/^Years/, '-1', 'Please enter a number from 0 to 50.'],
    [/^Short/, 'aaaaaa', 'Please write a real answer.'],
    [/^Short/, '???', 'Please write a real answer.'],
    [/^Short/, '<script>alert(1)</script>', 'Please use plain text only, without HTML code.'],
    [/^Short/, 'www.spam.example', 'Links are not allowed here.'],
    [/^Long/, '<b>hi</b>', 'Please use plain text only, without HTML code.'],
  ])('refuses made-up details: %s %s', (label, value, message) => {
    setup();
    fillAll();
    type(label, value);
    submit();
    expect(screen.getByText(message)).toBeTruthy();
    expect(document.activeElement).toBe(input(label));
    expect(api.post).not.toHaveBeenCalled();
  });

  it('asks a question only when the one it hangs on has the right answer', async () => {
    api.post.mockResolvedValue({ data: { success: true } });
    setup({
      resumeMode: 'hidden',
      formFields: [
        { id: 'student', label: 'Student', type: 'yes_no', required: true },
        { id: 'uni', label: 'University', type: 'select', required: true, options: ['NUST', 'Other'], showIf: { id: 'student', value: 'yes' } },
        { id: 'uniName', label: 'Its name', type: 'short_text', required: true, showIf: { id: 'uni', value: 'Other' } },
      ],
    });
    type(/^Full name/, 'Sara Khan');
    type(/^Email/, 'sara@example.com');
    fireEvent.click(input(/^I confirm/));
    expect(screen.queryByLabelText(/^University/)).toBeNull();

    fireEvent.click(input(/^Yes$/));
    expect(screen.queryByLabelText(/^Its name/)).toBeNull();
    type(/^University/, 'Other');
    expect(input(/^Its name/)).toBeTruthy();
    submit();
    expect(api.post).not.toHaveBeenCalled();

    // Hiding the parent hides the whole chain, and none of it is needed or sent.
    fireEvent.click(input(/^No$/));
    expect(screen.queryByLabelText(/^University/)).toBeNull();
    expect(screen.queryByLabelText(/^Its name/)).toBeNull();
    submit();
    await screen.findByText('Application sent');
    expect(JSON.parse(api.post.mock.calls[0][1].get('answers'))).toEqual({ student: 'no' });
  });

  it('needs the confirmation ticked', () => {
    setup();
    fillAll();
    fireEvent.click(input(/^I confirm/));
    submit();
    expect(screen.getByText('Please confirm that your details are correct.')).toBeTruthy();
    expect(document.activeElement).toBe(input(/^I confirm/));
    expect(api.post).not.toHaveBeenCalled();
  });

  it('sends the answers and CV as form data, then shows the success message', async () => {
    api.post.mockResolvedValue({ data: { success: true } });
    setup();
    fillAll();
    submit();

    const success = await screen.findByText('Application sent');
    expect(document.activeElement?.contains(success)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Send application' })).toBeNull();

    expect(api.post).toHaveBeenCalledTimes(1);
    const [url, body, config] = api.post.mock.calls[0];
    expect(url).toBe('/careers/coach/apply');
    expect(config).toBeUndefined();
    expect(body.get('fullName')).toBe('Sara Khan');
    expect(body.get('email')).toBe('sara@example.com');
    expect(body.has('phone')).toBe(false);
    expect(body.get('confirmed')).toBe('true');
    expect(body.has('leaveBlank')).toBe(false);
    expect(body.get('resume').name).toBe('My CV.PDF');
    expect(JSON.parse(body.get('answers'))).toEqual({
      short: 'Hello', num: '3.5', url: 'https://example.com/me', date: '2026-12-31',
      pick: 'Karachi', many: ['Yoga', 'Diet'], yn: 'no',
    });
  });

  it('puts a server error on its field and keeps what was typed', async () => {
    api.post.mockRejectedValue({
      response: { status: 400, data: { success: false, message: 'Invalid', errors: [{ field: 'answers.num', message: 'Too many years' }] } },
    });
    setup();
    fillAll();
    submit();

    const error = await screen.findByText('Too many years');
    expect(error.id).toBe('answers.num-error');
    expect(document.activeElement).toBe(input(/^Years/));
    expect(input(/^Years/).getAttribute('aria-invalid')).toBe('true');
    expect(input(/^Short/).value).toBe('Hello');
  });

  it.each([
    ['409', { response: { status: 409, data: { message: 'Already applied' } } }, 'Already applied'],
    ['429 from the global limiter', { response: { status: 429, data: { error: { message: 'Slow down' } } } }, 'Slow down'],
    ['413 from a proxy', { response: { status: 413, data: '<html>' } }, /too big/],
    ['a field not on the page', { response: { status: 400, data: { message: 'Invalid', errors: [{ field: 'answers.new', message: 'This question is required' }] } } }, /form has changed.*reload/],
    ['no connection', new Error('Network Error'), /couldn't reach the server/],
  ])('shows a message for %s', async (_name, rejection, message) => {
    api.post.mockRejectedValue(rejection);
    setup();
    fillAll();
    submit();
    expect((await screen.findByRole('alert')).textContent).toMatch(message);
    expect(input(/^Short/).value).toBe('Hello');
    expect(screen.getByRole('button', { name: 'Send application' }).getAttribute('aria-disabled')).toBe('false');
  });
});
