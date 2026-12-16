import { Calendar, User } from 'lucide-react';
import { BlogCard } from "@/components/content/BlogCard";
import { SocialLinks } from "@/components/content/SocialLinks.tsx";
import { CommentSection } from "@/components/content/CommentSection.tsx";
import { AppDownload } from "@/components/content/AppDownload.tsx";
import { TestimonialsSection } from "@/components/landing";
import { useParams } from 'react-router-dom';
import { useEffect, useMemo, useState } from "react";
import api from '@/lib/axios';
import { marked } from "marked";
import DOMPurify from "dompurify";
import { setPageMeta } from "@/components/common/RouteMeta";

interface Blog {
  id: string;
  title: string;
  slug: string;
  content: string;
  excerpt: string | null;
  coverImage: string | null;
  status: "DRAFT" | "PUBLISHED" | string;
  authorId: string | null;
  categoryId: string;
  createdAt: string;
  updatedAt: string;
  author: Author | null;
  category: Category;
  _count: {
    comments: number;
  };
}

interface Author {
  id: string;
  email: string;
  username: string;
  displayName?: string | null;
  googleId?: string | null;
  profileImage?: string | null;
  isEmailVerified: boolean;
  subject?: string | null;
  password: string;
  otp?: string | null;
  status: string;
  roleId?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface Category {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
}

export const BlogReading = () => {
  const [blogData, setBlogData] = useState<Blog>();
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [related, setRelated] = useState<Blog[]>([]);

  const { id } = useParams<{ id: string }>();

  useEffect(() => {
    const fetchBlogDetails = async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await api.get(`/blogs/slug/${id}`);
        setBlogData(response.data.data);
      } catch (err) {
        console.error("Failed to fetch blog:", err);
        setError("Could not load the blog. Please try again later.");
      } finally {
        setLoading(false);
      }
    };

    if (id) {
      fetchBlogDetails();
    }
  }, [id]);

  // Same category first, topped up with the latest posts; a failure just hides the box.
  useEffect(() => {
    if (!blogData) return;
    const fetchPosts = (params: Record<string, string | number>) =>
      api.get('/blogs', { params: { limit: 4, status: 'PUBLISHED', ...params } })
        .then(res => (res.data.data ?? []) as Blog[])
        .catch(() => [] as Blog[]);

    let cancelled = false;
    (async () => {
      const sameCategory = await fetchPosts({ categoryId: blogData.categoryId });
      const latest = sameCategory.length > 3 ? [] : await fetchPosts({});
      const seen = new Set([blogData.id]);
      const picked = [...sameCategory, ...latest].filter(b => !seen.has(b.id) && seen.add(b.id)).slice(0, 3);
      if (!cancelled) setRelated(picked);
    })();
    return () => { cancelled = true; };
  }, [blogData]);

  useEffect(() => {
    if (blogData) setPageMeta(`${blogData.title} – LifeLine Blog`, blogData.excerpt || blogData.title);
  }, [blogData]);

  const sanitizedContent = useMemo(() => {
    if (!blogData?.content) return "";
    const rawHtml = marked.parse(blogData.content, { async: false }) as string;
    return DOMPurify.sanitize(rawHtml);
  }, [blogData?.content]);

  if (loading) return <div className="text-center py-12">Loading...</div>;
  if (error) return <div className="text-center py-12 text-red-500">{error}</div>;
  if (!blogData) return <div className="text-center py-12">Blog not found</div>;

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Hero Section */}
      <div className="relative bg-gradient-to-r from-gray-800 to-gray-600 text-white">
        <div className="absolute inset-0 bg-black opacity-50"></div>
        <div
          className="relative bg-cover bg-center h-64 sm:h-96"
          style={{
            backgroundImage: `url(${blogData?.coverImage || 'https://via.placeholder.com/800x400?text=No+Cover+Image'})`
          }}
        >
          <div className="absolute inset-0 bg-black opacity-60"></div>
          <div className="relative container mx-auto px-4 h-full flex items-center justify-center">
            <div className="text-center">
              <h1 className="text-2xl sm:text-4xl md:text-5xl font-bold mb-4 break-words">
                {blogData?.title}
              </h1>
              <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm">
                <div className="flex items-center space-x-2">
                  <User className="w-4 h-4" />
                  <span>{blogData?.author?.displayName || blogData?.author?.username || "LifeLine Team"}</span>
                </div>
                <div className="flex items-center space-x-2">
                  <Calendar className="w-4 h-4" />
                  <span>{new Date(blogData?.updatedAt).toLocaleDateString()}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="container mx-auto px-4 py-8 sm:py-12">
        <div className="grid lg:grid-cols-3 gap-8">
          {/* Main Article */}
          <div className="lg:col-span-2 min-w-0">
            <article className="bg-white rounded-lg shadow-sm p-4 sm:p-8 mb-8">
              {/* Render sanitized Markdown content here */}
              <div
                className="prose sm:prose-lg max-w-none break-words"
                dangerouslySetInnerHTML={{ __html: sanitizedContent }}
              />
            </article>

            {/* Comment Section */}
            <CommentSection blogId={blogData.id} />
          </div>

          {/* Sidebar */}
          <div className="space-y-8">
            {/* Related Blogs */}
            {related.length > 0 && (
              <div className="bg-white rounded-lg p-6 shadow-sm">
                <h3 className="font-bold text-gray-900 text-lg mb-4">RELATED BLOGS</h3>
                <div className="space-y-6">
                  {related.map(post => (
                    <BlogCard
                      key={post.id}
                      title={post.title}
                      excerpt={post.excerpt ?? ''}
                      imageUrl={post.coverImage || '/sample.webp'}
                      readMoreLink={`/blog/${post.slug}`}
                      size="small"
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Social Links */}
            <SocialLinks />
          </div>
        </div>
      </div>

      <AppDownload />
      <TestimonialsSection />

      <style>{`
        /* Ensure typography if Tailwind plugin isn't present */
        .prose h1 { font-size: 1.875rem; line-height: 2.25rem; margin-top: 1rem; margin-bottom: .75rem; font-weight: 800; }
        .prose h2 { font-size: 1.5rem; line-height: 2rem; margin-top: 1rem; margin-bottom: .5rem; font-weight: 700; }
        .prose p { margin: .75rem 0; }
        .prose img { border-radius: .75rem; max-width: 100%; height: auto; }
        .prose pre, .prose table { display: block; overflow-x: auto; }
        .dark .prose :where(a){ color: #a3e635; }
      `}</style>
    </div>
  );
};

export default BlogReading;