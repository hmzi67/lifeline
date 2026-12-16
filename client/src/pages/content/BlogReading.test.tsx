// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { api } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/axios', () => ({ default: api }));
// Page sections that fetch or need auth on their own; not what this test is about
vi.mock('@/components/content/CommentSection.tsx', () => ({ CommentSection: () => null }));
vi.mock('@/components/landing', () => ({ TestimonialsSection: () => null }));
vi.mock('@/components/content/AppDownload.tsx', () => ({ AppDownload: () => null }));

import { BlogReading } from './BlogReading';

const post = (id: string, categoryId = 'c1') => ({
  id, slug: `slug-${id}`, title: `Post ${id}`, excerpt: `Excerpt ${id}`, content: 'Body', coverImage: null,
  status: 'PUBLISHED', authorId: null, categoryId, createdAt: '2026-01-01', updatedAt: '2026-01-01',
  author: null, category: { id: categoryId, name: 'Cat', slug: 'cat' }, _count: { comments: 0 },
});

const renderAt = () =>
  render(
    <MemoryRouter initialEntries={['/blog/slug-a']}>
      <Routes>
        <Route path="/blog/:id" element={<BlogReading />} />
      </Routes>
    </MemoryRouter>,
  );

describe('BlogReading related blogs', () => {
  afterEach(() => { cleanup(); vi.resetAllMocks(); });

  it('shows up to 3 real posts, same category first, without the current one or repeats', async () => {
    api.get.mockImplementation((url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === '/blogs/slug/slug-a') return Promise.resolve({ data: { data: post('a') } });
      const data = config?.params?.categoryId ? [post('a'), post('b')] : [post('a'), post('b'), post('c', 'c2'), post('d', 'c2')];
      return Promise.resolve({ data: { data } });
    });

    renderAt();

    expect(await screen.findByText('Post b')).toBeTruthy();
    const links = screen.getAllByText('READ MORE →').map(a => a.getAttribute('href'));
    expect(links).toEqual(['/blog/slug-b', '/blog/slug-c', '/blog/slug-d']);
  });

  it('hides the box when there are no other posts', async () => {
    api.get.mockImplementation((url: string) =>
      Promise.resolve({ data: { data: url === '/blogs/slug/slug-a' ? post('a') : [post('a')] } }),
    );

    renderAt();

    expect(await screen.findByText('Body')).toBeTruthy();
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByText('RELATED BLOGS')).toBeNull();
  });
});
