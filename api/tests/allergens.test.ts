import { allergensOf, ingredientsFromRecipe, userExclusions } from '../src/utils/allergens';

describe('allergensOf', () => {
  it('finds dairy, gluten, eggs and fish in ingredient names', () => {
    expect(allergensOf(['chicken breast, cooked', 'roti', 'raita'])).toEqual(['Dairy', 'Gluten']);
    expect(allergensOf(['egg, whole, raw', 'paratha', 'oil, vegetable', 'yogurt, plain, whole milk'])).toEqual(['Dairy', 'Gluten', 'Eggs']);
    expect(allergensOf(['salmon, cooked', 'rice, cooked', 'spinach'])).toEqual(['Fish']);
    expect(allergensOf(['masoor dal, cooked', 'rice, cooked', 'chicken thigh, cooked'])).toEqual([]);
  });

  it('knows the local names', () => {
    expect(allergensOf(['dahi', 'atta'])).toEqual(['Dairy', 'Gluten']);
    expect(allergensOf(['anda bhurji'])).toEqual(['Eggs']);
    expect(allergensOf(['machli ka salan'])).toEqual(['Fish']);
    expect(allergensOf(['ghee'])).toEqual(['Dairy']);
  });

  it('is not fooled by look-alikes', () => {
    expect(allergensOf(['coconut milk', 'peanut butter', 'butternut squash'])).toEqual([]);
    expect(allergensOf(['chickpea flour', 'rice noodles', 'buckwheat'])).toEqual([]);
    expect(allergensOf(['eggplant, grilled'])).toEqual([]);
    // "cod" in avocado, "bun" in bundle, "rye" in fryer.
    expect(allergensOf(['avocado', 'a bundle of herbs', 'air fryer potatoes'])).toEqual([]);
  });

  it('reads a meal name when that is all there is', () => {
    expect(allergensOf(['Day 1 Greek yogurt parfait'])).toEqual(['Dairy']);
    expect(allergensOf(['Day 9 Smoked salmon rye toast'])).toEqual(['Gluten', 'Fish']);
    expect(allergensOf(['Day 2 Spinach mushroom omelette'])).toEqual(['Eggs']);
    expect(allergensOf(['Day 3 Apple cinnamon oats'])).toEqual(['Gluten']);
  });
});

describe('userExclusions', () => {
  it('reads the onboarding answer', () => {
    expect(userExclusions(['Dairy', 'Fish'])).toEqual(['Dairy', 'Fish']);
    expect(userExclusions(['Gluten', 'Eggs'])).toEqual(['Gluten', 'Eggs']);
    expect(userExclusions(['I eat everything'])).toEqual([]);
    expect(userExclusions(null)).toEqual([]);
  });
});

describe('ingredientsFromRecipe', () => {
  it('reads the list the generator writes', () => {
    const recipe = 'Ingredients:\n- chicken breast, cooked: 255 g\n- roti: 115 g\n- raita: 140 g\n\nInstructions:\n1. Grill the chicken for 20 minutes.';
    expect(ingredientsFromRecipe(recipe)).toEqual([{ name: 'chicken breast, cooked', grams: 255 }, { name: 'roti', grams: 115 }, { name: 'raita', grams: 140 }]);
  });
  it('has nothing for a recipe without a list', () => {
    expect(ingredientsFromRecipe('Portion walnuts and pear for a steady-energy snack.')).toBeNull();
    expect(ingredientsFromRecipe(null)).toBeNull();
  });
});
