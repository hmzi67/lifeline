import nodemailer from 'nodemailer';
import * as process from 'node:process';

const isDevelopment = () => process.env.NODE_ENV !== 'production';

// Create and configure the email transporter. `quiet` skips the SMTP transcript (a PDF attachment
// would fill the console with base64).
// `timeoutMs` is for callers that wait for the answer; nodemailer itself waits minutes.
const createTransporter = ({ quiet = false, timeoutMs }: { quiet?: boolean; timeoutMs?: number } = {}) => {
  const EMAIL_HOST = process.env.EMAIL_HOST;
  const EMAIL_PORT = process.env.EMAIL_PORT;
  const EMAIL_USER = process.env.EMAIL_USER;
  const EMAIL_PASS = process.env.EMAIL_PASS;

  if (!EMAIL_HOST || !EMAIL_PORT || !EMAIL_USER || !EMAIL_PASS) {
    throw new Error('Missing required email environment variables');
  }

  return nodemailer.createTransport({
    host: EMAIL_HOST,
    port: parseInt(EMAIL_PORT, 10),
    secure: parseInt(EMAIL_PORT, 10) === 465, // true if port is 465
    auth: {
      user: EMAIL_USER,
      pass: EMAIL_PASS,
    },
    tls: {
      rejectUnauthorized: true,
    },
    // SMTP transcripts include message bodies (one-time codes): development only.
    logger: isDevelopment() && !quiet,
    debug: isDevelopment() && !quiet,
    ...(timeoutMs && { connectionTimeout: timeoutMs, greetingTimeout: timeoutMs, socketTimeout: timeoutMs }),
  });
};

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/**
 * Local development only: with LOG_OTP_TO_CONSOLE=true (and not in production),
 * one-time codes are printed to the server console instead of being emailed.
 */
const logOtpInsteadOfEmail = (purpose: string, email: string, code: string): boolean => {
  if (process.env.LOG_OTP_TO_CONSOLE !== 'true' || process.env.NODE_ENV === 'production') return false;
  console.log(`[dev OTP] ${purpose} code for ${email}: ${code}`);
  return true;
};

// Send a password reset email
export const sendPasswordResetEmail = async (
  email: string,
  firstName: string,
  resetUrl: string
): Promise<void> => {
  if (logOtpInsteadOfEmail('Password reset', email, resetUrl)) return;
  try {
    const transporter = createTransporter();

    const fromName = process.env.EMAIL_FROM_NAME || 'YourApp';
    const fromEmail = process.env.EMAIL_FROM_EMAIL || 'no-reply@yourapp.com';

    const mailOptions = {
      from: {
        name: fromName,
        address: fromEmail,
      },
      to: email,
      subject: 'Password Reset Request',
      html: `
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>Password Reset</title>
        </head>
          <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
              <h1 style="color: white; margin: 0; font-size: 28px;">Password Reset OTP</h1>
            </div>
            
            <div style="background: #f9f9f9; padding: 30px; border-radius: 0 0 10px 10px; border: 1px solid #ddd;">
              <p style="font-size: 18px;">Hello ${escapeHtml(firstName)},</p>
              <p>We received a request to reset your password. If you didn’t make this request, you can safely ignore this email.</p>
              <p>Use the following One-Time Password (OTP) to reset your password:</p>

              <div style="text-align: center; margin: 30px 0;">
                <p style="font-size: 32px; font-weight: bold; letter-spacing: 4px; color: #667eea; margin: 0;">
                  ${resetUrl}
                </p>
              </div>

              <p>This OTP will expire in <strong>10 minutes</strong> for security reasons.</p>
              <p>Please enter this code in the password reset page of our application.</p>

              <p style="margin-top: 30px; color: #666; font-size: 14px;">
                Best regards,<br>
                ${fromName} Team
              </p>
            </div>
          </body>
        </html>
      `,
      text: `
        Hello ${firstName},

        We received a request to reset your password. If you didn't make this request, you can safely ignore this email.

        To reset your password, visit this link: ${resetUrl}

        This link will expire in 1 hour for security reasons.

        Best regards,
        ${fromName} Team
      `,
    };

    await transporter.sendMail(mailOptions);
    console.log(`✅ Password reset email sent to ${email}`);
  } catch (error) {
    // The code is never logged in production; the caller logs the failure.
    if (!isDevelopment()) throw error;
    console.error('❌ Error sending password reset email (likely local ISP block). Logging OTP directly for local testing:');
    console.log(`\n\n     ➡️ PASSWORD RESET URL/CODE: ${resetUrl} ⬅️     \n\n`);
    // don't throw an error locally so the flow can continue
  }
};


// Send a email verification email
export const sendEmailVerificationEmail = async (
  email: string,
  firstName: string,
  verificationUrl: string
): Promise<void> => {
  if (logOtpInsteadOfEmail('Email verification', email, verificationUrl)) return;
  try {
    const transporter = createTransporter();

    const fromName = process.env.EMAIL_FROM_NAME || 'YourApp';
    const fromEmail = process.env.EMAIL_FROM_EMAIL || 'no-reply@yourapp.com';

    const mailOptions = {
      from: {
        name: fromName,
        address: fromEmail,
      },
      to: email,
      subject: 'Email Verification Request',
      html: `
       <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>Email Verification Code</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
            <h1 style="color: white; margin: 0; font-size: 28px;">Email Verification</h1>
          </div>
          
          <div style="background: #f9f9f9; padding: 30px; border-radius: 0 0 10px 10px; border: 1px solid #ddd;">
            <p style="font-size: 18px;">Hello ${escapeHtml(firstName)},</p>
            <p>Thank you for signing up with LifeLine. Please verify your email address by entering the following verification code in the app:</p>
            
            <div style="text-align: center; margin: 30px 0;">
              <p style="font-size: 32px; font-weight: bold; color: #667eea; letter-spacing: 5px;">${verificationUrl}</p>
            </div>

            <p>This code will expire in 10 minutes for security reasons.</p>

            <p style="margin-top: 30px; color: #666; font-size: 14px;">
              Best regards,<br>
              ${fromName} Team
            </p>
          </div>
        </body>
        </html>
      `,
      text: `
        Hello ${firstName},

        Thank you for signing up with LifeLine. Please verify your email address by clicking on the button below:

        ${verificationUrl}

        This link will expire in 1 hour for security reasons.

        Best regards,
        ${fromName}
      `,
    };

    await transporter.sendMail(mailOptions);
    console.log(`✅ Verification email sent to ${email}`);
  } catch (error) {
    // The code is never logged in production; the caller logs the failure.
    if (!isDevelopment()) throw error;
    console.error('❌ Error sending verification email (likely local ISP block). Logging OTP directly for local testing:');
    console.log(`\n\n     ➡️ EMAIL VERIFICATION CODE: ${verificationUrl} ⬅️     \n\n`);
    // don't throw an error locally so the flow can continue
  }
};
/**
 * The certificate of participation for a campus sign-up event, as a PDF attachment. Unlike the
 * code emails above it always throws when sending fails (also locally), so the certificate's
 * status says whether it really went out.
 */
export const sendEventCertificateEmail = async (
  email: string,
  name: string,
  eventName: string,
  pdf: Buffer,
): Promise<void> => {
  const transporter = createTransporter({ quiet: true });
  const fromName = process.env.EMAIL_FROM_NAME || 'Lifeline';
  const fromEmail = process.env.EMAIL_FROM_EMAIL || 'no-reply@yourapp.com';
  const safeName = escapeHtml(name);
  const safeEvent = escapeHtml(eventName);

  await transporter.sendMail({
    from: { name: fromName, address: fromEmail },
    to: email,
    subject: `Your Lifeline certificate: ${eventName}`,
    html: `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Your certificate of participation</title>
      </head>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #2C374D; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #3EC6C9; padding: 28px; text-align: center; border-radius: 10px 10px 0 0;">
          <h1 style="color: #ffffff; margin: 0; font-size: 26px;">Certificate of Participation</h1>
        </div>
        <div style="background: #ffffff; padding: 28px; border-radius: 0 0 10px 10px; border: 1px solid #E3E8EC;">
          <p style="font-size: 18px; margin-top: 0;">Hi ${safeName},</p>
          <p>Thank you for joining us at <strong>${safeEvent}</strong> and for starting your health journey with Lifeline.</p>
          <p>Your certificate of participation is attached to this email as a PDF. Download it, save it, and share your moment with us!</p>
          <p style="margin-top: 28px; color: #4A4F4E; font-size: 14px;">
            Stay healthy,<br>
            The Lifeline Team
          </p>
        </div>
      </body>
      </html>
    `,
    text: [
      `Hi ${name},`,
      '',
      `Thank you for joining us at ${eventName} and for starting your health journey with Lifeline.`,
      '',
      'Your certificate of participation is attached to this email as a PDF. Download it, save it, and share your moment with us!',
      '',
      'Stay healthy,',
      'The Lifeline Team',
    ].join('\n'),
    attachments: [{ filename: 'Lifeline-Certificate.pdf', content: pdf, contentType: 'application/pdf' }],
  });
};

/** Tells the company that someone applied for a job. Details and CV stay in the admin panel. Throws when sending fails. */
export const sendNewApplicationEmail = async (jobTitle: string, applicant: string): Promise<void> => {
  const adminUrl = process.env.ADMIN_URL || 'https://admin.makelifeline.com';
  await createTransporter({ quiet: true }).sendMail({
    from: { name: process.env.EMAIL_FROM_NAME || 'Lifeline', address: process.env.EMAIL_FROM_EMAIL || 'no-reply@yourapp.com' },
    to: process.env.CAREERS_EMAIL || 'info@makelifeline.com',
    subject: `New application: ${jobTitle}`,
    html: `
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #2C374D; max-width: 600px; margin: 0 auto; padding: 20px;">
        <h1 style="font-size: 22px;">New job application</h1>
        <p><strong>${escapeHtml(applicant)}</strong> applied for <strong>${escapeHtml(jobTitle)}</strong>.</p>
        <p>To see the answers and the CV, open <a href="${escapeHtml(adminUrl)}">the admin panel</a> and go to Careers.</p>
      </body>
    `,
    text: `${applicant} applied for ${jobTitle}.\n\nTo see the answers and the CV, open the admin panel (${adminUrl}) and go to Careers.`,
  });
};

export interface ApplicantEmail {
  email: string;
  fullName: string;
  jobTitle: string;
  hasResume: boolean;
}

/** To the applicant: "received" when they apply, "selected" when the admin picks them. Replies reach the company. Throws when sending fails. */
export const sendApplicantEmail = async (
  kind: 'received' | 'selected',
  { email, fullName, jobTitle, hasResume }: ApplicantEmail,
): Promise<void> => {
  const { subject, heading, lines } = {
    received: {
      subject: 'We have received your application',
      heading: 'Application received',
      lines: [
        'Thank you for applying to Lifeline. We have received your application.',
        `Our team is reviewing your ${hasResume ? 'CV and answers' : 'application'} and will update you soon by email. You do not need to do anything for now.`,
      ],
    },
    selected: {
      subject: 'Congratulations! You have been selected',
      heading: 'You have been selected',
      lines: [
        'Congratulations! We have reviewed your application and are happy to tell you that you have been selected.',
        'Our team will contact you soon with the next steps. If you have a question, just reply to this email.',
      ],
    },
  }[kind];

  await createTransporter({ quiet: true, timeoutMs: 8000 }).sendMail({
    from: { name: process.env.EMAIL_FROM_NAME || 'Lifeline', address: process.env.EMAIL_FROM_EMAIL || 'no-reply@yourapp.com' },
    to: email,
    replyTo: process.env.CAREERS_EMAIL || 'info@makelifeline.com',
    subject: `${subject}: ${jobTitle}`,
    html: `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>${heading}</title>
      </head>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #2C374D; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #1F7A7D; padding: 28px; text-align: center; border-radius: 10px 10px 0 0;">
          <h1 style="color: #ffffff; margin: 0; font-size: 26px;">${heading}</h1>
        </div>
        <div style="background: #ffffff; padding: 28px; border-radius: 0 0 10px 10px; border: 1px solid #E3E8EC;">
          <p style="font-size: 18px; margin-top: 0;">Hi ${escapeHtml(fullName)},</p>
          <p>${lines[0]}</p>
          <p style="background: #F1F9F9; padding: 12px 16px; border-radius: 8px;">Position: <strong>${escapeHtml(jobTitle)}</strong></p>
          <p>${lines[1]}</p>
          <p style="margin-top: 28px; color: #4A4F4E; font-size: 14px;">Best regards,<br>The Lifeline Team</p>
        </div>
      </body>
      </html>
    `,
    text: [`Hi ${fullName},`, lines[0], `Position: ${jobTitle}`, lines[1], 'Best regards,\nThe Lifeline Team'].join('\n\n'),
  });
};
