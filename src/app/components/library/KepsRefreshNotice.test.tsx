import { MantineProvider } from '@mantine/core';
import { DesignSystemV2Provider } from '../v2/index.ts';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import KepsRefreshNotice from './KepsRefreshNotice.tsx';

it('keeps names in Details, exposes retries on partial failure and can reopen a dismissed report', async () => {
  const missing = Array.from({ length: 52 }, (_, index) => ({
    id: String(index),
    name: 'Absent ' + index,
    noradId: index + 1,
  }));
  const keps = {
    refreshing: false,
    refresh: vi.fn(),
    dismiss: vi.fn(),
    dismissed: false,
    error: 'Some changes failed',
    message: 'AMSAT · 52 absent from feed · 1 failed',
    report: {
      source: 'AMSAT',
      warnings: [],
      error: 'Some changes failed',
      groups: {
        updated: [],
        unchanged: [],
        older: [],
        missing,
        failed: [{ id: 'conflict', name: 'Concurrent edit', noradId: 77 }],
      },
    },
  };
  const view = () => (
    <MantineProvider>
      <DesignSystemV2Provider>
        <KepsRefreshNotice keps={keps} />
      </DesignSystemV2Provider>
    </MantineProvider>
  );
  const page = render(view());
  expect(screen.getByRole('alert')).toHaveTextContent(/52 absent from feed/);
  expect(screen.queryByText(/Absent 51/)).toBeNull();
  fireEvent.click(screen.getByText('Retry'));
  expect(keps.refresh).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByLabelText('Dismiss Keps report'));
  expect(keps.dismiss).toHaveBeenCalledOnce();
  keps.dismissed = true;
  page.rerender(view());
  fireEvent.click(screen.getByText('Last Keps report'));
  expect(await screen.findByText(/Absent 51/)).toBeTruthy();
  expect(screen.getByText(/Concurrent edit/)).toBeTruthy();
});
