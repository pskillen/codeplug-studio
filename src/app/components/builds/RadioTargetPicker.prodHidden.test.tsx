import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import type { FirmwareVariant } from '@core/radio-targets/index.ts';
import { DesignSystemV2Provider } from '../v2/index.ts';
import { BuildLayoutProvider } from '../../routes/builds/BuildLayoutContext.tsx';
import BuildCharacteristicsPage from '../../routes/builds/BuildCharacteristicsPage.tsx';
import LandingSupport from '../landing/LandingSupport.tsx';
import RadioTargetPicker from './RadioTargetPicker.tsx';

const site = vi.hoisted(() => ({ prod: true }));

/** The two sites: production with developer mode off, and anywhere that offers everything. */
vi.mock('../../hooks/useFirmwareOffered.ts', () => {
  const onProd = (fw: FirmwareVariant) => !fw.prodHidden;
  const elsewhere = () => true;
  return { useFirmwareOffered: () => (site.prod ? onProd : elsewhere) };
});

beforeEach(() => {
  site.prod = true;
});

function renderPicker() {
  return render(
    <DesignSystemV2Provider>
      <RadioTargetPicker value="qyt-kt-wp12" onChange={() => {}} />
    </DesignSystemV2Provider>,
  );
}
const offered = () => screen.getAllByRole('radio').map((r) => (r as HTMLInputElement).value);

describe('a firmware hidden on production', () => {
  it('is in the picker everywhere but production', () => {
    const { unmount } = renderPicker();
    expect(offered()).toContain('qyt-kt-wp12');
    expect(offered()).not.toContain('qyt-kt-wp12-mm9pdy');
    unmount();
    site.prod = false;
    renderPicker();
    expect(offered()).toContain('qyt-kt-wp12-mm9pdy');
  });

  it('is not named on the landing page on production', () => {
    const landing = () => {
      const { unmount } = render(
        <MemoryRouter>
          <MantineProvider>
            <LandingSupport
              onStartFromRadio={() => {}}
              onStartProject={() => {}}
              onOpenDrive={() => {}}
              onImport={() => {}}
            />
          </MantineProvider>
        </MemoryRouter>,
      );
      const firmware = {
        inTable: screen
          .getAllByTestId(/^matrix-qyt-kt-wp12-/)
          .map((row) => row.dataset.testid!.replace('matrix-qyt-kt-wp12-', '')),
        inFinder: [] as string[],
      };
      fireEvent.click(screen.getByRole('button', { name: /KT-WP12/ }));
      firmware.inFinder = screen
        .getAllByTestId(/^fw-card-/)
        .map((card) => card.dataset.testid!.replace('fw-card-', ''));
      unmount();
      return firmware;
    };
    expect(landing()).toEqual({ inTable: ['stock'], inFinder: ['stock'] });
    site.prod = false;
    expect(landing()).toEqual({ inTable: ['stock', 'mm9pdy'], inFinder: ['stock', 'mm9pdy'] });
  });

  it('still opens in a project that already has a build for it', () => {
    const { build, egress, egressPaths } = newRadioBuildForProfile('p1', 'radio-io-kt-wp12-mm9pdy');
    render(
      <MemoryRouter>
        <MantineProvider>
          <DesignSystemV2Provider>
            <BuildLayoutProvider
              value={{
                build,
                buildId: build.id,
                egressPaths,
                activeEgress: egress,
                setActiveEgressId: () => {},
                reloadEgressPaths: async () => {},
              }}
            >
              <BuildCharacteristicsPage />
            </BuildLayoutProvider>
          </DesignSystemV2Provider>
        </MantineProvider>
      </MemoryRouter>,
    );
    expect(screen.getAllByText(/Zone as scan list/).length).toBeGreaterThan(0);
  });
});
