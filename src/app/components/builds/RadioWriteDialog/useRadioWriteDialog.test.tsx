import { MantineProvider } from '@mantine/core';
import { persistence } from '../../../state/persistence.ts';
import { newSatellite } from '@core/domain/factories.ts';
import type { WriteStepperConfig } from '../RadioWriteStepper/types.ts';
import { act, render, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import { useRadioWriteDialog } from './useRadioWriteDialog.tsx';

const openMock = vi.fn();
const flowArgs = vi.fn();
const refresh = '2024-02-14T00:00:00Z';
vi.mock('../RadioWriteStepper/RadioWriteStepper.tsx', () => ({
  default: ({ config }: { config: WriteStepperConfig }) => (
    <span>
      {config.kepsSummary} {config.kepsLastUpdatedIso}
    </span>
  ),
}));

vi.mock('../RadioWriteStepper/useRadioWriteFlow.tsx', () => ({
  useRadioWriteFlow: (args: unknown) => {
    flowArgs(args);
    return {
      view: { open: false, busy: false, step: 'whatToWrite' },
      actions: {},
      open: openMock,
      checkResult: null,
    };
  },
}));

vi.mock('../../../state/useProjects.ts', () => ({
  useProjects: () => ({
    activeProjectId: 'p1',
    activeProject: { satelliteLibraryLastUpdated: refresh },
  }),
}));

vi.mock('../../../state/atD890RadioSettingsSession.ts', () => ({
  useAtD890RadioSettingsSession: () => ({ overrides: {}, applyToEveryRadio: false }),
  atD890OverrideCount: () => 0,
  overridesForWrite: () => [],
  setApplyToEveryRadio: vi.fn(),
  setWriteSettingsRequested: vi.fn(),
}));

vi.mock('../../../state/rt95RadioSettingsSession.ts', () => ({
  useRt95RadioSettingsSession: () => ({ overrides: {}, writeSettingsRequested: false }),
  rt95OverrideCount: () => 0,
  overridesForWrite: () => [],
  setWriteSettingsRequested: vi.fn(),
}));

vi.mock('../../../services/radioIoSession.ts', () => ({
  descriptorsForEgress: () => [
    {
      label: 'D890',
      modelIds: ['AT-D890UV'],
      writeVerify: undefined,
    },
  ],
  isRadioSerialSupported: () => true,
  isRadioBleSupported: () => false,
  getRadioSerialUnsupportedMessage: () => 'no serial',
  getRadioBleUnsupportedMessage: () => 'no ble',
}));

vi.mock('../../../services/egress/writeShellOptions.ts', () => ({
  resolveWriteShellOptions: () => ({
    radioLabel: 'D890',
    parts: { contacts: true, keps: true, settings: false },
    contactStore: 'generic',
    readPlan: true,
    programHoldSafeMs: 30_000,
    restartAfterEndSeconds: 0,
    check: { available: false },
    keps: { writeFn: vi.fn(), session: 'after-restart' },
  }),
}));

vi.mock('../../../services/radioWriteEnvGate.ts', () => ({
  resolveRadioWriteGate: () => 'enabled',
}));

vi.mock('../../../state/persistence.ts', () => ({
  persistence: { listSatellites: vi.fn(async () => []) },
}));

vi.mock('../../../lib/loadLibrarySlice.ts', () => ({
  loadLibrarySlice: vi.fn(async () => ({
    channels: [],
    zones: [],
    scanLists: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    aprsConfiguration: null,
  })),
}));

const build = { id: 'b1', revision: 1, radioTargetId: 'at-d890' } as RadioBuild;
const egress = {
  id: 'e1',
  profileId: 'radio-io-at-d890uv',
  formatId: 'radio-io',
} as EgressPath;

describe('useRadioWriteDialog', () => {
  it('opens with only keps ticked', () => {
    const { result } = renderHook(() => useRadioWriteDialog({ build, egress }));
    act(() => {
      result.current.open({ codeplug: false, contacts: false, settings: false, keps: true });
    });
    expect(openMock).toHaveBeenCalledWith({
      codeplug: false,
      contacts: false,
      settings: false,
      keps: true,
    });
  });
});

it('shares the opening time, eligible count and library refresh with the dialog', async () => {
  const now = new Date('2024-02-15T00:00:00Z');
  vi.setSystemTime(now);
  try {
    const sat = newSatellite('p1', 'ISS', 25544, {
      transmitters: [
        {
          id: 'fm',
          label: 'FM',
          mode: 'FM',
          uplinkHz: 145850000,
          downlinkHz: 436795000,
          source: 'manual',
          includeInWrite: true,
          dismissed: false,
          uplinkToneHz: null,
          downlinkToneHz: null,
          satnogsUuid: null,
          satnogsAlive: null,
          satnogsStatus: null,
          satnogsSyncedAt: null,
        },
      ],
    });
    vi.mocked(persistence.listSatellites).mockResolvedValueOnce([
      sat,
      { ...sat, id: 'old', tleLine1: sat.tleLine1.replace('24045', '23045') },
    ]);
    const { result } = renderHook(() =>
      useRadioWriteDialog({
        build,
        egress: { ...egress, profileId: 'radio-io-dm32uv-radiofoundry' },
      }),
    );
    await act(async () => {
      result.current.open({ keps: true });
      vi.setSystemTime(new Date('2024-05-01'));
    });
    expect(openMock).toHaveBeenLastCalledWith({ keps: true }, now);
    expect(flowArgs).toHaveBeenLastCalledWith(
      expect.objectContaining({ kepsLastUpdatedIso: refresh }),
    );
    const { container } = render(<MantineProvider>{result.current.element}</MantineProvider>);
    expect(container).toHaveTextContent('1 satellite ' + refresh);
  } finally {
    vi.useRealTimers();
  }
});
