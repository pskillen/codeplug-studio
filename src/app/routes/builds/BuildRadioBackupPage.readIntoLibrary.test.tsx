import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import { RadioClosedError } from '@integrations/radio-io/kit/errors.ts';
import type { RadioLibraryRead } from '@integrations/radio-io/readIntoLibrary.ts';
import { DesignSystemV2Provider } from '../../components/v2/index.ts';
import {
  applyRadioReadToLibrary,
  type RadioReadOutcome,
} from '../../services/radioReadIntoLibrary.ts';
import { closeRadioSession, openRadioSessionForEgress } from '../../services/radioIoSession.ts';
import { persistence } from '../../state/persistence.ts';
import { ProjectContext } from '../../state/ProjectContext.ts';
import { BuildLayoutProvider } from './BuildLayoutContext.tsx';
import BuildRadioBackupPage from './BuildRadioBackupPage.tsx';

const { read, serialSupported, bleSupported, session } = vi.hoisted(() => ({
  read: vi.fn(),
  serialSupported: vi.fn(),
  bleSupported: vi.fn(),
  session: { radio: {}, descriptor: {} },
}));

vi.mock('../../services/radioIoSession.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/radioIoSession.ts')>();
  return {
    ...actual,
    isRadioSerialSupported: serialSupported,
    isRadioBleSupported: bleSupported,
    descriptorsForEgress: (egress: Parameters<typeof actual.descriptorsForEgress>[0]) =>
      actual
        .descriptorsForEgress(egress)
        .map((descriptor) =>
          descriptor.readIntoLibrary ? { ...descriptor, readIntoLibrary: { read } } : descriptor,
        ),
    openRadioSessionForEgress: vi.fn(async () => ({ session })),
    closeRadioSession: vi.fn(async () => {}),
  };
});

vi.mock('../../services/radioReadIntoLibrary.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/radioReadIntoLibrary.ts')>()),
  applyRadioReadToLibrary: vi.fn(),
}));

vi.mock('../../hooks/useUnsavedNavigationGuard.ts', () => ({
  useUnsavedNavigationGuard: () => ({ modalOpen: false, stay: vi.fn(), leave: vi.fn() }),
}));

const radioRead: RadioLibraryRead = {
  modelLabel: 'Baofeng UV-5R Mini',
  profileId: 'radio-io-uv5r-mini',
  firmwareLabel: 'Stock firmware',
  channels: [],
  zones: [],
  droppedFields: ['Busy channel lockout'],
  notes: [],
};

const outcome: RadioReadOutcome = {
  ok: true,
  summary: {
    modelLabel: radioRead.modelLabel,
    firmwareLabel: radioRead.firmwareLabel,
    channels: { created: 12, updated: 3, unchanged: 40 },
    zones: { created: 0, updated: 0, unchanged: 0, warnings: [] },
    build: {
      id: 'destination',
      name: 'Mini',
      action: 'updated',
      radioTargetId: 'baofeng-uv5r-mini',
      targetLabel: 'UV-5R Mini',
      channelsLeftOut: 0,
      zonesLeftOut: 0,
    },
    droppedFields: radioRead.droppedFields,
    notes: [],
  },
};

function renderPage(profile = 'radio-io-uv5r-mini', activeProjectId: string | null = 'project-1') {
  const { build, egress, egressPaths } = newRadioBuildForProfile('project-1', profile);
  render(
    <MemoryRouter initialEntries={[`/builds/${build.id}/backup`]}>
      <ProjectContext.Provider
        value={{
          projects: [],
          activeProjectId,
          activeProject: null,
          loading: false,
          createProject: vi.fn(),
          switchProject: vi.fn(),
          renameProject: vi.fn(),
          deleteProject: vi.fn(),
          refreshProjects: vi.fn(),
        }}
      >
        <BuildLayoutProvider
          value={{
            build,
            buildId: build.id,
            egressPaths,
            activeEgress: egress,
            setActiveEgressId: vi.fn(),
            reloadEgressPaths: vi.fn(),
          }}
        >
          <DesignSystemV2Provider>
            <BuildRadioBackupPage />
          </DesignSystemV2Provider>
        </BuildLayoutProvider>
      </ProjectContext.Provider>
    </MemoryRouter>,
  );
  return { build, egress };
}

const readButton = () => screen.getByRole('button', { name: 'Read into library' });

beforeEach(() => {
  vi.clearAllMocks();
  serialSupported.mockReturnValue(true);
  bleSupported.mockReturnValue(false);
  localStorage.clear();
  read.mockResolvedValue(radioRead);
  vi.mocked(applyRadioReadToLibrary).mockResolvedValue(outcome);
});

describe('Backup / Restore Read into library', () => {
  it.each(['radio-io-uv5r-mini', 'radio-io-uv5r-mini-mm9pdy'])(
    'shows the action for %s',
    (profile) => {
      renderPage(profile);
      expect(screen.getByRole('heading', { name: 'Read into library' })).toBeInTheDocument();
      expect(readButton()).toBeEnabled();
    },
  );

  it('omits the action for a radio without the adapter hook', () => {
    renderPage('radio-io-dm32uv');
    expect(screen.queryByRole('button', { name: 'Read into library' })).not.toBeInTheDocument();
  });

  it('disables the action without serial support', () => {
    serialSupported.mockReturnValue(false);
    renderPage();
    expect(readButton()).toBeDisabled();
  });

  it('disables the action without an active project', () => {
    renderPage('radio-io-uv5r-mini', null);
    expect(readButton()).toBeDisabled();
  });

  it('closes the session before applying the read and shows the summary', async () => {
    const { build, egress } = renderPage();
    fireEvent.click(readButton());
    expect(await screen.findByText('Library and build changes are saved.')).toBeInTheDocument();
    expect(openRadioSessionForEgress).toHaveBeenCalledWith(egress, {
      forcePortSelection: true,
      purpose: 'read',
      link: 'serial',
      signal: expect.any(AbortSignal),
    });
    expect(read).toHaveBeenCalledWith(session, {
      onProgress: expect.any(Function),
      signal: expect.any(AbortSignal),
    });
    expect(closeRadioSession).toHaveBeenCalledWith(session);
    expect(closeRadioSession).toHaveBeenCalledBefore(vi.mocked(applyRadioReadToLibrary));
    expect(applyRadioReadToLibrary).toHaveBeenCalledWith({
      persistence,
      projectId: 'project-1',
      read: radioRead,
      startedFromBuildId: build.id,
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(screen.getByText('Channels: 12 created, 3 updated, 40 unchanged')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Mini' })).toHaveAttribute(
      'href',
      '/builds/destination/export',
    );
    expect(screen.getByText('Busy channel lockout')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('heading', { name: 'Read complete' })).not.toBeInTheDocument();
  });

  describe('firmware choice', () => {
    const withChoice: RadioLibraryRead = {
      ...radioRead,
      firmwareChoice: {
        prompt: "Studio can't tell which firmware this radio runs over the cable. Which is it?",
        options: [
          { profileId: 'radio-io-uv5r-mini', firmwareLabel: 'Stock firmware' },
          { profileId: 'radio-io-uv5r-mini-open', firmwareLabel: 'Open-UV5R-Mini firmware' },
        ],
      },
    };

    it('asks after the session closes, and saves under the chosen firmware', async () => {
      read.mockResolvedValueOnce(withChoice);
      renderPage();
      fireEvent.click(readButton());
      expect(await screen.findByTestId('radio-firmware-picker')).toBeInTheDocument();
      expect(screen.getByText(withChoice.firmwareChoice!.prompt)).toBeInTheDocument();
      expect(screen.getByLabelText('Stock firmware')).not.toBeChecked();
      expect(screen.getByLabelText('Open-UV5R-Mini firmware')).not.toBeChecked();
      expect(screen.getByRole('button', { name: 'Use this firmware' })).toBeDisabled();
      expect(closeRadioSession).toHaveBeenCalledWith(session);
      expect(applyRadioReadToLibrary).not.toHaveBeenCalled();
      fireEvent.click(screen.getByLabelText('Open-UV5R-Mini firmware'));
      fireEvent.click(screen.getByRole('button', { name: 'Use this firmware' }));
      expect(await screen.findByText('Library and build changes are saved.')).toBeInTheDocument();
      const expected: RadioLibraryRead = { ...withChoice };
      delete expected.firmwareChoice;
      expect(applyRadioReadToLibrary).toHaveBeenCalledWith(
        expect.objectContaining({
          read: {
            ...expected,
            profileId: 'radio-io-uv5r-mini-open',
            firmwareLabel: 'Open-UV5R-Mini firmware',
          },
        }),
      );
    });

    it('saves the recommended option when it is left ticked', async () => {
      read.mockResolvedValueOnce({
        ...withChoice,
        firmwareChoice: {
          ...withChoice.firmwareChoice!,
          recommendedProfileId: 'radio-io-uv5r-mini',
        },
      });
      renderPage();
      fireEvent.click(readButton());
      fireEvent.click(await screen.findByRole('button', { name: 'Use this firmware' }));
      await waitFor(() => expect(applyRadioReadToLibrary).toHaveBeenCalled());
      expect(vi.mocked(applyRadioReadToLibrary).mock.calls[0]![0].read.profileId).toBe(
        'radio-io-uv5r-mini',
      );
    });

    it('Cancel saves nothing and says so', async () => {
      read.mockResolvedValueOnce(withChoice);
      renderPage();
      fireEvent.click(readButton());
      await screen.findByTestId('radio-firmware-picker');
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(await screen.findByText(/Nothing was saved\./)).toBeInTheDocument();
      expect(applyRadioReadToLibrary).not.toHaveBeenCalled();
      expect(readButton()).toBeEnabled();
    });

    it('shows no picker when the read has no choice', async () => {
      renderPage();
      fireEvent.click(readButton());
      expect(await screen.findByText('Library and build changes are saved.')).toBeInTheDocument();
      expect(screen.queryByTestId('radio-firmware-picker')).not.toBeInTheDocument();
    });
  });

  it('shows a thrown read error and allows a retry', async () => {
    read.mockRejectedValueOnce(new Error('The radio disconnected.'));
    renderPage();
    fireEvent.click(readButton());
    expect(await screen.findByText('The radio disconnected.')).toBeInTheDocument();
    expect(closeRadioSession).toHaveBeenCalledWith(session);
    expect(applyRadioReadToLibrary).not.toHaveBeenCalled();
    expect(readButton()).toBeEnabled();
  });

  it('releases the session and skips the save when cancelled', async () => {
    read.mockImplementationOnce(
      (_session, { signal }: { signal: AbortSignal }) =>
        new Promise<RadioLibraryRead>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    );
    renderPage();
    fireEvent.click(readButton());
    await waitFor(() => expect(read).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(readButton()).toBeEnabled());
    expect(closeRadioSession).toHaveBeenCalledWith(session);
    expect(applyRadioReadToLibrary).not.toHaveBeenCalled();
  });

  it('shows a service failure without a success modal', async () => {
    vi.mocked(applyRadioReadToLibrary).mockResolvedValueOnce({
      ok: false,
      message:
        'Could not apply the radio read. 1 channels and 0 zones saved. The build may have been partially saved.',
    });
    renderPage();
    fireEvent.click(readButton());
    expect(await screen.findByText(/Could not apply the radio read\./)).toBeInTheDocument();
    expect(screen.queryByText('Library and build changes are saved.')).not.toBeInTheDocument();
    expect(readButton()).toBeEnabled();
  });
});

describe('Backup tab link choice', () => {
  beforeEach(() => bleSupported.mockReturnValue(true));

  it('offers Cable / Bluetooth for the Mini and not for a D890', () => {
    renderPage();
    expect(screen.getByTestId('radio-link-choice')).toBeInTheDocument();
    cleanup();
    renderPage('radio-io-at-d890uv');
    expect(screen.queryByTestId('radio-link-choice')).not.toBeInTheDocument();
  });

  it('Read into library over Bluetooth passes link ble', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Bluetooth' }));
    expect(screen.queryByTestId('radio-link-read-note')).not.toBeInTheDocument();
    fireEvent.click(readButton());
    expect(await screen.findByText('Library and build changes are saved.')).toBeInTheDocument();
    expect(openRadioSessionForEgress).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ link: 'ble', purpose: 'read' }),
    );
  });

  it('cancel during the Bluetooth open closes what the open returns and shows no TypeError', async () => {
    let finishOpen!: () => void;
    let seenSignal: AbortSignal | undefined;
    vi.mocked(openRadioSessionForEgress).mockImplementationOnce(
      (_egress, opts) =>
        new Promise((resolve) => {
          seenSignal = opts?.signal;
          finishOpen = () => resolve({ session, descriptor: {} } as never);
        }),
    );
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Bluetooth' }));
    const backup = screen.getByRole('button', { name: 'Backup radio' });
    fireEvent.click(backup);
    fireEvent.click(backup);
    expect(openRadioSessionForEgress).toHaveBeenCalledTimes(1);
    expect(seenSignal).toBeInstanceOf(AbortSignal);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    finishOpen();
    await waitFor(() => expect(closeRadioSession).toHaveBeenCalledWith(session));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Backup radio' })).toBeEnabled());
    expect(screen.queryByText(/TypeError|Cannot read/)).not.toBeInTheDocument();
  });

  it('Backup radio over Bluetooth passes link ble and uses the Bluetooth wording on a drop', async () => {
    vi.mocked(openRadioSessionForEgress).mockRejectedValueOnce(new RadioClosedError());
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Bluetooth' }));
    fireEvent.click(screen.getByRole('button', { name: 'Backup radio' }));
    expect((await screen.findAllByText(/The Bluetooth link dropped/)).length).toBeGreaterThan(0);
    expect(openRadioSessionForEgress).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ link: 'ble' }),
    );
  });
});
