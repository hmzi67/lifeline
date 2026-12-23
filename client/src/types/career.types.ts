export type FormFieldType =
  | 'short_text' | 'long_text' | 'number' | 'url' | 'date' | 'select' | 'multi_select' | 'yes_no';

export interface FormField {
  id: string;
  label: string;
  type: FormFieldType;
  required: boolean;
  helpText?: string;
  options?: string[];
  /** Number questions only. Without a `min` the lowest answer is 0. */
  min?: number;
  max?: number;
  /** Asked only when the earlier question `id` was answered with `value`. */
  showIf?: { id: string; value: string };
}

export interface JobSummary {
  id: string;
  title: string;
  slug: string;
  department: string | null;
  location: string;
  employmentType: 'full_time' | 'part_time' | 'contract' | 'internship' | 'temporary';
  summary: string;
  closesAt: string | null;
  createdAt: string;
}

export interface Job extends JobSummary {
  description: string;
  resumeMode: 'required' | 'optional' | 'hidden';
  formFields: FormField[];
}
