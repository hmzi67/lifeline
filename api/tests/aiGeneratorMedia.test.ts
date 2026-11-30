import { randomBytes } from 'crypto';
import os from 'os';
import path from 'path';

const mockGenerateImage = jest.fn();
const mockCheckImage = jest.fn();
jest.mock('../src/services/aiGenerator/openai', () => ({
  generateImage: (...args: unknown[]) => mockGenerateImage(...args),
  checkImage: (...args: unknown[]) => mockCheckImage(...args),
}));
jest.mock('../src/middleware/upload', () => ({
  getUploadRootPath: () => path.join(os.tmpdir(), 'lifeline-media-test'),
  storedFileName: () => `${Date.now()}-${Math.random().toString(36).slice(2)}.png`,
}));

import sharp from 'sharp';
import { compactPicture, pictureFor } from '../src/services/aiGenerator/media';
import { cookedLook, coverPicture, exercisePicture, foodRoles, implausibleIngredient, ingredientsFromRecipe, mealPicture, visibleAmount } from '../src/services/aiGenerator/picturePrompts';

const signal = new AbortController().signal;
const request = { prompt: 'a squat', expected: 'A squat', size: '1024x1024' as const };

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.AI_IMAGE_CHECK;
  mockGenerateImage.mockResolvedValue({ data: Buffer.from([9]), costUsd: 0.05 });
  mockCheckImage.mockResolvedValue({ matches: true, problem: '', costUsd: 0.001 });
});

describe('generated pictures', () => {
  it('generates a picture and checks it once', async () => {
    const result = await pictureFor('ai_generated', request, signal);
    expect(mockGenerateImage).toHaveBeenCalledWith('a squat', signal, '1024x1024');
    expect(mockCheckImage).toHaveBeenCalledTimes(1);
    expect(result.url).toMatch(/\/uploads\/image\//);
    expect(result.costUsd).toBeCloseTo(0.051);
  });

  it('makes a picture again, naming the problem, when the check finds a mismatch', async () => {
    mockCheckImage.mockResolvedValueOnce({ matches: false, problem: 'It shows four chicken pieces, not one.', costUsd: 0.001 });
    const result = await pictureFor('ai_generated', request, signal);
    expect(mockGenerateImage).toHaveBeenCalledTimes(2);
    expect(mockGenerateImage.mock.calls[1][0]).toContain('The last attempt was wrong: It shows four chicken pieces, not one.');
    expect(result.costUsd).toBeCloseTo(0.101);
    expect(result.note).toMatch(/made again/);
  });

  it('keeps the picture when the check itself fails, and skips the check when turned off', async () => {
    mockCheckImage.mockRejectedValueOnce(new Error('busy'));
    expect((await pictureFor('ai_generated', request, signal)).url).toBeTruthy();
    process.env.AI_IMAGE_CHECK = 'off';
    await pictureFor('ai_generated', request, signal);
    expect(mockCheckImage).toHaveBeenCalledTimes(1);
  });

  it('makes none when the admin uploads them', async () => {
    expect(await pictureFor('admin_upload', request, signal)).toEqual({ url: null, costUsd: 0 });
    expect(mockGenerateImage).not.toHaveBeenCalled();
  });
});

describe('what the pictures are asked to show', () => {
  const dal = mealPicture({
    name: 'Chicken dal chawal',
    cuisine: 'Pakistani',
    ingredients: [
      { name: 'chicken breast, cooked', grams: 150 },
      { name: 'lentils, cooked', grams: 150 },
      { name: 'onion', grams: 60 },
      { name: 'tomato', grams: 120 },
      { name: 'olive oil', grams: 8 },
      { name: 'brown rice, cooked', grams: 180 },
    ],
    recipe: '1. Cook onion and tomato in olive oil until soft. 2. Add lentils and chicken, then warm through with spices. 3. Serve hot with brown rice.',
    portionSize: '1 plate',
  });

  it('a meal: grouped as the recipe cooks it, in everyday amounts, one home serving, no styling', () => {
    const spec = JSON.parse(dal.prompt);
    expect(spec.subject.cooked_together_into_the_dish).toEqual([
      'chicken breast, cooked: 2 palm-sized pieces (150 g)',
      'lentils, cooked: about 1 cup (150 g)',
      'onion: about 60 g (60 g)',
      'tomato: about 120 g (120 g)',
    ]);
    expect(spec.subject.served_alongside).toEqual(['brown rice, cooked: about 1 cup (180 g)']);
    expect(spec.subject.invisible_in_the_cooking).toEqual(['olive oil']);
    expect(spec.scene.setting).toMatch(/steel or white melamine plate/);
    expect(spec.constraints.avoid).toContain('restaurant or advertising styling');
    expect(dal.expected).toContain('Served alongside: brown rice, cooked: about 1 cup (180 g).');
    expect(dal.size).toBe('1024x1024');
  });

  it('says how meat and vegetables look once cooked, so they look real', () => {
    const looks = JSON.parse(dal.prompt).subject.how_each_food_looks_cooked;
    expect(looks['chicken breast, cooked']).toMatch(/simmered in the gravy: soaked through and tinted by its colour/);
    expect(looks.tomato).toMatch(/cooked down until soft: melted into the gravy/);
    expect(JSON.parse(dal.prompt).constraints.avoid).toContain('pale, smooth, rubbery, plastic- or wax-looking meat, or meat with no colour from its cooking');
    expect(cookedLook({ name: 'chicken thigh', grams: 120 }, 'served_alongside', 'Grilled chicken plate', 'Grill the chicken.')).toMatch(/golden-brown searing/);
  });

  it('puts toppings on top and sides beside, by the recipe steps', () => {
    const roles = foodRoles(
      [{ name: 'rolled oats', grams: 55 }, { name: 'banana', grams: 100 }, { name: 'eggs, whole', grams: 100 }],
      '1. Cook oats with milk. 2. Top with banana, then serve with boiled eggs on the side.',
    );
    expect([...roles]).toEqual([['rolled oats', 'in_the_dish'], ['banana', 'on_top'], ['eggs, whole', 'served_alongside']]);
  });

  it('turns grams into what a person sees', () => {
    expect(visibleAmount({ name: 'eggs, whole', grams: 100 })).toBe('2 eggs');
    expect(visibleAmount({ name: 'whole wheat roti', grams: 40 })).toBe('1 roti');
    expect(visibleAmount({ name: 'banana', grams: 100 })).toBe('1 banana');
    expect(visibleAmount({ name: 'cucumber', grams: 70 })).toBe('about 70 g');
  });

  it('shows a usual amount for one that cannot be real (2 g of egg) and warns about it, but not for oil', () => {
    expect(implausibleIngredient({ name: 'eggs, whole', grams: 2 })).toBe(true);
    expect(implausibleIngredient({ name: 'rice, cooked', grams: 3 })).toBe(true);
    expect(implausibleIngredient({ name: 'olive oil', grams: 3 })).toBe(false);
    const oats = mealPicture({ name: 'Oats', ingredients: [{ name: 'rolled oats', grams: 55 }, { name: 'eggs, whole', grams: 2 }] });
    expect(JSON.parse(oats.prompt).subject.cooked_together_into_the_dish).toEqual(['rolled oats: about half a cup (55 g)', 'eggs, whole: a usual home serving']);
    expect(oats.warnings).toEqual(['eggs, whole: 2 g']);
  });

  it('reads the amounts from a recipe', () => {
    expect(ingredientsFromRecipe('- rolled oats: 40 g\n- milk, whole: 200 g\nInstructions:\nCook.')).toEqual([
      { name: 'rolled oats', grams: 40 },
      { name: 'milk, whole', grams: 200 },
    ]);
  });

  it('an exercise: an ordinary adult in modest clothes, correct form, its equipment, camera by position', () => {
    const squat = exercisePicture({ name: 'Goblet Squat', description: 'Hold a dumbbell at the chest and squat.', gender: 'female', equipment: ['dumbbell'], position: 'standing' });
    const spec = JSON.parse(squat.prompt);
    expect(spec.subject.person).toMatch(/woman in loose, modest full-sleeve workout clothes/);
    expect(spec.subject.how_it_is_done).toBe('Hold a dumbbell at the chest and squat.');
    expect(spec.constraints.must_keep).toContain('only this equipment: dumbbell');
    expect(spec.style.camera).toMatch(/from the side at hip height/);
    expect(JSON.parse(exercisePicture({ name: 'Glute Bridge', position: 'floor' }).prompt).style.camera).toMatch(/floor level/);
  });

  it('a cover: a real meal or workout, wide', () => {
    const cover = coverPicture({ name: 'Lahori Table', kind: 'diet', about: 'Traditional', cuisine: 'Pakistani' });
    expect(cover.size).toBe('1536x1024');
    expect(JSON.parse(cover.prompt).subject.food).toBe('a healthy Traditional Pakistani home-cooked meal for one person');
    expect(JSON.parse(coverPicture({ name: 'Leg Day', kind: 'exercise', about: 'Legs' }).prompt).subject.activity).toContain('Legs exercise');
  });
});

describe('smaller pictures', () => {
  it('turns a large PNG into a JPEG no wider than 1280 px', async () => {
    // Random noise compresses badly as PNG, like a photo does.
    const noise = randomBytes(1600 * 900 * 3);
    const png = await sharp(noise, { raw: { width: 1600, height: 900, channels: 3 } }).png().toBuffer();

    const picture = await compactPicture(png, 'image/png');
    const meta = await sharp(picture.data).metadata();

    expect(picture.mimeType).toBe('image/jpeg');
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(1280);
    expect(picture.data.length).toBeLessThan(png.length);
  });

  it('keeps bytes it cannot read as they came', async () => {
    const odd = Buffer.from([1, 2, 3]);
    expect(await compactPicture(odd, 'image/png')).toEqual({ data: odd, mimeType: 'image/png' });
  });
});
