// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AiGeneratorComponent from './AiGeneratorComponent';

// vi.mock is hoisted above the imports, so the page gets this service.
const { aiGeneratorService } = vi.hoisted(() => ({
  aiGeneratorService: { status: vi.fn(), listBatches: vi.fn(), createBatch: vi.fn(), getBatch: vi.fn(), planPreview: vi.fn(), publish: vi.fn() },
}));
vi.mock('@/services/aiGeneratorService', () => ({ aiGeneratorService }));

const status = {
  openai: true,
  usda: true,
  pixabay: true,
  models: { agent: 'test-model' },
  imageCostUsd: 0.02,
  limits: { maxPlansPerBatch: 30, maxCostCapUsd: 100 },
  choices: { dietGoals: ['weight_loss'], dietTypes: ['Traditional'], genders: ['all', 'female', 'male'], levels: ['beginner'], focusAreas: ['Full Body'] },
};

const openDietForm = async () => {
  aiGeneratorService.status.mockResolvedValue(status);
  aiGeneratorService.listBatches.mockResolvedValue([]);
  aiGeneratorService.createBatch.mockResolvedValue({ id: 'batch-1' });
  render(<AiGeneratorComponent />);
  fireEvent.click(await screen.findByRole('button', { name: /Diet plans/ }));
};
const generate = () => fireEvent.click(screen.getByRole('button', { name: /Generate .*diet plans?/ }));
const sentSettings = () => aiGeneratorService.createBatch.mock.calls[0][0].settings;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AI Generator diet form', () => {
  it('sends the daily calorie range and who the plans are for', async () => {
    await openDietForm();
    fireEvent.change(screen.getByPlaceholderText('e.g. 1600'), { target: { value: '1600' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 1900'), { target: { value: '1900' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Female' }));
    generate();

    await waitFor(() => expect(aiGeneratorService.createBatch).toHaveBeenCalled());
    expect(sentSettings()).toMatchObject({ caloriesMin: 1600, caloriesMax: 1900, gender: 'female' });
    expect(sentSettings()).not.toHaveProperty('caloriesPerDay');
  });

  it('makes plans for everyone, with calories from the goal, unless told otherwise', async () => {
    await openDietForm();
    expect(screen.getByRole('radio', { name: 'All' }).getAttribute('aria-checked')).toBe('true');
    generate();

    await waitFor(() => expect(aiGeneratorService.createBatch).toHaveBeenCalled());
    expect(sentSettings()).toMatchObject({ gender: 'all', caloriesMin: undefined, caloriesMax: undefined });
  });

  it('asks for both calories or neither, and min not above max', async () => {
    await openDietForm();
    fireEvent.change(screen.getByPlaceholderText('e.g. 1600'), { target: { value: '1600' } });
    generate();
    expect(await screen.findByText('Enter both min and max calories, or leave both empty.')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('e.g. 1900'), { target: { value: '1400' } });
    generate();
    expect(await screen.findByText('Min calories must not be more than max calories.')).toBeTruthy();
    expect(aiGeneratorService.createBatch).not.toHaveBeenCalled();
  });
});

describe('AI Generator safety options', () => {
  const full = {
    ...status,
    choices: { ...status.choices, exerciseGoals: ['weight_loss', 'build_muscle'], freeFrom: ['Dairy', 'Gluten', 'Eggs', 'Fish'] },
    goalCalories: { weight_loss: { min: 1400, max: 2000 } },
  };
  const open = async (kind: 'diet' | 'exercise') => {
    aiGeneratorService.status.mockResolvedValue(full);
    aiGeneratorService.listBatches.mockResolvedValue([]);
    aiGeneratorService.createBatch.mockResolvedValue({ id: 'batch-1' });
    render(<AiGeneratorComponent />);
    if (kind === 'diet') fireEvent.click(await screen.findByRole('button', { name: /Diet plans/ }));
    else await screen.findByRole('button', { name: /Exercise plans/ });
  };

  it('makes diet plans free of the ticked foods', async () => {
    await open('diet');
    fireEvent.click(screen.getByRole('button', { name: 'Dairy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Eggs' }));
    generate();

    await waitFor(() => expect(aiGeneratorService.createBatch).toHaveBeenCalled());
    expect(sentSettings().freeFrom).toEqual(['Dairy', 'Eggs']);
  });

  it('warns when the calories do not suit the goal, and still lets the batch start', async () => {
    await open('diet');
    expect(screen.getByText(/Usual: 1400-2000 for Lose weight/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('e.g. 1600'), { target: { value: '2700' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 1900'), { target: { value: '2900' } });
    expect(screen.getByRole('alert').textContent).toBe('About 2800 kcal a day is high for a “Lose weight” plan (usually 1400-2000).');
    generate();
    await waitFor(() => expect(aiGeneratorService.createBatch).toHaveBeenCalled());
  });

  it('sends who exercise plans are for, and keeps beginners to 4 days a week', async () => {
    await open('exercise');
    expect(screen.getByRole('radio', { name: 'Everyone' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'Lose weight' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Female' }));
    // Weeks and days per week both start at 4; days per week is the second box.
    const days = screen.getAllByDisplayValue('4')[1];
    fireEvent.change(days, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /Generate .*exercise plans?/ }));
    expect(await screen.findByText(/Beginner plans can have at most 4 workout days a week/)).toBeTruthy();
    expect(aiGeneratorService.createBatch).not.toHaveBeenCalled();

    fireEvent.change(days, { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: /Generate .*exercise plans?/ }));
    await waitFor(() => expect(aiGeneratorService.createBatch).toHaveBeenCalled());
    expect(sentSettings()).toMatchObject({ goal: 'weight_loss', gender: 'female', daysPerWeek: 4 });
  });
});

describe('AI Generator weekly free day', () => {
  it('is on by default and can be turned off', async () => {
    await openDietForm();
    const box = screen.getByRole('checkbox', { name: /Weekly free day/ }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(screen.getByText(/Every 7th day of the plan is a free day/)).toBeTruthy();
    generate();
    await waitFor(() => expect(aiGeneratorService.createBatch).toHaveBeenCalled());
    expect(sentSettings().freeDay).toBe(true);

    aiGeneratorService.createBatch.mockClear();
    cleanup();
    await openDietForm();
    fireEvent.click(screen.getByRole('checkbox', { name: /Weekly free day/ }));
    generate();
    await waitFor(() => expect(aiGeneratorService.createBatch).toHaveBeenCalled());
    expect(sentSettings().freeDay).toBe(false);
  });
});

describe('AI Generator publishing', () => {
  const batch = {
    id: 'batch-1',
    kind: 'diet',
    status: 'completed',
    mediaSource: 'stock',
    settings: { goals: ['weight_loss'], dietTypes: ['Traditional'] },
    planCount: 2,
    costCapUsd: 2,
    costUsd: 0.1,
    createdAt: '2026-11-30T10:00:00Z',
    finishedAt: '2026-11-30T10:05:00Z',
    plans: [
      { id: 'p1', name: 'Desi Light', status: 'draft', image: 'http://x/uploads/image/c1.jpg', description: 'd' },
      { id: 'p2', name: 'Lentil Week', status: 'draft', image: 'http://x/uploads/image/c2.jpg', description: 'd' },
    ],
    jobs: [
      { id: 'j1', position: 0, status: 'needs_attention', spec: { kind: 'diet', goal: 'weight_loss', dietType: 'Traditional' }, attempts: 1, resultPlanId: 'p1', costUsd: 0.05, log: [], errorMessage: '2 meals have no picture yet.', reviewData: { missingPictures: ['Daal chawal', 'Aloo paratha'] }, startedAt: null, finishedAt: null },
      { id: 'j2', position: 1, status: 'succeeded', spec: { kind: 'diet', goal: 'weight_loss', dietType: 'Traditional' }, attempts: 1, resultPlanId: 'p2', costUsd: 0.05, log: [], errorMessage: null, reviewData: {}, startedAt: null, finishedAt: null },
    ],
  };
  const meal = (id: string, name: string, image: string | null) => ({ id, mealType: 'Lunch', name, calories: 500, protein: 20, carbs: 60, fats: 15, portionSize: '300 g', image, recipe: null });

  const openBatch = async () => {
    aiGeneratorService.status.mockResolvedValue(status);
    aiGeneratorService.listBatches.mockResolvedValue([batch]);
    aiGeneratorService.getBatch.mockResolvedValue(batch);
    aiGeneratorService.publish.mockResolvedValue({ plans: 2, exercises: 0 });
    render(<AiGeneratorComponent />);
    fireEvent.click(await screen.findByRole('button', { name: /Lose weight/ }));
    return screen.findByRole('button', { name: /Publish all drafts/ });
  };

  it('lists the meals that still have no picture before publishing', async () => {
    // Since the plan was made, an admin added the paratha picture; the daal still has none.
    aiGeneratorService.planPreview.mockResolvedValue({
      kind: 'diet',
      id: 'p1',
      name: 'Desi Light',
      status: 'draft',
      image: 'http://x/uploads/image/c1.jpg',
      days: [{ dayNumber: 1, meals: [meal('m1', 'Daal chawal', null), meal('m2', 'Aloo paratha', 'http://x/uploads/image/p.jpg')] }],
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

    fireEvent.click(await openBatch());

    await waitFor(() => expect(confirm).toHaveBeenCalled());
    const question = confirm.mock.calls[0][0] as string;
    expect(question).toMatch(/Publish 2 plans\?/);
    expect(question).toContain('These still have no picture, so the app shows an empty space instead:\n• “Desi Light”: Daal chawal');
    expect(question).not.toContain('Aloo paratha');
    expect(question).not.toContain('Lentil Week');
    // Only the plan that had missing pictures is looked at again.
    expect(aiGeneratorService.planPreview).toHaveBeenCalledTimes(1);
    expect(aiGeneratorService.publish).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('says nothing about pictures once they have all been added', async () => {
    aiGeneratorService.planPreview.mockResolvedValue({
      kind: 'diet',
      id: 'p1',
      name: 'Desi Light',
      status: 'draft',
      image: 'http://x/uploads/image/c1.jpg',
      days: [{ dayNumber: 1, meals: [meal('m1', 'Daal chawal', 'http://x/uploads/image/d.jpg')] }],
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);

    fireEvent.click(await openBatch());

    await waitFor(() => expect(aiGeneratorService.publish).toHaveBeenCalledWith('batch-1', undefined));
    expect(confirm.mock.calls[0][0]).not.toMatch(/no picture/);
    confirm.mockRestore();
  });
});
