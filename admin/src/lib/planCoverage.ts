/**
 * Plain-language helpers for the AI Generator's "Plan coverage" table and for diet plans' calorie
 * fit. App users see a diet plan with every portion fitted to their own daily calories; the
 * meals still look normal from 0.6x to 1.67x of what the plan was written for (the server's
 * coverage uses the same band).
 */

const LOW = 0.6;
const HIGH = 1.67;

/** The daily calories a plan of `calories` suits, rounded to 50 kcal, or null without calories. */
export const suitsCaloriesRange = (calories: number | null | undefined): { min: number; max: number } | null => {
    if (!calories || calories <= 0) return null;
    return { min: Math.round((calories * LOW) / 50) * 50, max: Math.round((calories * HIGH) / 50) * 50 };
};

/** "Suits people who need about 1000-2700 kcal a day", or null without calories. */
export const suitsCaloriesText = (calories: number | null | undefined): string | null => {
    const range = suitsCaloriesRange(calories);
    return range ? `Suits people who need about ${range.min}–${range.max} kcal a day` : null;
};

/** What one diet plan costs the AI to write and check, roughly (pictures not counted). */
export const COST_PER_PLAN_USD = 0.1;

/**
 * "About $0.30 for 3 plans, plus pictures (about $0.02 each when made by AI)." for the Fill the
 * gaps prefill. Stock pictures are free; with "I will upload" there are none.
 */
export const planCostText = (plans: number, mediaSource: string, imageCostUsd: number | undefined): string => {
    const text = `About $${(plans * COST_PER_PLAN_USD).toFixed(2)} for ${plans} plan${plans === 1 ? '' : 's'}`;
    if (mediaSource === 'admin_upload') return `${text} (you add the pictures yourself).`;
    if (mediaSource === 'stock') return `${text} (stock pictures are free).`;
    return `${text}, plus pictures (about $${(imageCostUsd ?? 0.02).toFixed(2)} each when made by AI).`;
};

/** "1300 kcal · 12 users" for one missing calorie level. */
export const levelChipText = (level: { calories: number; users: number }) => `${level.calories} kcal · ${level.users} user${level.users === 1 ? '' : 's'}`;
