// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RouteMeta from './RouteMeta';

const description = () => document.querySelectorAll('meta[name="description"]');

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <RouteMeta />
    </MemoryRouter>,
  );

describe('RouteMeta', () => {
  beforeEach(() => {
    // the tag index.html ships with
    document.head.innerHTML = '<meta name="description" content="default">';
  });
  afterEach(cleanup);

  it('gives each page its own title and description, in the one existing tag', () => {
    renderAt('/pricing');
    expect(document.title).toBe('Pricing – LifeLine');
    expect(description()).toHaveLength(1);
    expect(description()[0].getAttribute('content')).toMatch(/plans/i);

    cleanup();
    renderAt('/cookies/');
    expect(document.title).toBe('Cookie Policy – LifeLine');
    expect(description()[0].getAttribute('content')).not.toBe('default');
  });

  it('falls back to the default for unknown pages', () => {
    renderAt('/does-not-exist');
    expect(document.title).toBe('LifeLine');
    expect(description()[0].getAttribute('content')).toMatch(/workout, diet and fasting/);
  });
});
