/** The daily calories a plan for each goal is usually written at, as the server sends them. */
export type GoalCalories = Record<string, { min: number; max: number }>;

/**
 * Plain warnings when the calories typed for a batch don't suit a picked goal (2800 kcal a day
 * for weight loss). The batch can still be started; the admin may mean it. Same rule as the
 * server's calorieGoalWarning.
 */
export const calorieWarnings = (
    goals: string[],
    caloriesMin: string,
    caloriesMax: string,
    usual: GoalCalories | undefined,
    label: (goal: string) => string,
): string[] => {
    const [min, max] = [Number(caloriesMin), Number(caloriesMax)];
    if (!usual || !caloriesMin.trim() || !caloriesMax.trim() || !Number.isFinite(min) || !Number.isFinite(max)) return [];
    const middle = Math.round((min + max) / 2);
    return goals.flatMap((goal) => {
        const range = usual[goal];
        if (!range || (middle >= range.min && middle <= range.max)) return [];
        return [`About ${middle} kcal a day is ${middle < range.min ? 'low' : 'high'} for a “${label(goal)}” plan (usually ${range.min}-${range.max}).`];
    });
};

/** "Usually 1400-2000 for Lose weight" under the empty calorie boxes, or the general hint. */
export const usualCaloriesHint = (goals: string[], usual: GoalCalories | undefined, label: (goal: string) => string): string | null => {
    const known = goals.filter((goal) => usual?.[goal]);
    if (!usual || !known.length) return null;
    return `Usual: ${known.map((goal) => `${usual[goal].min}-${usual[goal].max} for ${label(goal)}`).join('; ')}.`;
};
