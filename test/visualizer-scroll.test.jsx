import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import HasmVisualizerComponent from '../HasmVisualizerComponent.jsx';

afterEach(cleanup);

it('TC-03-SCROLL-001 keeps the table outside the graph scroller and restores its horizontal position', async () => {
  const model = {
    people: [],
    experiences: Array.from({ length: 20 }, (_, i) => ({
      experienceId: `experience-${i}`, experienceName: `Experience ${i}`,
    })),
    facts: [{ factId: 'fact', factName: 'Fact title', experienceIds: ['experience-19'], occurredAt: '2026-01-01' }],
    links: [],
  };
  const onSelectNode = vi.fn();
  const { container } = render(<HasmVisualizerComponent model={model} onSelectNode={onSelectNode}
    initialViewState={{ views: { '2d': { scrollTop: 0, scrollLeft: 120 } } }} />);
  const viewport = screen.getByRole('region', { name: 'Graph lanes' });
  const table = container.querySelector('.HasmVisualizer_FactTablePane');
  await waitFor(() => expect(viewport.querySelector('svg')).not.toBeNull());
  expect(viewport.scrollLeft).toBe(120);
  expect(viewport.contains(table)).toBe(false);
  viewport.scrollLeft = 240;
  fireEvent.scroll(viewport);
  fireEvent.click(within(table).getByText('Fact title'));
  expect(onSelectNode).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'fact' }),
    expect.objectContaining({ views: expect.objectContaining({ '2d': { scrollTop: 0, scrollLeft: 240 } }) }),
  );
  expect(table.scrollLeft).toBe(0);
});

it('TC-03-SCROLL-002 uses entity logos without removing the graph legend explanations', async () => {
  const { container } = render(<HasmVisualizerComponent model={{ people: [], experiences: [], facts: [], links: [] }} />);
  await waitFor(() => expect(container.querySelector('.HasmVisualizer_FactTable')).not.toBeNull());
  const legend = container.querySelector('.HasmVisualizer_Legend');
  for (const type of ['PERSON', 'EXPERIENCE', 'FACT', 'LINK']) {
    expect(legend.querySelector(`.HasmEntityIcon_${type}`)).toHaveAttribute('aria-hidden', 'true');
    expect(within(legend).getByText(new RegExp(`^${type} `))).toBeInTheDocument();
  }
});
