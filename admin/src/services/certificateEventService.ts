import api from '@/lib/axios';
import { CrudService } from '@/services/crudService';

export interface CertificateEvent {
    id: string;
    name: string;
    venue: string;
    startsAt: string;
    endsAt: string;
    graceMinutes: number;
    isActive: boolean;
    shareMessage: string | null;
    createdAt: string;
    updatedAt: string;
    certificateCount: number;
    sentCount: number;
    failedCount: number;
    pendingCount: number;
}

export type CertificateStatus = 'pending' | 'sent' | 'failed';

export interface EventCertificate {
    id: string;
    /** Serial number; printed on the certificate as LL-<event year>-<6 digits>. */
    number: number;
    name: string;
    email: string;
    status: CertificateStatus;
    attempts: number;
    lastError: string | null;
    sentAt: string | null;
    createdAt: string;
}

export type CertificateEventInput = Pick<CertificateEvent, 'name' | 'venue' | 'startsAt' | 'endsAt' | 'graceMinutes' | 'isActive' | 'shareMessage'>;

const ENDPOINT = '/admin/certificate-events';
const crud = new CrudService<CertificateEvent>(ENDPOINT);

/** A blob request's error body is a Blob too: turn a JSON one back into `{ message }` for handleApiError. */
export const readBlobError = async (err: any) => {
    const data = err?.response?.data;
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
        try {
            err.response.data = JSON.parse(await data.text());
        } catch {
            // Not JSON (e.g. an nginx error page): leave it, handleApiError falls back to the status text.
        }
    }
    return err;
};

export const certificateEventService = {
    list: async () => (await crud.getAll()).data ?? [],
    create: async (input: CertificateEventInput) => (await crud.create(input)).data,
    update: async (id: string, input: Partial<CertificateEventInput>) => (await crud.update(id, input)).data,
    remove: (id: string) => crud.delete(id),
    certificates: async (eventId: string) =>
        (await crud.customGet<EventCertificate[]>(`/${eventId}/certificates`)).data ?? [],
    resend: async (eventId: string, certId: string) =>
        (await crud.customPost<EventCertificate>(`/${eventId}/certificates/${certId}/resend`, {})).data,
    /** The sample certificate PDF for this event. */
    previewPdf: async (eventId: string): Promise<Blob> => {
        try {
            const response = await api.get<Blob>(`${ENDPOINT}/${eventId}/preview`, { responseType: 'blob' });
            return response.data;
        } catch (err) {
            throw await readBlobError(err);
        }
    },
};
