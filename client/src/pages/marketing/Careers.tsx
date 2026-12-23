import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Briefcase } from 'lucide-react';
import api from '@/lib/axios';
import { Button } from '@/components/ui/button';
import { JobMeta } from '@/components/careers/JobMeta';
import type { JobSummary } from '@/types/career.types';

const Careers = () => {
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    api.get('/careers')
      .then(res => {
        if (cancelled) return;
        setJobs(res.data.data ?? []);
        setStatus('ready');
      })
      .catch(() => { if (!cancelled) setStatus('error'); });
    return () => { cancelled = true; };
  }, [attempt]);

  return (
    <div className="bg-gray-50">
      {/* Hero */}
      <section className="bg-gradient-to-br from-primary-400 to-primary-600 text-white">
        <div className="container mx-auto px-4 sm:px-6 max-w-5xl py-16 sm:py-20 text-center">
          <div className="w-14 h-14 rounded-full bg-white/15 flex items-center justify-center mx-auto mb-5">
            <Briefcase className="w-7 h-7" />
          </div>
          <h1 className="text-3xl sm:text-5xl font-bold mb-4">Careers at LifeLine</h1>
          <p className="text-white/90 text-base sm:text-lg max-w-2xl mx-auto">
            Help people eat better, move more and sleep well. Find a role that fits you and apply right here.
          </p>
        </div>
      </section>

      {/* Open jobs */}
      <section className="container mx-auto px-4 sm:px-6 max-w-5xl py-14 sm:py-20">
        <h2 className="text-3xl sm:text-4xl font-bold text-gray-800 mb-10">
          <span className="text-primary-400">Open</span> Positions
        </h2>

        {status === 'loading' && <p role="status" className="text-center text-gray-700 py-12">Loading open positions...</p>}

        {status === 'error' && (
          <div role="alert" className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 sm:p-8 text-center">
            <p className="text-gray-700 mb-6">We couldn't load the open positions. Please try again.</p>
            <Button onClick={() => setAttempt(attempt + 1)} className="rounded-full px-6 py-2.5 h-auto font-semibold">
              Try again
            </Button>
          </div>
        )}

        {status === 'ready' && jobs.length === 0 && (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 sm:p-8 text-center">
            <h3 className="text-xl font-bold text-gray-900 mb-2">No open positions right now</h3>
            <p className="text-gray-700">New roles are posted on this page, so please check back later.</p>
          </div>
        )}

        {status === 'ready' && jobs.length > 0 && (
          <ul className="space-y-4">
            {jobs.map(job => (
              <li key={job.id}>
                <Link
                  to={`/careers/${job.slug}`}
                  className="block bg-white rounded-2xl shadow-sm border border-gray-100 p-6 hover:shadow-md transition-shadow"
                >
                  <h3 className="text-xl font-semibold text-gray-900 mb-3 break-words">{job.title}</h3>
                  <JobMeta job={job} className="text-gray-700" />
                  <p className="text-gray-700 mt-4 break-words">{job.summary}</p>
                  <span className="inline-flex items-center gap-2 mt-4 text-primary-700 font-medium">
                    View and apply <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

export default Careers;
