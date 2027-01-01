import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockAnalyze, mockTournament } from '../src/data/mock.ts';
import { Scenarios } from '../src/components/Scenarios.tsx';

const t = mockTournament();

describe('Scenarios', () => {
  it('shows the "other top tables draw" odds on the draw row only', () => {
    const a = mockAnalyze(t, { playerId: 'p6' });
    a.ifTopTablesDraw = { probability: 0.5, certainty: 'estimated', tables: 4 };
    render(<Scenarios analysis={a} />);
    const line = screen.getByTestId('if-top-tables-draw');
    expect(line).toHaveTextContent('If the other top 8 tables draw: 50%');
    expect(line.closest('li')).toHaveTextContent('Draw (ID)');
  });

  it('leaves the line out when there is nothing to add', () => {
    const a = mockAnalyze(t, { playerId: 'p6' });
    a.ifTopTablesDraw = null;
    render(<Scenarios analysis={a} />);
    expect(screen.queryByTestId('if-top-tables-draw')).toBeNull();
  });

  it('labels a loss that still makes the cut LOSE & IN', () => {
    const a = mockAnalyze(t, { playerId: 'p6' });
    a.scenarios = a.scenarios.map((s) => (s.outcomes[0] === 'loss' ? { ...s, probability: 0.98, status: 'lose-and-in' as const } : s));
    const { container } = render(<Scenarios analysis={a} />);
    expect(screen.getByText('LOSE & IN').closest('li')).toHaveTextContent('Loss');
    expect(container.querySelector('[data-status-icon="lose-and-in"]')).not.toBeNull();
  });
});
