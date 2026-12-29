import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newChannel, newRadioBuildForProfile, newZone } from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import type {
  EffectiveForbidTransmit,
  ForbidTransmitOverride,
} from '@core/models/channelBehaviourDefaults.ts';
import type { Channel, Zone } from '@core/models/library.ts';
import { BuildLayoutProvider } from '../../routes/builds/BuildLayoutContext.tsx';
import { DesignSystemV2Provider } from '../v2/index.ts';
import ExportBuildCpsPanel from './ExportBuildCpsPanel.tsx';

const library = vi.hoisted(() => ({ channels: [] as unknown[], zones: [] as unknown[] }));

vi.mock('../../state/useProjects.ts', () => ({
  useProjects: () => ({ activeProjectId: 'p1', activeProject: { name: 'Demo', interchange: {} } }),
}));
vi.mock('../../state/useFormatBuilds.ts', () => ({
  useFormatBuilds: () => ({ putBuild: vi.fn() }),
}));
vi.mock('../../state/persistence.ts', () => {
  const none = vi.fn(async () => []);
  return {
    persistence: {
      loadProjectMeta: vi.fn(async () => null),
      listChannels: vi.fn(async () => library.channels),
      listZones: vi.fn(async () => library.zones),
      listTalkGroups: none,
      listDigitalContacts: none,
      listAnalogContacts: none,
      listRxGroupLists: none,
      listScanLists: none,
      listOwnDigitalIds: none,
      listAprsConfigurations: none,
    },
  };
});

function channel(id: string, forbidTransmit: ForbidTransmitOverride): Channel {
  return {
    ...newChannel('p1', id),
    id,
    rxFrequency: 145_500_000,
    txFrequency: 145_500_000,
    forbidTransmit,
    modeProfiles: [defaultModeProfile('fm')],
  };
}

function show(defaultForbidTransmit: EffectiveForbidTransmit | undefined, excluded: string[] = []) {
  const { build, egress, egressPaths } = newRadioBuildForProfile('p1', 'opengd77-1701');
  build.exportSettings = { ...build.exportSettings, defaultForbidTransmit };
  build.channelOverrides = excluded.map((libraryEntityId) => ({ libraryEntityId, excluded: true }));
  render(
    <MemoryRouter>
      <DesignSystemV2Provider>
        <BuildLayoutProvider
          value={{
            build,
            buildId: build.id,
            egressPaths,
            activeEgress: egress,
            setActiveEgressId: vi.fn(),
            reloadEgressPaths: vi.fn(async () => {}),
          }}
        >
          <ExportBuildCpsPanel build={build} panelMode="settings" />
        </BuildLayoutProvider>
      </DesignSystemV2Provider>
    </MemoryRouter>,
  );
}

describe('channels that still transmit in a receive-only build', () => {
  beforeEach(() => {
    const channels = [
      channel('a', 'allow'),
      channel('b', 'allow'),
      channel('c', 'default'),
      channel('d', 'forbid'),
    ];
    const zone: Zone = {
      ...newZone('p1', 'Zone'),
      members: channels.map((row) => ({ kind: 'channel', channelId: row.id })),
    };
    library.channels = channels;
    library.zones = [zone];
  });

  it('says that a channel with its own setting keeps it', async () => {
    show(undefined);
    expect(
      await screen.findByText(/0 active build defaults · 3 channels with overrides/),
    ).toBeVisible();
    expect(
      screen.getByText(/^What this build uses .* A channel with its own setting keeps it\.$/),
    ).toBeInTheDocument();
  });

  it('opens the same report for saved choices and explicit skips on the settings page', async () => {
    show('allow', ['b']);
    fireEvent.click(screen.getByRole('button', { name: 'View build report' }));
    expect(await screen.findByText('Left out by this build · 1')).toBeVisible();
    fireEvent.click(screen.getByText('Left out by this build · 1'));
    expect(screen.getByText('Left out')).toBeVisible();
    expect(screen.getByText('b')).toBeVisible();
  });

  it('counts the channels set to Allow TX themselves', async () => {
    show('forbid');
    expect(await screen.findByText(/^2 channels still allow TX/)).toBeInTheDocument();
  });

  it('counts matching overrides once and links exceptions to their library channel', async () => {
    show('forbid');
    expect(
      await screen.findByText('1 active build default · 3 channels with overrides'),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'a' })).toHaveAttribute('href', '/library/channels/a');
    expect(screen.getByText('1 channel with the same setting as the build default')).toBeVisible();
  });

  it('leaves out channels that are not in the build', async () => {
    show('forbid', ['b']);
    expect(await screen.findByText(/^1 channel still allows TX/)).toBeInTheDocument();
  });

  it('says nothing when the build allows transmitting, or no channel is set to', async () => {
    show('allow');
    library.channels = library.channels.slice(2);
    show('forbid');
    await screen.findByText('1 active build default · 1 channel with overrides');
    expect(screen.queryByText(/still allows? TX/)).not.toBeInTheDocument();
  });
});
