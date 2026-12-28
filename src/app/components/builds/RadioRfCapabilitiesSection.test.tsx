import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { expect, it, vi } from 'vitest';
import RadioRfCapabilitiesSection from './RadioRfCapabilitiesSection.tsx';

vi.mock('../../hooks/useDpmrOffered.ts', () => ({ useDpmrOffered: () => true }));

it('writes dPMR the way the rest of Studio does', () => {
  render(
    <MantineProvider>
      <RadioRfCapabilitiesSection radioTargetId="baofeng-dm32uv-radiofoundry" />
    </MantineProvider>,
  );
  expect(screen.getAllByText(/FM, .*dPMR/).length).toBeGreaterThan(0);
  expect(screen.queryByText(/DPMR/)).toBeNull();
});
