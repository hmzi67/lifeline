// An ID saved while the other key mode (test or live) was in use, or deleted in Stripe.
export const isMissingInStripe = (error: unknown): boolean =>
  (error as { code?: string } | null)?.code === 'resource_missing';
