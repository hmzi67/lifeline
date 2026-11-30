import api from '@/lib/axios';

/** Admin API for the AI plan generator (api/src/routes/adminAiGeneratorRoutes.ts). */

export type PlanKind = 'diet' | 'exercise';
/** How a new batch gets its pictures (older batches may show 'stock' or 'stock_or_ai'). */
export type MediaSource = 'ai_generated' | 'admin_upload';
export type BatchStatus = 'queued' | 'running' | 'completed' | 'cancelled';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'needs_attention' | 'failed' | 'cancelled';

export interface GeneratorStatus {
    openai: boolean;
    usda: boolean;
    models: { agent: string; critic: string; image: string };
    imageCostUsd: number;
    /** `genders`, `exerciseGoals` and `freeFrom` are missing from servers older than those choices. */
    choices: { dietGoals: string[]; dietTypes: string[]; genders?: string[]; levels: string[]; focusAreas: string[]; exerciseGoals?: string[]; freeFrom?: string[] };
    /** The daily calories a plan for each goal is usually written at. */
    goalCalories?: Record<string, { min: number; max: number }>;
    limits: { maxPlansPerBatch: number; maxCostCapUsd: number };
}

export interface LogEntry {
    at: string;
    type: 'tool' | 'model' | 'critic' | 'media' | 'note';
    name?: string;
    summary: string;
    costUsd?: number;
}

export interface GenerationJob {
    id: string;
    position: number;
    status: JobStatus;
    spec: Record<string, any>;
    attempts: number;
    resultPlanId: string | null;
    costUsd: number;
    log: LogEntry[];
    errorMessage: string | null;
    /**
     * suggestions: the coach review's optional ideas (older jobs only have them in errorMessage).
     * coachIssues: what the coach review said must be fixed; an exercise plan with these can't be published.
     * missingPictures / missingCover: meals or exercises (and the cover) that had no picture when the plan was made.
     */
    reviewData?: { suggestions?: string[]; coachIssues?: string[]; missingPictures?: string[]; missingCover?: boolean } | null;
    startedAt: string | null;
    finishedAt: string | null;
}

export interface BatchPlan {
    id: string;
    name: string | null;
    status: 'draft' | 'published';
    image: string | null;
    description: string | null;
    /** Diet plans: the daily calories the plan is written for. */
    calories?: number | null;
}

/** One diet goal and gender on the coverage table (api/src/services/aiGenerator/coverage.ts). */
export interface CoverageRow {
    goal: string;
    gender: 'female' | 'male';
    users: number;
    /** Published plans these users can be shown. */
    plans: number;
    /** Users with a plan within 0.6-1.67x of their calories, and within 0.85-1.18x (close fit). */
    covered: number;
    wellCovered: number;
    coveredPercent: number;
    wellCoveredPercent: number;
    /** Calorie levels new plans should be written at, lowest first, with how many users each helps. */
    levels: { calories: number; users: number }[];
}

export interface PlanCoverage {
    rows: CoverageRow[];
    usersCounted: number;
    usersSkipped: number;
    publishedPlans: number;
}

export interface GenerationBatch {
    id: string;
    kind: PlanKind;
    status: BatchStatus;
    /** Older batches may hold 'stock' or 'stock_or_ai'. */
    mediaSource: MediaSource | 'stock' | 'stock_or_ai';
    settings: Record<string, any>;
    planCount: number;
    costCapUsd: number | null;
    costUsd: number;
    createdAt: string;
    finishedAt: string | null;
    createdBy?: { id: string; email: string; username: string | null } | null;
    jobCounts?: Partial<Record<JobStatus, number>>;
    jobs?: GenerationJob[];
    plans?: BatchPlan[];
}

export interface CreateBatchInput {
    kind: PlanKind;
    mediaSource: MediaSource;
    planCount: number;
    costCapUsd?: number;
    settings: Record<string, unknown>;
}

export interface ExercisePreview {
    kind: 'exercise';
    id: string;
    name: string;
    description: string | null;
    status: string;
    image: string | null;
    level: string | null;
    durationWeeks: number | null;
    weeks: {
        weekNumber: number;
        days: {
            dayOfWeek: string;
            exercises: {
                sets: number | null;
                reps: string | null;
                duration: string | null;
                exercise: {
                    id: string;
                    name: string | null;
                    image: string | null;
                    videoUrl: string | null;
                    difficulty: string | null;
                    status: string;
                    createdByBatch: boolean;
                    /** This exercise is live in the app; the picture shown replaces its current one when the plan is published. */
                    pictureOnPublish?: boolean;
                };
            }[];
        }[];
    }[];
}

export interface DietPreview {
    kind: 'diet';
    id: string;
    name: string | null;
    description: string | null;
    status: string;
    image: string | null;
    goal: string | null;
    calories: number | null;
    duration: string | null;
    cuisineName: string | null;
    /** The USDA food each ingredient's calories and macros came from. */
    nutritionSources?: { ingredient: string; usdaMatch: string; kcalPer100g: number }[];
    /** Checks the plan still fails (each starts with "Day N"); it was saved so single meals can be made again. */
    openProblems?: string[];
    days: {
        dayNumber: number;
        meals: {
            id: string;
            mealType: string;
            name: string;
            calories: number | null;
            protein: number | null;
            carbs: number | null;
            fats: number | null;
            portionSize: string | null;
            image: string | null;
            recipe: string | null;
        }[];
    }[];
}

export type PlanPreview = ExercisePreview | DietPreview;

const base = '/admin/ai-generator';

export const aiGeneratorService = {
    status: async () => (await api.get<{ data: GeneratorStatus }>(`${base}/status`)).data.data,
    /** For each diet goal and gender: how many users have a published plan near their calories, and the levels still missing. */
    coverage: async () => (await api.get<{ data: PlanCoverage }>(`${base}/coverage`)).data.data,
    listBatches: async () => (await api.get<{ data: GenerationBatch[] }>(`${base}/batches`, { params: { limit: 50 } })).data.data,
    getBatch: async (id: string) => (await api.get<{ data: GenerationBatch }>(`${base}/batches/${id}`)).data.data,
    createBatch: async (input: CreateBatchInput) => (await api.post<{ data: GenerationBatch }>(`${base}/batches`, input)).data.data,
    cancel: async (id: string) => (await api.post(`${base}/batches/${id}/cancel`)).data.data as { cancelledJobs: number; stillRunning: number },
    publish: async (id: string, planIds?: string[]) =>
        (await api.post(`${base}/batches/${id}/publish`, planIds ? { planIds } : {})).data.data as { plans: number; exercises: number; pictures?: number },
    /** Makes one plan of the batch again with the same settings (replaces its draft). */
    retryJob: async (batchId: string, jobId: string, raiseCapByUsd?: number) =>
        (await api.post(`${base}/batches/${batchId}/jobs/${jobId}/retry`, raiseCapByUsd ? { raiseCapByUsd } : {})).data.data as { jobId: string; costCapUsd: number | null },
    /** Queues a new plan in the batch: this job's plan with the picked coach ideas applied. */
    reviseJob: async (batchId: string, jobId: string, ideas: string[], raiseCapByUsd?: number) =>
        (await api.post(`${base}/batches/${batchId}/jobs/${jobId}/revise`, { ideas, ...(raiseCapByUsd ? { raiseCapByUsd } : {}) })).data.data as { jobId: string; costCapUsd: number | null },
    discard: async (id: string, planIds?: string[]) =>
        (await api.post(`${base}/batches/${id}/discard`, planIds ? { planIds } : {})).data.data as Record<string, number>,
    planPreview: async (batchId: string, planId: string) =>
        (await api.get<{ data: PlanPreview }>(`${base}/batches/${batchId}/plans/${planId}`)).data.data,
    /** Replaces one meal of a draft diet plan with a new dish; `problems` are the checks its day still fails. */
    regenerateMeal: async (batchId: string, planId: string, mealId: string, note?: string) =>
        (await api.post(`${base}/batches/${batchId}/plans/${planId}/meals/${mealId}/regenerate`, note ? { note } : {}, { timeout: 240_000 })).data.data as {
            mealId: string;
            name: string;
            dayNumber: number;
            problems: string[];
            costUsd: number;
        },
    setMedia: async (batchId: string, body: { target: 'plan' | 'meal' | 'exercise'; id: string; image?: string | null; videoUrl?: string | null }) =>
        (await api.post(`${base}/batches/${batchId}/media`, body)).data.data as { updated: number },
};
