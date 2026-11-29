/**
 * "Make this meal again": replaces one meal of a draft diet plan without redoing the plan. The AI
 * writes one new dish for that slot; our code then sets the whole day's portions and runs the same
 * checks as a full save. The best version is always written, and what still fails is listed on the
 * plan, so the admin never pays for a result they can't see.
 */
import { refreshPlanAllergens } from '../planAllergens.js';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { CONTENT_STATUS } from '../../utils/contentStatus.js';
import { RetryJobError } from './batchService.js';
import { genderText, goalText, JOB_STATUS, MediaSource, OPEN_JOB_STATUSES, ReviewData, withOpenProblems } from './constants.js';
import { cuisineName, dietRulebook } from './dietRules.js';
import { fitAndCheckDays, nutritionSourcesOf, recipeText } from './dietTools.js';
import { macroTargets, targetsText } from './macros.js';
import { pictureFor } from './media.js';
import { mealStockSubject } from './stockSearch.js';
import { aiSettings, chat, ChatMessage } from './openai.js';
import { revisedSpec, splitRecipe } from './revise.js';
import { caloriesText, DietSpec } from './validate.js';

const MAX_TRIES = 3;
const TEXT_TIMEOUT_MS = 120_000;
const PICTURE_TIMEOUT_MS = 90_000;

const newMeal = z.object({
  name: z.string().trim().min(2).max(100),
  recipe: z.string().trim().min(10).max(4000),
  ingredients: z.array(z.object({ name: z.string().trim().min(2).max(120), grams: z.number().positive().max(2000) })).min(2).max(20),
});

/** True for a check message about this day ("Day 3: ..." or 'Day 3 "Dal chawal": ...'). */
export const isAboutDay = (problem: string, dayNumber: number) => new RegExp(`^Day ${dayNumber}\\b`).test(problem);

const foodsOf = (ingredients: { name: string }[]) => ingredients.map((i) => i.name.trim().toLowerCase()).sort().join('|');

const SYSTEM =`You are a registered dietitian fixing one meal of a meal plan for the Lifeline nutrition app.
Rules:
- Reply only with JSON: {"name": string, "recipe": string, "ingredients": [{"name": string, "grams": number}]}.
- Ingredients use plain USDA-style names ("chicken breast, cooked", "rolled oats", "olive oil") with grams. The recipe is short numbered preparation steps.
- Our code calculates calories and macros from the ingredients and sets the whole day's portions, so aim roughly and focus on choosing the right dish.
- Follow the rulebook strictly: the meal is a real home dish of the given cuisine that fits the diet type and the meal slot. Never invent fusion meals.
- Name the meal only after what its ingredients contain.`;

type Spec = DietSpec & { cuisine?: string; brief?: string };

export const mealBrief = (
  spec: Spec,
  day: { dayNumber: number; meals: { mealType: string; name: string; ingredients: { name: string; grams: number }[] }[] },
  index: number,
  context: { problems: string[]; otherMeals: string[]; note?: string },
) => {
  const old = day.meals[index];
  return `Plan: goal ${goalText(spec.goal)}, for ${genderText(spec.gender)}, diet type ${spec.dietType}, ${caloriesText(spec)}.
Daily targets: ${targetsText(macroTargets(spec.goal, spec.dietType))}.
${dietRulebook(spec.dietType, spec.cuisine)}
${spec.brief ? `Admin's notes for the plan: ${spec.brief}\n` : ''}
Day ${day.dayNumber} as it is now:
${day.meals.map((meal) => `- ${meal.mealType}: ${meal.name} [${meal.ingredients.map((i) => `${i.name} ${i.grams}g`).join(', ')}]`).join('\n')}

Replace the ${old.mealType} "${old.name}" with a different dish for the same slot. The other meals of the day stay.
${context.problems.length ? `Our checks found these problems with this day; choose the new dish so they go away:\n- ${context.problems.join('\n- ')}\n` : ''}${context.note ? `The admin asks: ${context.note}\n` : ''}${context.otherMeals.length ? `Dishes already used elsewhere in the plan (prefer something else): ${context.otherMeals.join('; ')}\n` : ''}`;
};

export const regenerateMeal = async (batchId: string, planId: string, mealId: string, note?: string) => {
  const batch = await prisma.aiGenerationBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw new RetryJobError('Batch not found', 404);
  if (batch.kind !== 'diet') throw new RetryJobError('Only meals of a diet plan can be made again.', 400);
  const plan = await prisma.dietPlan.findFirst({ where: { id: planId, aiBatchId: batchId }, select: { id: true, status: true } });
  if (!plan) throw new RetryJobError('This plan is not part of the batch', 404);
  if (plan.status !== CONTENT_STATUS.draft) throw new RetryJobError('This plan is already published. Change it on the Diet Plans page.', 409, 'PUBLISHED');
  const job = await prisma.aiGenerationJob.findFirst({ where: { batchId, resultPlanId: planId } });
  if (!job) throw new RetryJobError('This plan is not part of the batch', 404);
  if (OPEN_JOB_STATUSES.includes(job.status)) throw new RetryJobError('This plan is still being made. Wait until it is finished.', 409);
  if (batch.costCapUsd != null && batch.costUsd >= batch.costCapUsd) {
    throw new RetryJobError(`This batch has used its $${batch.costCapUsd.toFixed(2)} spending limit, so no meal can be made again in it.`, 409, 'COST_CAP');
  }

  const day = await prisma.dietPlanDay.findFirst({
    where: { dietId: planId, dietPlanMeals: { some: { id: mealId } } },
    select: { dayNumber: true, dietPlanMeals: { select: { id: true, name: true, recipe: true, mealType: { select: { name: true } } } } },
  });
  const index = day?.dietPlanMeals.findIndex((meal) => meal.id === mealId) ?? -1;
  if (!day || index < 0) throw new RetryJobError('This meal is not part of the plan', 404);

  const meals = day.dietPlanMeals.map((meal) => ({ mealType: meal.mealType?.name ?? '', name: meal.name ?? '', ...splitRecipe(meal.recipe) }));
  const old = meals[index];
  const planMeals = await prisma.dietPlanMeal.findMany({ where: { day: { dietId: planId } }, select: { id: true, name: true, image: true } });
  const spec = revisedSpec((job.spec ?? {}) as Record<string, unknown>) as unknown as Spec;
  const typeNames = (await prisma.mealType.findMany({ select: { name: true } })).map((type) => type.name);
  const review = (job.reviewData ?? {}) as ReviewData;
  const openBefore = review.openProblems ?? [];

  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content: mealBrief(spec, { dayNumber: day.dayNumber, meals }, index, {
        problems: openBefore.filter((problem) => isAboutDay(problem, day.dayNumber)),
        otherMeals: [...new Set(planMeals.map((meal) => (meal.name ?? '').trim()).filter(Boolean))].slice(0, 60),
        note: note?.trim() || undefined,
      }),
    },
  ];

  type Fit = Awaited<ReturnType<typeof fitAndCheckDays>>;
  let best: { fit: Fit; errors: string[] } | null = null;
  let costUsd = 0;
  const signal = AbortSignal.timeout(TEXT_TIMEOUT_MS);
  const addCost = (amount: number) =>
    amount
      ? prisma.$transaction([
          prisma.aiGenerationJob.update({ where: { id: job.id }, data: { costUsd: { increment: amount } } }),
          prisma.aiGenerationBatch.update({ where: { id: batchId }, data: { costUsd: { increment: amount } } }),
        ])
      : Promise.resolve();

  try {
    for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
      const response = await chat({ model: aiSettings().agentModel, messages, json: true, maxOutputTokens: 2000 }, signal);
      costUsd += response.costUsd;
      messages.push(response.message);
      let parsed: ReturnType<typeof newMeal.safeParse> | null = null;
      try {
        parsed = newMeal.safeParse(JSON.parse(response.message.content ?? ''));
      } catch {
        parsed = null;
      }
      if (!parsed?.success) {
        messages.push({ role: 'user', content: 'That reply could not be read. Reply only with the JSON object: name, recipe, and ingredients (each with name and grams, at least 2).' });
        continue;
      }
      const meal = parsed.data;
      const candidate = { days: [{ dayNumber: day.dayNumber, meals: meals.map((existing, i) => (i === index ? { mealType: existing.mealType, ...meal } : existing)) }] };
      const fit = await fitAndCheckDays(spec, candidate, typeNames, signal, { someDays: true });
      const errors = fit.check.errors;
      // The same name with other ingredients is a real change (e.g. a palak paneer that had no
      // spinach); the same name and the same ingredients is the old meal again, and is never saved.
      if (meal.name.toLowerCase() === old.name.toLowerCase() && foodsOf(meal.ingredients) === foodsOf(old.ingredients)) {
        messages.push({ role: 'user', content: `That is the meal being replaced ("${old.name}" with the same ingredients). Reply with a different dish, or change its ingredients, as the JSON object.` });
        continue;
      }
      if (!best || errors.length < best.errors.length) best = { fit, errors };
      if (!errors.length) break;
      messages.push({
        role: 'user',
        content: `With your meal, our checks on the day found:\n- ${errors.join('\n- ')}\nOur code already set the portions, so change the dish or its ingredients. Reply with the new JSON object.`,
      });
    }
  } catch (error) {
    await addCost(costUsd);
    throw new RetryJobError(error instanceof Error && error.name !== 'TimeoutError' ? error.message : 'Making the meal took too long. Please try again.', 502);
  }
  if (!best) {
    await addCost(costUsd);
    throw new RetryJobError("The AI didn't come back with a new meal. Say what should change in the box and try again.", 502);
  }

  const computed = best.fit.days[0];
  const made = computed.meals[index];

  // Same dish elsewhere in the plan: same picture. Otherwise one from the batch's picture source.
  let image = planMeals.find((meal) => meal.id !== mealId && meal.image && (meal.name ?? '').trim().toLowerCase() === made.name.trim().toLowerCase())?.image ?? null;
  let pictureNote = '';
  if (!image && batch.mediaSource !== 'admin_upload') {
    const cuisine = cuisineName(spec.cuisine);
    try {
      const picture = await pictureFor(
        batch.mediaSource as MediaSource,
        {
          prompt: `Realistic overhead food photo of the ${cuisine} home-cooked dish "${made.name}" (made with ${made.ingredients.slice(0, 5).join(', ')}), served the way it is eaten in a ${cuisine} home, in local tableware, natural light. Only this dish and its usual sides. No text.`,
          stock: mealStockSubject(made.name),
        },
        AbortSignal.timeout(PICTURE_TIMEOUT_MS),
      );
      costUsd += picture.costUsd;
      image = picture.url;
    } catch {
      pictureNote = ' No picture could be made; upload one in the preview.';
    }
  }

  const problems = [...openBefore.filter((problem) => !isAboutDay(problem, day.dayNumber)), ...best.errors];
  const sources = new Map((review.nutritionSources ?? []).map((source) => [source.ingredient.trim().toLowerCase(), source]));
  for (const source of nutritionSourcesOf(best.fit.days)) sources.set(source.ingredient.trim().toLowerCase(), source);
  const reviewData: ReviewData = { ...review, nutritionSources: [...sources.values()].sort((a, b) => a.ingredient.localeCompare(b.ingredient)) };
  if (problems.length) reviewData.openProblems = problems;
  else delete reviewData.openProblems;
  const log = [
    ...(Array.isArray(job.log) ? job.log : []),
    { at: new Date().toISOString(), type: 'note', summary: `Day ${day.dayNumber} ${old.mealType}: "${old.name}" was made again as "${made.name}".${pictureNote}`, costUsd },
  ];

  await prisma.$transaction(async (tx) => {
    for (const [i, row] of day.dietPlanMeals.entries()) {
      const meal = computed.meals[i];
      await tx.dietPlanMeal.update({
        where: { id: row.id },
        data: {
          calories: Math.round(meal.kcal),
          portionSize: `${meal.grams} g`,
          protein: meal.protein,
          carbs: meal.carbs,
          fats: meal.fat,
          recipe: recipeText(meal),
          ...(i === index ? { name: meal.name, image } : {}),
        },
      });
    }
    await tx.aiGenerationJob.update({
      where: { id: job.id },
      data: {
        costUsd: { increment: costUsd },
        reviewData: reviewData as Prisma.InputJsonValue,
        log: log as Prisma.InputJsonValue,
        // The still-failing list in the message is only touched when there is, or was, one.
        ...(problems.length || openBefore.length ? { errorMessage: withOpenProblems(job.errorMessage, problems) } : {}),
        ...(problems.length && job.status === JOB_STATUS.succeeded ? { status: JOB_STATUS.needsAttention } : {}),
      },
    });
    await tx.aiGenerationBatch.update({ where: { id: batchId }, data: { costUsd: { increment: costUsd } } });
  });
  // The new dish may hold a food the old one didn't (the recipes above carry the ingredient lists).
  await refreshPlanAllergens(planId);

  return { mealId, name: made.name, dayNumber: day.dayNumber, problems: best.errors, costUsd };
};
