import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import api from '@/lib/axios';
import { Button } from '@/components/ui/button';
import { setPageMeta } from '@/components/common/RouteMeta';
import { ApplicationForm } from '@/components/careers/ApplicationForm';
import { JobMeta } from '@/components/careers/JobMeta';
import type { Job } from '@/types/career.types';

const CareerDetail = () => {
  const { slug } = useParams<{ slug: string }>();
  const [job, setJob] = useState<Job>();
  const [status, setStatus] = useState<'loading' | 'closed' | 'error' | 'ready'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    api.get(`/careers/${slug}`)
      .then(res => {
        if (cancelled) return;
        setJob(res.data.data);
        setStatus('ready');
      })
      .catch(err => { if (!cancelled) setStatus(err.response?.status === 404 ? 'closed' : 'error'); });
    return () => { cancelled = true; };
  }, [slug, attempt]);

  useEffect(() => {
    if (status === 'ready' && job) setPageMeta(`${job.title} – LifeLine Careers`, job.summary);
    else if (status === 'closed') setPageMeta('Position closed – LifeLine Careers', 'This position is closed or no longer available.');
  }, [job, status]);

  const description = useMemo(
    () => DOMPurify.sanitize(marked.parse(job?.description ?? '', { async: false }) as string),
    [job?.description],
  );

  if (status === 'loading') {
    return <div role="status" className="min-h-[50vh] text-center text-gray-700 px-4 py-24">Loading...</div>;
  }

  if (status !== 'ready' || !job) {
    const closed = status === 'closed';
    return (
      <div className="min-h-[50vh] bg-gray-50 px-4 py-24">
        <div role="alert" className="max-w-2xl mx-auto bg-white rounded-2xl shadow-sm border border-gray-100 p-6 sm:p-8 text-center">
          <h1 className="text-2xl font-bold text-gray-900 mb-2">
            {closed ? 'This position is closed or no longer available' : "We couldn't load this position"}
          </h1>
          <p className="text-gray-700 mb-6">
            {closed ? 'Have a look at the other roles we are hiring for.' : 'Please try again.'}
          </p>
          {closed ? (
            <Button asChild className="rounded-full px-6 py-2.5 h-auto font-semibold">
              <Link to="/careers">See open positions</Link>
            </Button>
          ) : (
            <Button onClick={() => setAttempt(attempt + 1)} className="rounded-full px-6 py-2.5 h-auto font-semibold">
              Try again
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gray-50">
      {/* Hero */}
      <section className="bg-gradient-to-br from-primary-400 to-primary-600 text-white">
        <div className="container mx-auto px-4 sm:px-6 max-w-5xl py-16 sm:py-20">
          <Link to="/careers" className="inline-flex items-center gap-2 text-sm font-medium hover:underline mb-6">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" /> All positions
          </Link>
          <h1 className="text-3xl sm:text-5xl font-bold mb-5 break-words">{job.title}</h1>
          <JobMeta job={job} />
        </div>
      </section>

      <div className="container mx-auto px-4 sm:px-6 max-w-5xl py-10 sm:py-14 space-y-8">
        <article
          className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 sm:p-8 text-gray-800 leading-relaxed break-words [&>:first-child]:mt-0 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mt-6 [&_h1]:mb-3 [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:mt-6 [&_h2]:mb-3 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mt-5 [&_h3]:mb-2 [&_p]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:my-3 [&_li]:my-1 [&_a]:text-primary-700 [&_a]:underline [&_img]:max-w-full [&_pre]:overflow-x-auto [&_table]:block [&_table]:overflow-x-auto [&_th]:text-left [&_th]:px-3 [&_th]:py-2 [&_td]:px-3 [&_td]:py-2 [&_th]:border [&_td]:border [&_blockquote]:border-l-4 [&_blockquote]:border-primary-300 [&_blockquote]:pl-4"
          dangerouslySetInnerHTML={{ __html: description }}
        />
        <section className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 sm:p-8">
          <ApplicationForm key={job.id} job={job} />
        </section>
      </div>
    </div>
  );
};

export default CareerDetail;
