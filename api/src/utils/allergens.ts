/**
 * The foods a user can exclude in the app (onboarding "Exclusion" screen), found in a meal's
 * ingredient names or, for older plans, its name and recipe text.
 *
 * Erring on the careful side: a food that often holds the allergen counts as holding it (oats and
 * soy sauce for gluten, mayonnaise for eggs), because a plan wrongly hidden costs little and a
 * plan wrongly shown can make someone ill.
 */
export const ALLERGENS = ['Dairy', 'Gluten', 'Eggs', 'Fish'] as const;
export type Allergen = (typeof ALLERGENS)[number];

/** Words that look like the allergen but aren't; removed before looking. */
const NOT: Record<Allergen, string[]> = {
  Dairy: [
    'coconut milk', 'almond milk', 'soy milk', 'soya milk', 'oat milk', 'rice milk', 'cashew milk', 'coconut cream', 'coconut yogurt', 'coconut butter',
    'peanut butter', 'almond butter', 'cashew butter', 'nut butter', 'seed butter', 'cocoa butter', 'butter beans', 'butter bean', 'butternut', 'cream of tartar',
  ],
  Gluten: [
    'chickpea flour', 'gram flour', 'rice flour', 'almond flour', 'coconut flour', 'corn flour', 'cornflour', 'corn tortilla', 'buckwheat', 'rice noodles', 'rice noodle',
    'rice cake', 'rice cakes', 'gluten free', 'gluten-free',
  ],
  Eggs: ['eggplant', 'egg plant'],
  Fish: [],
};

const WORDS: Record<Allergen, string[]> = {
  Dairy: [
    'milk', 'doodh', 'dahi', 'yogurt', 'yoghurt', 'curd', 'raita', 'lassi', 'paneer', 'cheese', 'butter', 'makhan', 'ghee', 'cream', 'malai', 'khoya', 'kheer', 'whey',
    'feta', 'mozzarella', 'parmesan', 'ricotta', 'halloumi', 'cheddar', 'kefir', 'custard', 'labneh', 'buttermilk', 'chaas', 'parfait', 'milkshake', 'latte',
  ],
  Gluten: [
    'wheat', 'atta', 'maida', 'flour', 'roti', 'chapati', 'chapatti', 'naan', 'paratha', 'puri', 'kulcha', 'bread', 'toast', 'pita', 'bun', 'bagel', 'croissant', 'pasta',
    'noodles', 'noodle', 'spaghetti', 'macaroni', 'lasagna', 'lasagne', 'couscous', 'semolina', 'suji', 'sooji', 'barley', 'rye', 'bulgur', 'dalia', 'cracker', 'crackers',
    'biscuit', 'biscuits', 'tortilla', 'wrap', 'burrito', 'sandwich', 'samosa', 'seitan', 'vermicelli', 'seviyan', 'oats', 'oat', 'oatmeal', 'muesli', 'granola', 'cereal',
    'pancake', 'pancakes', 'waffle', 'muffin', 'cake', 'cookie', 'cookies', 'pizza', 'breadcrumbs', 'dumpling', 'dumplings', 'soy sauce', 'porridge',
  ],
  Eggs: ['egg', 'eggs', 'anda', 'anday', 'omelette', 'omelet', 'frittata', 'mayonnaise', 'mayo', 'meringue', 'bhurji'],
  Fish: [
    'fish', 'machli', 'machhli', 'salmon', 'tuna', 'cod', 'trout', 'sardine', 'sardines', 'mackerel', 'tilapia', 'anchovy', 'anchovies', 'hilsa', 'rohu', 'pomfret',
    'bass', 'haddock', 'halibut', 'snapper', 'prawn', 'prawns', 'shrimp', 'crab', 'lobster', 'seafood',
  ],
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Whole words only: "bun" must not match "bundle", nor "cod" "avocado".
const matcher = (words: string[]) => new RegExp(`(^|[^a-z])(${words.map(escape).join('|')})(?![a-z])`);
const HAS = Object.fromEntries(ALLERGENS.map((allergen) => [allergen, matcher(WORDS[allergen])])) as Record<Allergen, RegExp>;
const SKIP = Object.fromEntries(ALLERGENS.map((allergen) => [allergen, NOT[allergen].length ? new RegExp(NOT[allergen].map(escape).join('|'), 'g') : null])) as Record<Allergen, RegExp | null>;

/** The excluded foods these texts (ingredient names, a meal name, a recipe) mention. */
export const allergensOf = (texts: Array<string | null | undefined>): Allergen[] => {
  const text = texts.filter(Boolean).join(' \n ').toLowerCase();
  return ALLERGENS.filter((allergen) => HAS[allergen].test(SKIP[allergen] ? text.replace(SKIP[allergen]!, ' ') : text));
};

/**
 * The foods a user excludes, from their onboarding answer ("Dairy", "Gluten", "Eggs", "Fish";
 * "I eat everything" and anything else mean none).
 */
export const userExclusions = (answers: string[] | null | undefined): Allergen[] => {
  const text = (answers ?? []).join(' ').toLowerCase();
  return ALLERGENS.filter((allergen) => {
    if (allergen === 'Dairy') return /dairy|milk|lactose/.test(text);
    if (allergen === 'Gluten') return /gluten|wheat/.test(text);
    if (allergen === 'Eggs') return /egg/.test(text);
    return /fish|seafood/.test(text);
  });
};

/** The ingredient list of a recipe saved as "- name: 120 g" lines, or null when it has none. */
export const ingredientsFromRecipe = (recipe: string | null | undefined): { name: string; grams: number }[] | null => {
  const items = [...(recipe ?? '').matchAll(/^\s*-\s*(.+?):\s*(\d+(?:\.\d+)?)\s*g\s*$/gim)].map((line) => ({ name: line[1].trim(), grams: Number(line[2]) }));
  return items.length ? items : null;
};

type MealText = { name: string; recipe?: string | null; ingredients?: unknown };
export type Ingredient = { name: string; grams: number };

const asIngredients = (value: unknown): Ingredient[] | null =>
  Array.isArray(value) && value.length && value.every((item) => item && typeof item.name === 'string') ? (value as Ingredient[]) : null;

/**
 * What a meal is made of and which excluded foods it holds. With an ingredient list (saved, or
 * read from the recipe) the answer is complete; without one only the meal's name and recipe text
 * can be searched, so `known` is false.
 */
export const mealAllergens = (meal: MealText): { ingredients: Ingredient[] | null; allergens: Allergen[]; known: boolean } => {
  const ingredients = asIngredients(meal.ingredients) ?? ingredientsFromRecipe(meal.recipe);
  // The name is always read too: "Egg paratha" says more than a list that calls the egg "anda".
  const allergens = allergensOf(ingredients ? [meal.name, ...ingredients.map((item) => item.name)] : [meal.name, meal.recipe]);
  return { ingredients, allergens, known: !!ingredients };
};

/** A plan's allergens from its meals; `allergensChecked` only when every meal's ingredients are known. */
export const planAllergens = (meals: MealText[]): { allergens: Allergen[]; allergensChecked: boolean } => {
  const read = meals.map(mealAllergens);
  const found = new Set(read.flatMap((meal) => meal.allergens));
  return { allergens: ALLERGENS.filter((allergen) => found.has(allergen)), allergensChecked: meals.length > 0 && read.every((meal) => meal.known) };
};
