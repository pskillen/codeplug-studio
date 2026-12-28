/**
 * Build pages opened at their own address (a reload or a bookmark): the page renders before the build's
 * egress paths have been read from storage.
 */

import 'fake-indexeddb/auto';
import { MantineProvider } from '@mantine/core';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newProjectMeta, newRadioBuildWithEgresses } from '@core/domain/factories.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import { saveActiveProjectId } from '@integrations/preferences/index.ts';
import App, { appRouter } from '../../App.tsx';
import DriveSessionProvider from '../../state/DriveSessionProvider.tsx';
import { OperatorPositionProvider } from '../../state/operatorPosition.tsx';
import { persistence } from '../../state/persistence.ts';
import ProjectProvider from '../../state/ProjectProvider.tsx';
import { theme } from '../../theme.ts';

const BUILD_NAME = 'Opened directly';
const WAIT = { timeout: 5_000 };

async function open(
  radioTargetId: string,
  page: string,
  options: { keepPaths?: (path: EgressPath) => boolean; buildId?: string } = {},
) {
  const meta = newProjectMeta('Test');
  const { build, egressPaths } = newRadioBuildWithEgresses(
    meta.projectId,
    radioTargetId,
    BUILD_NAME,
  );
  await persistence.seedProject({ meta });
  await persistence.putRadioBuild(build, null);
  for (const path of egressPaths.filter(options.keepPaths ?? (() => true))) {
    await persistence.putEgressPath(path, null);
  }
  saveActiveProjectId(meta.projectId);
  const buildId = options.buildId ?? build.id;
  await appRouter.navigate(`/builds/${buildId}/${page}`, { replace: true });
  render(
    <MantineProvider theme={theme}>
      <ProjectProvider>
        <DriveSessionProvider>
          <OperatorPositionProvider>
            <App />
          </OperatorPositionProvider>
        </DriveSessionProvider>
      </ProjectProvider>
    </MantineProvider>,
  );
  return buildId;
}

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await appRouter.navigate('/', { replace: true });
});

describe('build pages opened at their own address', { timeout: 20_000 }, () => {
  it.each([
    ['baofeng-dm32uv', 'backup', 'Backup / Restore'],
    ['anytone-at-d890uv', 'backup', 'Backup / Restore'],
    ['anytone-at-d890uv', 'satellite-keps', 'Satellite keps'],
    ['baofeng-dm1701', 'satellite-keps', 'Satellite keps'],
  ])('%s %s opens', async (radioTargetId, page, heading) => {
    const buildId = await open(radioTargetId, page);
    expect(await screen.findByRole('heading', { name: heading }, WAIT)).toBeInTheDocument();
    expect(appRouter.state.location.pathname).toBe(`/builds/${buildId}/${page}`);
  });

  it('the storage claim page opens on a radio that offers it', async () => {
    const page = 'export/danger-zone/storage-claim';
    const buildId = await open('baofeng-dm32uv-radiofoundry', page);
    expect(await screen.findByTestId('storage-claim-page', {}, WAIT)).toBeInTheDocument();
    expect(appRouter.state.location.pathname).toBe(`/builds/${buildId}/${page}`);
  });

  it.each([
    ['backup', 'Backup / Restore'],
    ['satellite-keps', 'Satellite keps'],
    ['export/danger-zone/storage-claim', 'Unlock settings storage'],
  ])('%s shows Loading until the paths have been read', async (page, heading) => {
    const read = persistence.listEgressPathsForBuild.bind(persistence);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(persistence, 'listEgressPathsForBuild').mockImplementation(async (...args) => {
      await held;
      return read(...args);
    });
    await open('baofeng-dm32uv-radiofoundry', page);
    // The build itself has been read once the strip names it; only the paths are still missing.
    expect(await screen.findByText(BUILD_NAME, {}, WAIT)).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Loading…' }, WAIT)).toBeInTheDocument();
    expect(screen.queryByText('Unexpected Application Error!')).toBeNull();
    release();
    expect(await screen.findByRole('heading', { name: heading }, WAIT)).toBeInTheDocument();
  });

  it.each([
    ['no paths at all', () => false],
    ['file export only', (path: EgressPath) => path.formatId !== 'radio-io'],
  ])('Backup / Restore on a build with %s says so, with a way back', async (_name, keepPaths) => {
    const buildId = await open('baofeng-dm32uv', 'backup', { keepPaths });
    expect(
      await screen.findByText(/This build has no direct connection to a radio/, {}, WAIT),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Back to Export' })).toHaveAttribute(
      'href',
      `/builds/${buildId}/export`,
    );
  });

  it("a build that doesn't exist says so, with a way back", async () => {
    await open('baofeng-dm32uv', 'backup', { buildId: 'no-such-build' });
    expect(
      await screen.findByRole('heading', { name: 'Build not found' }, WAIT),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Back to builds' })).toHaveAttribute(
      'href',
      '/builds',
    );
  });
});
