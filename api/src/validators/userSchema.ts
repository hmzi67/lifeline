import { z } from 'zod';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../utils/passwordPolicy.js';

export const createUserSchema = z.object({
    body: z.object({
        email: z.string().email(),
        password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
        name: z.string().min(2)
    })
});

export const updateUserSchema = z.object({
    params: z.object({
        id: z.string().uuid()
    }),
    body: z.object({
        email: z.string().email().optional(),
        name: z.string().min(2).optional()
    })
});