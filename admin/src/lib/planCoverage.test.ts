import { describe, expect, it } from 'vitest';
import { levelChipText, planCostText, suitsCaloriesRange, suitsCaloriesText } from './planCoverage';

describe('which users a diet plan suits', () => {
    it('spans 0.6x to 1.67x of its calories, rounded to 50 kcal', () => {
        expect(suitsCaloriesRange(1600)).toEqual({ min: 950, max: 2650 });
        expect(suitsCaloriesRange(2000)).toEqual({ min: 1200, max: 3350 });
        expect(suitsCaloriesText(2000)).toBe('Suits people who need about 1200–3350 kcal a day');
    });

    it('says nothing for a plan without calories', () => {
        expect(suitsCaloriesRange(null)).toBeNull();
        expect(suitsCaloriesText(0)).toBeNull();
    });
});

describe('Fill the gaps texts', () => {
    it('estimates about $0.10 a plan, plus pictures when AI makes them', () => {
        expect(planCostText(3, 'ai_generated', 0.04)).toBe('About $0.30 for 3 plans, plus pictures (about $0.04 each when made by AI).');
        expect(planCostText(1, 'stock', 0.04)).toBe('About $0.10 for 1 plan (stock pictures are free).');
        expect(planCostText(2, 'admin_upload', 0.04)).toBe('About $0.20 for 2 plans (you add the pictures yourself).');
    });

    it('writes a missing level as a short chip', () => {
        expect(levelChipText({ calories: 1300, users: 12 })).toBe('1300 kcal · 12 users');
        expect(levelChipText({ calories: 2100, users: 1 })).toBe('2100 kcal · 1 user');
    });
});
