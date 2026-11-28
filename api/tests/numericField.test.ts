import { z } from 'zod';
import { numeric } from '../src/validators/fields';

const schema = z.object({ amount: numeric });

describe('numeric field', () => {
  it('accepts counts and sizes, as numbers or numeric strings, and missing values', () => {
    for (const amount of [0, 250, 1.5, '250', '0', null, undefined]) {
      expect(schema.safeParse({ amount }).success).toBe(true);
    }
  });

  it('keeps free text such as reps "8 each side"', () => {
    expect(schema.safeParse({ amount: '8 each side' }).success).toBe(true);
  });

  it('refuses negative values', () => {
    for (const amount of [-1, -0.5, '-500']) {
      expect(schema.safeParse({ amount }).success).toBe(false);
    }
  });
});
