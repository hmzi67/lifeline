import { z } from 'zod';

// Admin: campus sign-up events (controllers/certificateEventController.ts). Times are ISO strings
// with an offset; the admin page sends Pakistan time (+05:00).

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Must be at most ${max} characters`)
    .nullable()
    .optional()
    // Blank clears it; left out (an update of other fields) keeps it.
    .transform((value) => (value === '' ? null : value));

const eventFields = {
  name: z.string().trim().min(1, 'Name is required').max(150, 'Name must be at most 150 characters'),
  venue: z.string().trim().min(1, 'Venue is required').max(200, 'Venue must be at most 200 characters'),
  startsAt: z.string().datetime({ offset: true, message: 'Start time is not a valid date and time' }),
  endsAt: z.string().datetime({ offset: true, message: 'End time is not a valid date and time' }),
  graceMinutes: z.number().int().min(0, 'Grace period cannot be negative').max(720, 'Grace period can be at most 12 hours'),
  isActive: z.boolean(),
  shareMessage: optionalText(280),
};

export const certificateEventCreateBody = z.object({
  ...eventFields,
  graceMinutes: eventFields.graceMinutes.default(120),
  isActive: eventFields.isActive.default(false),
});
export const certificateEventUpdateBody = z.object(eventFields).partial();
/** Resend takes no body. */
export const noBody = z.object({});
