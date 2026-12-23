const mockSend = jest.fn();
jest.mock('nodemailer', () => ({ __esModule: true, default: { createTransport: () => ({ sendMail: mockSend }) } }));

import { sendApplicantEmail } from '../src/services/emailService';

const applicant = { email: 'a@example.com', fullName: 'Ali <b>Khan</b>', jobTitle: 'Chef & Cook', hasResume: true };
const env = process.env;
beforeEach(() => {
  process.env = { ...env, EMAIL_HOST: 'h', EMAIL_PORT: '587', EMAIL_USER: 'u', EMAIL_PASS: 'p', CAREERS_EMAIL: 'jobs@example.com' };
  mockSend.mockReset().mockResolvedValue({});
});
afterAll(() => { process.env = env; });

const sent = async (...args: Parameters<typeof sendApplicantEmail>) => {
  await sendApplicantEmail(...args);
  return mockSend.mock.calls.at(-1)![0];
};

it('tells an applicant that the application is under review, naming the CV only when there is one', async () => {
  const mail = await sent('received', applicant);
  expect(mail).toMatchObject({ to: 'a@example.com', replyTo: 'jobs@example.com', subject: 'We have received your application: Chef & Cook' });
  expect(mail.text).toContain('reviewing your CV and answers');
  expect(mail.html).toContain('Ali &lt;b&gt;Khan&lt;/b&gt;');
  expect(mail.html).toContain('Chef &amp; Cook');
  expect((await sent('received', { ...applicant, hasResume: false })).text).not.toContain('CV');
});

it('tells an applicant that they were selected, and throws when that fails', async () => {
  expect((await sent('selected', applicant)).text).toContain('you have been selected');
  mockSend.mockRejectedValue(new Error('SMTP is down'));
  await expect(sendApplicantEmail('selected', applicant)).rejects.toThrow('SMTP is down');
});
