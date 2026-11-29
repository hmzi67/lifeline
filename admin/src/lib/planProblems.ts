/**
 * What is wrong with a diet plan before it is saved: days that don't add up to its calories, and
 * meals without macros. The API applies the same rule (api/src/utils/dietPlanProblems.ts).
 */
type Meal = { calories: string; protein: string; carbs: string; fats: string };
type Plan = { caloriesPerDay: string; caloriesMin: string; caloriesMax: string };

/** How far a day may be from the plan's calories (portions are rounded). */
const TOLERANCE = 0.05;

export const planProblems = (plan: Plan, days: { day: number; meals: Meal[] }[]): string[] => {
    const filled = days.filter(({ meals }) => meals.length);
    if (!filled.length) return [];
    const problems: string[] = [];
    const daily = Number(plan.caloriesPerDay) || 0;
    const low = Number(plan.caloriesMin) || daily * (1 - TOLERANCE);
    const high = Number(plan.caloriesMax) || daily * (1 + TOLERANCE);
    if (!low || !high) {
        problems.push('Enter the plan\'s daily calories.');
    } else {
        const off = filled
            .map(({ day, meals }) => ({ day, total: meals.reduce((sum, meal) => sum + (Number(meal.calories) || 0), 0) }))
            .filter(({ total }) => total < Math.floor(low) || total > Math.ceil(high));
        if (off.length) {
            const list = off.slice(0, 3).map(({ day, total }) => `day ${day}: ${total}`).join(', ');
            const stated = plan.caloriesMin && plan.caloriesMax ? `${plan.caloriesMin}-${plan.caloriesMax}` : plan.caloriesPerDay;
            problems.push(`The meals don't add up to ${stated} kcal (${list}${off.length > 3 ? ` and ${off.length - 3} more days` : ''}).`);
        }
    }
    const meals = filled.flatMap((entry) => entry.meals);
    const blank = (value: string) => value.trim() === '';
    const without = meals.filter((meal) => blank(meal.protein) || blank(meal.carbs) || blank(meal.fats)).length;
    if (without) problems.push(`${without} of ${meals.length} meals have no protein, carbs or fat.`);
    return problems;
};
