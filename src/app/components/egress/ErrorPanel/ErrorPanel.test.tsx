import { fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DesignSystemV2Provider } from '../../v2/index.ts';
import ErrorPanel from './ErrorPanel.tsx';
import type { WriteErrorOutcome } from '../../../services/egress/writeErrorOutcome.ts';

function renderPanel(ui: React.ReactElement) {
  return render(<DesignSystemV2Provider>{ui}</DesignSystemV2Provider>);
}

const errorOutcome: WriteErrorOutcome = {
  kind: 'error',
  retry: 'rewrite',
  sent: 'may-hold-part',
  message: 'Serial pipe closed unexpectedly.',
  debugText: 'op: upload\nstack:\nnone',
  code: 'closed',
};

describe('ErrorPanel', () => {
  it('shows the part-way title and chip for may-hold-part', () => {
    renderPanel(
      <ErrorPanel outcome={errorOutcome} retryLabel="Write again" onRetry={() => undefined} />,
    );
    expect(screen.getByText('The write stopped part way')).toBeInTheDocument();
    expect(screen.getByText('May hold part of the write')).toBeInTheDocument();
  });

  it('has its own title when the part on the radio is from an earlier try', () => {
    renderPanel(
      <ErrorPanel outcome={{ ...errorOutcome, fromEarlierTry: true }} retryLabel={null} />,
    );
    expect(screen.getByText('The radio may be only partly written')).toBeInTheDocument();
    expect(screen.queryByText('The write stopped part way')).toBeNull();
  });

  it('takes a title and chip of its own for a job that isn’t a write', () => {
    renderPanel(
      <ErrorPanel
        outcome={errorOutcome}
        retryLabel={null}
        title="The restore isn’t finished"
        sentLabel="May hold part of the backup"
      />,
    );
    expect(screen.getByText('The restore isn’t finished')).toBeInTheDocument();
    expect(screen.getByText('May hold part of the backup')).toBeInTheDocument();
    expect(screen.queryByText('May hold part of the write')).toBeNull();
  });

  it('shows no retry button when retryLabel is null', () => {
    renderPanel(
      <ErrorPanel
        outcome={{ ...errorOutcome, retry: 'none' }}
        retryLabel={null}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Write again' })).toBeNull();
  });

  it('calls onRetry from the labelled button', () => {
    const onRetry = vi.fn();
    renderPanel(<ErrorPanel outcome={errorOutcome} retryLabel="Write again" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Write again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('shows the debug text open, so copying the panel includes it', () => {
    renderPanel(<ErrorPanel outcome={errorOutcome} retryLabel={null} />);
    expect(screen.getByTestId('error-panel-debug')).toHaveAttribute('open');
    expect(screen.getByText(/op: upload/)).toBeVisible();
  });

  it('wraps long lines of the debug text, so they can’t widen the panel', () => {
    renderPanel(<ErrorPanel outcome={errorOutcome} retryLabel={null} />);
    expect(screen.getByText(/op: upload/)).toHaveStyle({
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
    });
  });

  it('always offers Debug details and copies message and debug text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderPanel(<ErrorPanel outcome={errorOutcome} retryLabel={null} />);
    expect(screen.getByText('Debug details')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy debug text' }));
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(
      'Serial pipe closed unexpectedly.\n\nop: upload\nstack:\nnone',
    );
    vi.unstubAllGlobals();
  });

  it('renders nothing for a cancelled outcome', () => {
    renderPanel(
      <ErrorPanel
        outcome={{
          ...errorOutcome,
          kind: 'cancelled',
          retry: 'none',
          sent: 'nothing-sent',
        }}
        retryLabel={null}
      />,
    );
    expect(screen.queryByTestId('error-panel')).toBeNull();
  });
});
