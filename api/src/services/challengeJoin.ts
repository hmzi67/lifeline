/**
 * Where a user's request to join a challenge stands (user_challenges.status). Every join
 * needs an admin's approval; a paid challenge is then paid for, which completes the join.
 */
export const JOIN_STATUS = {
  /** Waiting for an admin. */
  PENDING: 'PENDING',
  /** Approved for a paid challenge; the user joins by paying. */
  APPROVED: 'APPROVED',
  /** In the challenge. */
  JOINED: 'JOINED',
  /** Turned down; the user may ask again. */
  REJECTED: 'REJECTED',
} as const;

export type JoinStatus = (typeof JOIN_STATUS)[keyof typeof JOIN_STATUS];
