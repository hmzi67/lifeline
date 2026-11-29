// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AiGeneratorComponent from './AiGeneratorComponent';

// vi.mock is hoisted above the imports, so the page gets this service.
const { aiGeneratorService } = vi.hoisted(() => ({
  aiGeneratorService: { status: vi.fn(), listBatches: vi.fn(), createBatch: vi.fn() },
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
