import { Briefcase, Building2, CalendarClock, MapPin } from 'lucide-react';
import type { JobSummary } from '@/types/career.types';

const EMPLOYMENT_LABELS: Record<JobSummary['employmentType'], string> = {
  full_time: 'Full-time',
  part_time: 'Part-time',
  contract: 'Contract',
  internship: 'Internship',
  temporary: 'Temporary',
};

// Jobs close at the end of the day in Pakistan, so the date must not shift with the visitor's timezone.
const formatClosingDate = (date: string) =>
  new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Karachi' });

export const JobMeta = ({ job, className = '' }: { job: JobSummary; className?: string }) => {
  const items = [
    { icon: Building2, text: job.department },
    { icon: MapPin, text: job.location },
    { icon: Briefcase, text: EMPLOYMENT_LABELS[job.employmentType] },
    { icon: CalendarClock, text: job.closesAt && `Apply by ${formatClosingDate(job.closesAt)}` },
  ].filter(item => item.text);

  return (
    <ul className={`flex flex-wrap gap-x-5 gap-y-2 text-sm ${className}`}>
      {items.map(({ icon: Icon, text }) => (
        <li key={text} className="flex items-center gap-2 min-w-0">
          <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{text}</span>
        </li>
      ))}
    </ul>
  );
};
