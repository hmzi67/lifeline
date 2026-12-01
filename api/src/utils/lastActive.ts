import { prisma } from '../config/database.js';

/** How often a user's last-active time is saved at most: every signed-in request would be too many writes. */
const SAVE_EVERY_MS = 10 * 60 * 1000;

// Last save per user. The API is a single process, so memory is enough; after a restart the next
// request just saves again.
const lastSaved = new Map<string, number>();

/** Notes that the user is using the app or site now (shown in the admin's Users list). Never throws. */
export const markActive = (userId: string, now = Date.now()): void => {
  const previous = lastSaved.get(userId);
  if (previous !== undefined && now - previous < SAVE_EVERY_MS) return;
  lastSaved.set(userId, now);
  // Keep the map from growing without end on a long-running process.
  if (lastSaved.size > 50_000) lastSaved.clear();
  try {
    Promise.resolve(prisma.user.update({ where: { id: userId }, data: { lastActiveAt: new Date(now) }, select: { id: true } }))
      .catch(() => lastSaved.delete(userId));
  } catch {
    lastSaved.delete(userId);
  }
};

/** For tests. */
export const resetLastActive = () => lastSaved.clear();
