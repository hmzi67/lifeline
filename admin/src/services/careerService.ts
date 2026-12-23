import api from '@/lib/axios';
import { handleApiError, type ApiResponse } from '@/services/crudService';
import { readBlobError } from '@/services/certificateEventService';

export type JobStatus = 'draft' | 'published' | 'closed';
export type EmploymentType = 'full_time' | 'part_time' | 'contract' | 'internship' | 'temporary';
export type ResumeMode = 'required' | 'optional' | 'hidden';
export type ApplicationStatus = 'new' | 'reviewing' | 'shortlisted' | 'rejected' | 'hired';
export type QuestionType = 'short_text' | 'long_text' | 'number' | 'url' | 'date' | 'select' | 'multi_select' | 'yes_no';

export interface JobQuestion {
    id: string;
    label: string;
    type: QuestionType;
    required: boolean;
    helpText?: string;
    options?: string[];
    /** Number questions only. Without a `min` the lowest answer is 0. */
    min?: number;
    max?: number;
    /** Asked only when the earlier question `id` was answered with `value`. */
    showIf?: { id: string; value: string };
}

export interface JobInput {
    title: string;
    department: string | null;
    location: string;
    employmentType: EmploymentType;
    summary: string;
    /** Markdown. */
    description: string;
    status: JobStatus;
    closesAt: string | null;
    resumeMode: ResumeMode;
    formFields: JobQuestion[];
}

export interface Job extends JobInput {
    id: string;
    slug: string;
    createdAt: string;
    updatedAt: string;
}

/** The counts come with the list only. */
export interface JobRow extends Job {
    applicationCount: number;
    newCount: number;
}

export interface ApplicationAnswer {
    id: string;
    label: string;
    type: QuestionType;
    value: string | number | string[] | null;
}

export interface JobApplication {
    id: string;
    jobId: string;
    job: { title: string };
    fullName: string;
    email: string;
    phone: string | null;
    answers: ApplicationAnswer[];
    status: ApplicationStatus;
    createdAt: string;
    resume: { fileName: string; mimeType: string; size: number } | null;
}

export interface ApplicationPage {
    data: JobApplication[];
    nextCursor: string | null;
}

// Paths are written out in full: api/tests/frontendContract.test.ts reads them from this file.
export const careerService = {
    jobs: async () => (await api.get<ApiResponse<JobRow[]>>('/admin/careers/jobs')).data.data,
    job: async (id: string) => (await api.get<ApiResponse<Job>>(`/admin/careers/jobs/${id}`)).data.data,
    createJob: async (input: JobInput) => (await api.post<ApiResponse<Job>>('/admin/careers/jobs', input)).data.data,
    updateJob: async (id: string, input: Partial<JobInput>) =>
        (await api.put<ApiResponse<Job>>(`/admin/careers/jobs/${id}`, input)).data.data,
    removeJob: (id: string) => api.delete(`/admin/careers/jobs/${id}`),
    /** Everyone's applications when `jobId` is left out. */
    applications: async (jobId: string | undefined, params: { status?: ApplicationStatus; cursor?: string }) =>
        (jobId
            ? await api.get<ApplicationPage>(`/admin/careers/jobs/${jobId}/applications`, { params })
            : await api.get<ApplicationPage>('/admin/careers/applications', { params })
        ).data,
    exportApplications: async (params: { jobId?: string; status?: ApplicationStatus }): Promise<Blob> => {
        try {
            return (await api.get<Blob>('/admin/careers/applications/export', { params, responseType: 'blob' })).data;
        } catch (err) {
            throw await readBlobError(err);
        }
    },
    /** `emailSent` comes only when this change selected the applicant, who is then told by email. */
    updateApplication: async (id: string, status: ApplicationStatus) =>
        (await api.put<ApiResponse<JobApplication> & { emailSent?: boolean }>(`/admin/careers/applications/${id}`, { status })).data,
    removeApplication: (id: string) => api.delete(`/admin/careers/applications/${id}`),
    /** `onProgress` gets the bytes received so far. */
    resume: async (id: string, onProgress: (loaded: number) => void): Promise<Blob> => {
        try {
            return (await api.get<Blob>(`/admin/careers/applications/${id}/resume`, { responseType: 'blob', onDownloadProgress: ({ loaded }) => onProgress(loaded) })).data;
        } catch (err) {
            throw await readBlobError(err);
        }
    },
};

/** Every reason the server gave, with "formFields.2.label" told as "Question 3". */
export const careerErrors = (err: any): string[] => {
    const data = err?.response?.data;
    const issues: Array<{ field?: string; message: string }> = data?.error?.details ?? data?.errors ?? [];
    if (!issues.length) return [handleApiError(err)];
    const messages = issues.map(({ field, message }) => {
        const question = /^formFields\.(\d+)/.exec(field ?? '');
        return question ? `Question ${Number(question[1]) + 1}: ${message}` : message;
    });
    return [...new Set(messages)];
};
