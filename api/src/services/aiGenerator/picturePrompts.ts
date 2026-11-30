/**
 * What the image model is asked to draw. Pictures must look like the real thing the user makes or
 * does: one home serving with exactly the plan's foods in amounts a person recognises, or an
 * ordinary adult doing the exercise correctly. Earlier pictures looked unlike the meal (a dal
 * chawal with four chicken legs for one 150 g serving) because the prompt only had a name.
 *
 * Prompts follow the structured layout gpt-image-2 follows best (type, goal, subject, scene,
 * lighting, style, constraints with must_keep / avoid). Each picture also comes with `expected`,
 * a plain summary the picture check compares the result against.
 */
import type { ImageSize } from './openai.js';

export type MealIngredient = { name: string; grams: number };
export type PictureRequest = {
  prompt: string;
  expected: string;
  size: ImageSize;
  /** Plan data that looks wrong (2 g of egg); the picture shows a usual amount instead. */
  warnings?: string[];
};

/** "- chicken breast, cooked: 120 g" lines at the top of a generated recipe. */
export const ingredientsFromRecipe = (recipe: string | null | undefined): MealIngredient[] =>
  [...(recipe ?? '').matchAll(/^- (.+?): (\d+(?:\.\d+)?) ?(?:g|grams)$/gm)].map((m) => ({ name: m[1].trim(), grams: Number(m[2]) }));

/** The recipe's method (everything but its ingredient lines and headings), so the picture shows the dish as cooked. */
export const recipeSteps = (recipe: string | null | undefined): string =>
  (recipe ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('- ') && !/^(ingredients|instructions|method)\s*:?$/i.test(line))
    .join(' ')
    .slice(0, 500);

/** Foods too small to see (oil, spices, salt): cooked in, never drawn on their own. */
const INVISIBLE = /\b(oil|ghee|butter|salt|pepper|spice|masala|cumin|turmeric|chili|chilli|garlic|ginger|herb|coriander|mint|lemon juice|vinegar|baking|yeast|sugar|honey|sauce|stock|water)\b/i;

/**
 * How one piece or one everyday measure of a food weighs, so grams become what a person sees
 * ("2 eggs", "1 roti", "about 1 cup"). The first matching row wins; order specific before general.
 */
const MEASURES: { match: RegExp; grams: number; one: string; many: string }[] = [
  { match: /\begg/i, grams: 50, one: 'egg', many: 'eggs' },
  { match: /\b(roti|chapati|phulka)/i, grams: 40, one: 'roti', many: 'rotis' },
  { match: /\bparatha/i, grams: 80, one: 'paratha', many: 'parathas' },
  { match: /\bnaan/i, grams: 90, one: 'naan', many: 'naans' },
  { match: /\b(bread|toast)/i, grams: 30, one: 'slice of bread', many: 'slices of bread' },
  { match: /\bbanana/i, grams: 120, one: 'banana', many: 'bananas' },
  { match: /\b(apple|orange|pear|guava)/i, grams: 180, one: 'medium fruit', many: 'medium fruits' },
  { match: /\b(date|khajoor)/i, grams: 8, one: 'date', many: 'dates' },
  { match: /\b(almond|walnut|cashew|pistachio|peanut|nut)/i, grams: 1.2, one: 'nut', many: 'nuts' },
];
const CUP_FOODS = /\b(rice|chawal|pulao|biryani|oats|porridge|daliya|dal|lentil|chana|chickpea|bean|rajma|lobia|curry|salan|stew|soup|yogurt|yoghurt|dahi|raita|milk|lassi|smoothie|quinoa|pasta|noodle|vegetable|sabzi|salad)/i;
const MEAT = /\b(chicken|mutton|beef|lamb|fish|salmon|trout|cod|tuna|prawn|shrimp|turkey|keema|kofta|kebab|tikka|paneer|tofu|tempeh)/i;

/** What an amount looks like on the plate ("2 eggs", "about 1 cup", "one palm-sized piece"). */
export const visibleAmount = (item: MealIngredient): string => {
  const measure = MEASURES.find((row) => row.match.test(item.name));
  if (measure) {
    const count = Math.max(1, Math.round(item.grams / measure.grams));
    return `${count} ${count === 1 ? measure.one : measure.many}`;
  }
  if (MEAT.test(item.name)) {
    const pieces = Math.max(1, Math.round(item.grams / 100));
    return pieces === 1 ? 'one palm-sized piece' : `${pieces} palm-sized pieces`;
  }
  if (CUP_FOODS.test(item.name)) {
    const cups = Math.round((item.grams / 160) * 2) / 2;
    return cups <= 0.5 ? 'about half a cup' : `about ${cups} cup${cups === 1 ? '' : 's'}`;
  }
  return `about ${Math.round(item.grams)} g`;
};

/**
 * A food listed with too little to be what its name says: 2 g of egg or 5 g of rice is a data
 * error, not a serving, and the picture would copy it. Invisible foods (oil, spices) are fine.
 */
export const implausibleIngredient = (item: MealIngredient): boolean => {
  if (INVISIBLE.test(item.name)) return false;
  const measure = MEASURES.find((row) => row.match.test(item.name));
  if (measure && measure.grams >= 20) return item.grams < measure.grams * 0.4;
  return item.grams < 5;
};

/** The words of a food's name that a recipe would use for it ("brown rice, cooked" -> brown, rice). */
const foodWords = (name: string) =>
  name
    .split(',')[0]
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length > 2 && !/^(whole|cooked|raw|fresh|dried|boiled|plain|low|fat|full|skim|lean|large|small|medium)$/.test(word))
    .map((word) => word.replace(/(es|s)$/, ''));

type Role = 'in_the_dish' | 'served_alongside' | 'on_top';

/**
 * Where each food ends up, read from the recipe's steps: cooked together into the dish (onion and
 * tomato in a dal), served beside it (rice "served with" it) or put on top (banana on oats). Earlier
 * pictures drew every listed food as its own pile on the plate.
 */
export const foodRoles = (items: MealIngredient[], recipe: string | null | undefined): Map<string, Role> => {
  const steps = recipeSteps(recipe)
    // Numbered steps, sentences, and "..., then ..." (a step that tops and serves does both).
    .split(/(?:^|\s)\d+\.\s+|(?<=\.)\s+|,?\s+then\s+/)
    .map((step) => step.toLowerCase())
    .filter(Boolean);
  // A step is what its leading verb says ("Serve with boiled eggs on the side" serves; "boiled" doesn't cook).
  const kindOf = (step: string): 'cook' | 'serve' | 'top' | null => {
    const lead = step.replace(/^[^a-z]+/, '');
    if (/^(top|garnish|sprinkle|drizzle|finish)/.test(lead)) return 'top';
    if (/^(serve|plate|place|put|arrange|pair|enjoy)/.test(lead) || /\b(on the side|alongside|beside it)\b/.test(lead)) return 'serve';
    if (/\b(cook|fry|saut|simmer|boil|stir|mix|blend|add|knead|bake|roast|grill|mash|whisk|combine|toss|soak|heat|warm)/.test(lead)) return 'cook';
    return null;
  };
  const kinds = steps.map((step) => ({ step, kind: kindOf(step) }));
  const roles = new Map<string, Role>();
  for (const item of items) {
    const words = foodWords(item.name);
    const found = new Set(kinds.filter(({ step }) => words.some((word) => step.includes(word))).map(({ kind }) => kind));
    const role: Role = found.has('cook') ? 'in_the_dish' : found.has('top') ? 'on_top' : found.has('serve') ? 'served_alongside' : 'in_the_dish';
    roles.set(item.name, role);
  }
  return roles;
};

const GRAVY_DISH = /\b(curry|salan|karahi|korma|qorma|dal|daal|lentil|stew|handi|qeema|keema|nihari|haleem|masala|gravy|sauce|soup|shorba)/i;
const COOKED_VEG = /\b(tomato|onion|pepper|capsicum|spinach|palak|okra|bhindi|gourd|lauki|eggplant|baingan|cauliflower|gobi|peas|matar|carrot)/i;

/**
 * How a food looks once cooked the way this meal cooks it. Without this, chicken came out pale,
 * smooth and plastic-like and tomato as raw red chunks inside a cooked dal.
 */
export const cookedLook = (item: MealIngredient, role: Role, dish: string, steps: string): string | null => {
  const inGravy = role === 'in_the_dish' && GRAVY_DISH.test(`${dish} ${steps}`);
  if (MEAT.test(item.name)) {
    if (/paneer|tofu/i.test(item.name))
      return inGravy ? 'soft cubes coated and tinted by the gravy, slightly uneven edges' : 'lightly browned, uneven edges, real texture';
    if (/fish|salmon|trout|cod|tuna|prawn|shrimp/i.test(item.name))
      return inGravy ? 'flaky pieces soaked in the gravy, tinted by its colour' : 'flaky flesh with a golden, uneven sear and natural moisture';
    return inGravy
      ? 'bite-sized home-cut pieces simmered in the gravy: soaked through and tinted by its colour, darker browned edges, visible meat fibres and grain, glistening with sauce'
      : 'home-cooked with uneven golden-brown searing, slight char at the edges, visible grain and natural juices, a little oil sheen';
  }
  if (COOKED_VEG.test(item.name) && role === 'in_the_dish')
    return 'cooked down until soft: melted into the gravy or masala, edges broken and wilted, its colour spread through the dish, no crisp or raw pieces';
  if (/\b(rice|chawal|pulao|biryani)/i.test(item.name)) return 'separate, slightly uneven cooked grains with a soft sheen, a few broken grains, as from a home pot';
  if (/\b(roti|chapati|paratha|naan)/i.test(item.name)) return 'home-made: uneven round shape, scattered brown spots and light puffing, soft and slightly folded';
  if (/\begg/i.test(item.name)) return /boil/i.test(steps) ? 'boiled, peeled or halved, real matt egg white and yolk' : 'cooked at home, natural uneven edges';
  return null;
};

/** Everyday tableware and table for a cuisine, so plates look like the user's own. */
const tablewareFor = (cuisine: string | null | undefined) => {
  const c = (cuisine ?? '').toLowerCase();
  if (/pakistan|indian|south asian|desi|bangla/.test(c))
    return 'an everyday steel or white melamine plate and a small bowl for curry, on a plain home dining table; roti, if any, folded at the side';
  if (/arab|middle east|lebanese|turkish|persian/.test(c)) return 'an everyday white ceramic plate on a plain home dining table; bread, if any, at the side';
  if (/chinese|japanese|korean|thai|asian/.test(c)) return 'an everyday bowl and plate with chopsticks or a spoon on a plain home table';
  return 'an everyday white ceramic plate on a plain home dining table';
};

/** One house style for every meal, so a plan's pictures look like one set of photos. */
const MEAL_LOOK = {
  camera: 'phone camera, 45-degree angle, the whole serving in frame, close enough to see textures',
  lighting: 'soft daylight from a window on the left, no flash',
  rendering: 'unedited, true-to-life phone photo of real food: natural imperfections such as oil sheen on the gravy, uneven browning, small crumbs and drips; slight phone-camera grain; not over-sharpened or airbrushed',
};
const PHOTO_AVOID = ['text, labels, logos or watermarks', 'illustration, painting or 3D render look'];

const render = (spec: Record<string, unknown>) => JSON.stringify(spec, null, 2);

/** A meal as it is served at home: only the listed foods, in amounts a person recognises, for one person. */
export const mealPicture = (meal: {
  name: string;
  cuisine?: string | null;
  ingredients?: MealIngredient[];
  portionSize?: string | null;
  /** The recipe; its method decides what is cooked into what (onion in a curry is not a side). */
  recipe?: string | null;
}): PictureRequest => {
  const cuisine = meal.cuisine?.trim() || null;
  const items = (meal.ingredients ?? []).filter((item) => item.grams > 0);
  // A food with an amount that can't be real (2 g of egg) is still shown, in a usual home amount,
  // and named in `warnings` so the plan data can be fixed.
  const amountOf = (item: MealIngredient) => (implausibleIngredient(item) ? 'a usual home serving' : `${visibleAmount(item)} (${Math.round(item.grams)} g)`);
  const seen = items.filter((item) => !INVISIBLE.test(item.name));
  const roles = foodRoles(seen, meal.recipe);
  const listed = (role: Role) => seen.filter((item) => roles.get(item.name) === role).map((item) => `${item.name}: ${amountOf(item)}`);
  const inDish = listed('in_the_dish');
  const alongside = listed('served_alongside');
  const onTop = listed('on_top');
  const cookedIn = items.filter((item) => INVISIBLE.test(item.name)).map((item) => item.name);
  const steps = recipeSteps(meal.recipe);
  const warnings = items.filter(implausibleIngredient).map((item) => `${item.name}: ${item.grams} g`);
  const looks = Object.fromEntries(
    seen.flatMap((item) => {
      const look = cookedLook(item, roles.get(item.name) ?? 'in_the_dish', meal.name, steps);
      return look ? [[item.name, look]] : [];
    }),
  );
  const prompt = render({
    type: 'home food photo',
    goal: `Show a user of a nutrition app exactly what their meal "${meal.name}" looks like when made at home.`,
    subject: {
      dish: meal.name,
      cuisine: cuisine ?? undefined,
      servings: 'one person',
      cooked_together_into_the_dish: inDish.length ? inDish : undefined,
      served_alongside: alongside.length ? alongside : undefined,
      on_top: onTop.length ? onTop : undefined,
      invisible_in_the_cooking: cookedIn.length ? cookedIn : undefined,
      how_each_food_looks_cooked: Object.keys(looks).length ? looks : undefined,
      how_it_is_made: steps || undefined,
      total_serving: meal.portionSize?.trim() || undefined,
    },
    scene: { setting: tablewareFor(cuisine), extras: 'nothing else on the table' },
    lighting: MEAL_LOOK.lighting,
    style: { camera: MEAL_LOOK.camera, rendering: MEAL_LOOK.rendering },
    constraints: {
      must_keep: [
        'foods under cooked_together_into_the_dish are mixed into one cooked dish, never shown raw or as separate piles',
        'foods under served_alongside sit next to the dish, and on_top foods on it',
        'each food in its listed amount and no more',
        'portion size of one ordinary home meal',
      ],
      avoid: ['restaurant or advertising styling', 'garnish, props, extra bowls, drinks or food not listed', 'raw onion or tomato on the side unless listed under served_alongside',
        'raw-looking, bright or crisp tomato and onion pieces inside a cooked dish',
        'pale, smooth, rubbery, plastic- or wax-looking meat, or meat with no colour from its cooking',
        'extra pieces of meat, bread or eggs',
        ...PHOTO_AVOID,
      ],
    },
  });
  const part = (label: string, list: string[]) => (list.length ? ` ${label}: ${list.join('; ')}.` : '');
  const expected =
    `One home serving of "${meal.name}".` +
    part('Cooked together in the dish', inDish) +
    part('Served alongside', alongside) +
    part('On top', onTop) +
    ' A real photo, no text.';
  return { prompt, expected, size: '1024x1024', ...(warnings.length ? { warnings } : {}) };
};

/** Where the camera stands for an exercise, from its position label. */
const cameraFor = (position: string | null | undefined) =>
  position === 'floor'
    ? 'from the side at floor level, the whole body and the mat in frame'
    : position === 'seated'
      ? 'from the front-side at seat height, the whole body and the chair or bench in frame'
      : 'from the side at hip height, the whole body from head to feet in frame';

/** One adult doing the exercise, at its key position, with correct form. */
export const exercisePicture = (exercise: {
  name: string;
  description?: string | null;
  gender?: string | null;
  equipment?: string[];
  position?: string | null;
}): PictureRequest => {
  const who =
    exercise.gender === 'female'
      ? 'an ordinary South Asian adult woman in loose, modest full-sleeve workout clothes and trainers'
      : exercise.gender === 'male'
        ? 'an ordinary South Asian adult man in a plain T-shirt, track trousers and trainers'
        : 'an ordinary South Asian adult in plain, modest workout clothes and trainers';
  const kit = exercise.equipment?.length ? exercise.equipment : [];
  const prompt = render({
    type: 'exercise demonstration photo',
    goal: `Show a fitness app user how "${exercise.name}" looks when done correctly.`,
    subject: {
      person: who,
      exercise: exercise.name,
      how_it_is_done: exercise.description?.trim().slice(0, 400) || undefined,
      moment: 'the key position of the movement (the hardest point), held still',
      equipment: kit.length ? kit : 'none unless the exercise needs it',
    },
    scene: { setting: 'a plain, tidy home room or small gym with a light wall and an exercise mat', extras: 'nothing else in the room' },
    lighting: 'soft, even daylight',
    style: { camera: cameraFor(exercise.position), rendering: 'unedited, true-to-life photo' },
    constraints: {
      must_keep: [
        'correct, safe form for this exercise',
        'natural anatomy: two arms, two legs, five fingers per hand',
        'hands and feet placed as the exercise requires',
        ...(kit.length ? [`only this equipment: ${kit.join(', ')}`] : []),
      ],
      avoid: ['bodybuilder or fitness-model look', 'motion blur or several poses in one picture', 'a different exercise or variation', ...PHOTO_AVOID],
    },
  });
  const expected = `${who.replace(/^an? /, 'An ')} doing "${exercise.name}" with correct form at its key position${kit.length ? `, using ${kit.join(', ')}` : ''}. A real photo, natural anatomy, no text.`;
  return { prompt, expected, size: '1024x1024' };
};

/** A plan's cover: real food or a real workout, wide like the app's plan banner. */
export const coverPicture = (plan: { name: string; kind: 'diet' | 'exercise'; about?: string | null; cuisine?: string | null }): PictureRequest => {
  const about = plan.about?.trim();
  const prompt =
    plan.kind === 'exercise'
      ? render({
          type: 'workout photo',
          goal: `Cover picture for a workout plan called "${plan.name}".`,
          subject: { person: 'an ordinary South Asian adult in plain, modest workout clothes', activity: `${about || 'full body'} exercise with correct form` },
          scene: 'a plain home room or small gym, soft daylight',
          style: { camera: 'wide shot, the whole body in frame, space around the person', rendering: 'unedited, true-to-life photo' },
          constraints: { must_keep: ['correct form', 'natural anatomy'], avoid: ['bodybuilder or fitness-model look', ...PHOTO_AVOID] },
        })
      : render({
          type: 'home food photo',
          goal: `Cover picture for a meal plan called "${plan.name}".`,
          subject: {
            food: `a healthy ${about ? `${about} ` : ''}${plan.cuisine?.trim() ? `${plan.cuisine.trim()} ` : ''}home-cooked meal for one person`,
            // The cover once showed three rotis, a mound of rice, a sabzi and dal (about 1000 kcal).
            portion:
              'one light meal of about 450-550 kcal: EITHER 1 roti OR about 3/4 cup of rice (never both), one small bowl (about 3/4 cup) of dal or curry, ' +
              'and vegetables or salad filling about half the plate; plenty of empty plate visible',
          },
          scene: tablewareFor(plan.cuisine),
          lighting: MEAL_LOOK.lighting,
          style: { camera: 'wide shot of the table from a 45-degree angle', rendering: MEAL_LOOK.rendering },
          constraints: {
            must_keep: ['the portion described, for one person'],
            avoid: ['roti and rice together', 'more than one roti', 'large or family-size servings', 'restaurant or advertising styling', 'garnish and props', ...PHOTO_AVOID],
          },
        });
  const expected = plan.kind === 'exercise' ? 'A real photo of an ordinary adult exercising with correct form, no text.' : 'A real photo of one light home meal for one person: either one roti or a small portion of rice (not both), a small bowl of dal or curry, vegetables. No text.';
  return { prompt, expected, size: '1536x1024' };
};
