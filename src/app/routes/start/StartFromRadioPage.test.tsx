import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { RadioLibraryRead } from '@integrations/radio-io/readIntoLibrary.ts';
import {
  applyRadioReadToLibrary,
  type RadioReadOutcome,
} from '../../services/radioReadIntoLibrary.ts';
import { openRadioSessionForEgress } from '../../services/radioIoSession.ts';
import { ProjectContext, type ProjectContextValue } from '../../state/ProjectContext.ts';
import StartFromRadioPage from './StartFromRadioPage.tsx';

const { read, serialSupported, bleSupported, flashOffered } = vi.hoisted(() => ({
  read: vi.fn(),
  serialSupported: vi.fn(() => true),
  bleSupported: vi.fn(() => false),
  flashOffered: vi.fn(() => true),
}));

vi.mock('../../services/radioIoSession.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/radioIoSession.ts')>()),
  isRadioSerialSupported: serialSupported,
  isRadioBleSupported: bleSupported,
  openRadioSessionForEgress: vi.fn(async () => ({
    session: {},
    descriptor: { label: 'Baofeng UV-5R Mini', readIntoLibrary: { read } },
  })),
  closeRadioSession: vi.fn(async () => {}),
}));

vi.mock('../../services/radioReadIntoLibrary.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/radioReadIntoLibrary.ts')>()),
  applyRadioReadToLibrary: vi.fn(),
}));

vi.mock('../../services/startFromRadio.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/startFromRadio.ts')>()),
  firmwareFlashOfferedForTarget: flashOffered,
}));

vi.mock('../../hooks/useUnsavedNavigationGuard.ts', () => ({
  useUnsavedNavigationGuard: () => ({ modalOpen: false, stay: vi.fn(), leave: vi.fn() }),
}));

const radioRead: RadioLibraryRead = {
  modelLabel: 'Baofeng UV-5R Mini',
  profileId: 'radio-io-uv5r-mini',
  firmwareLabel: 'Stock',
  channels: [],
  zones: [],
  droppedFields: [],
  notes: [],
};

function outcomeFor(radioTargetId: string, zones = 0): RadioReadOutcome {
  return {
    ok: true,
    summary: {
      modelLabel: 'Baofeng UV-5R Mini',
      firmwareLabel: radioTargetId.endsWith('mm9pdy') ? 'MM9PDY' : 'Stock',
      channels: { created: 87, updated: 0, unchanged: 0 },
      zones: { created: zones, updated: 0, unchanged: 0, warnings: [] },
      build: {
        id: 'build-1',
        name: 'UV-5R Mini',
        action: 'created',
        radioTargetId,
        targetLabel: 'Baofeng UV-5R Mini',
        channelsLeftOut: 0,
        zonesLeftOut: 0,
      },
      droppedFields: [],
      notes: [],
    },
  };
}

function renderPage() {
  const projects: ProjectContextValue = {
    projects: [],
    activeProjectId: null,
    activeProject: null,
    loading: false,
    createProject: vi.fn(async () => 'project-1'),
    switchProject: vi.fn(),
    renameProject: vi.fn(async () => {}),
    deleteProject: vi.fn(async () => {}),
    refreshProjects: vi.fn(async () => {}),
  };
  render(
    <MemoryRouter>
      <ProjectContext.Provider value={projects}>
        <StartFromRadioPage />
      </ProjectContext.Provider>
    </MemoryRouter>,
  );
  return projects;
}

function goToRead() {
  fireEvent.click(screen.getByRole('radio', { name: /UV-5R Mini/ }));
  expect(screen.getByRole('radio', { name: /UV-5R Mini/ })).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByLabelText('Project name')).toHaveValue('My UV-5R Mini');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('StartFromRadioPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serialSupported.mockReturnValue(true);
    bleSupported.mockReturnValue(false);
    localStorage.clear();
    flashOffered.mockReturnValue(true);
    read.mockResolvedValue(radioRead);
  });

  it('lists radios that can be read into a library', () => {
    renderPage();
    const radios = within(screen.getByRole('radiogroup', { name: 'Radio' })).getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual([
      'Baofeng UV-5R MiniStock, MM9PDY or Open-UV5R-Mini firmware',
      'QYT KT-WP12 / Anysecu WP-9900Stock firmware',
    ]);
  });

  it('creates the project after connecting, reads, then offers a firmware update on stock', async () => {
    vi.mocked(applyRadioReadToLibrary).mockResolvedValue(outcomeFor('baofeng-uv5r-mini'));
    const projects = renderPage();
    goToRead();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and read' }));
    await waitFor(() => expect(applyRadioReadToLibrary).toHaveBeenCalled());
    expect(openRadioSessionForEgress).toHaveBeenCalledWith(
      { formatId: 'radio-io', profileId: 'radio-io-uv5r-mini' },
      expect.objectContaining({ purpose: 'read' }),
    );
    expect(projects.createProject).toHaveBeenCalledWith('My UV-5R Mini');
    expect(vi.mocked(applyRadioReadToLibrary).mock.calls[0]![0]).toMatchObject({
      projectId: 'project-1',
      read: radioRead,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'See next steps' }));
    const steps = within(screen.getByRole('list', { name: 'Next steps' })).getAllByRole('listitem');
    expect(steps[0]).toHaveTextContent('Update your radio’s firmware');
    expect(screen.queryByText(/Arrange your zones/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Write/ })).not.toBeInTheDocument();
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

    it('asks before saving and saves under the chosen firmware', async () => {
      read.mockResolvedValueOnce(withChoice);
      vi.mocked(applyRadioReadToLibrary).mockResolvedValue(outcomeFor('baofeng-uv5r-mini-open'));
      renderPage();
      goToRead();
      fireEvent.click(screen.getByRole('button', { name: 'Connect and read' }));
      expect(await screen.findByTestId('radio-firmware-picker')).toBeInTheDocument();
      expect(screen.getByLabelText('Stock firmware')).not.toBeChecked();
      expect(screen.getByLabelText('Open-UV5R-Mini firmware')).not.toBeChecked();
      expect(screen.getByRole('button', { name: 'Use this firmware' })).toBeDisabled();
      expect(applyRadioReadToLibrary).not.toHaveBeenCalled();
      fireEvent.click(screen.getByLabelText('Open-UV5R-Mini firmware'));
      fireEvent.click(screen.getByRole('button', { name: 'Use this firmware' }));
      await waitFor(() => expect(applyRadioReadToLibrary).toHaveBeenCalled());
      const saved = vi.mocked(applyRadioReadToLibrary).mock.calls[0]![0].read;
      expect(saved.profileId).toBe('radio-io-uv5r-mini-open');
      expect(saved.firmwareLabel).toBe('Open-UV5R-Mini firmware');
      expect(saved.firmwareChoice).toBeUndefined();
    });

    it('Cancel saves nothing', async () => {
      read.mockResolvedValueOnce(withChoice);
      renderPage();
      goToRead();
      fireEvent.click(screen.getByRole('button', { name: 'Connect and read' }));
      await screen.findByTestId('radio-firmware-picker');
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(await screen.findByText(/Nothing was saved\./)).toBeInTheDocument();
      expect(applyRadioReadToLibrary).not.toHaveBeenCalled();
      expect(screen.queryByTestId('radio-firmware-picker')).not.toBeInTheDocument();
    });

    it('shows no picker without a choice', async () => {
      vi.mocked(applyRadioReadToLibrary).mockResolvedValue(outcomeFor('baofeng-uv5r-mini'));
      renderPage();
      goToRead();
      fireEvent.click(screen.getByRole('button', { name: 'Connect and read' }));
      await waitFor(() => expect(applyRadioReadToLibrary).toHaveBeenCalled());
      expect(screen.queryByTestId('radio-firmware-picker')).not.toBeInTheDocument();
    });
  });

  it('leads with zones when the radio runs firmware with zones', async () => {
    vi.mocked(applyRadioReadToLibrary).mockResolvedValue(outcomeFor('baofeng-uv5r-mini-mm9pdy', 6));
    renderPage();
    goToRead();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and read' }));
    fireEvent.click(await screen.findByRole('button', { name: 'See next steps' }));
    const steps = within(screen.getByRole('list', { name: 'Next steps' })).getAllByRole('listitem');
    expect(steps[0]).toHaveTextContent('Arrange your zones');
    expect(screen.queryByText(/Update your radio’s firmware/)).not.toBeInTheDocument();
  });

  it('keeps the project after a failed read and reuses it when trying again', async () => {
    read.mockRejectedValueOnce(new Error('The radio did not answer.'));
    vi.mocked(applyRadioReadToLibrary).mockResolvedValue(outcomeFor('baofeng-uv5r-mini'));
    const projects = renderPage();
    goToRead();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and read' }));
    expect(await screen.findByText(/The radio did not answer/)).toHaveTextContent(
      'won’t make a copy',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(applyRadioReadToLibrary).toHaveBeenCalled());
    expect(projects.createProject).toHaveBeenCalledTimes(1);
  });

  it('does not create a project when the port is not chosen', async () => {
    vi.mocked(openRadioSessionForEgress).mockRejectedValueOnce(new Error('No port selected.'));
    const projects = renderPage();
    goToRead();
    fireEvent.click(screen.getByRole('button', { name: 'Connect and read' }));
    expect(await screen.findByText(/No port selected/)).toBeInTheDocument();
    expect(projects.createProject).not.toHaveBeenCalled();
  });

  it('explains when the browser cannot talk to the cable', () => {
    serialSupported.mockReturnValue(false);
    renderPage();
    goToRead();
    expect(screen.getByRole('button', { name: 'Connect and read' })).toBeDisabled();
    expect(
      screen.getByText('Neither a cable nor Bluetooth works on this device.'),
    ).toBeInTheDocument();
  });

  it('offers Bluetooth, swaps the cable steps for the hint and reads over it', async () => {
    bleSupported.mockReturnValue(true);
    renderPage();
    goToRead();
    expect(screen.getByText(/Plug the programming cable/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bluetooth' }));
    expect(screen.queryByText(/Plug the programming cable/)).not.toBeInTheDocument();
    expect(screen.getAllByTestId('radio-link-hint')).toHaveLength(2);
    vi.mocked(applyRadioReadToLibrary).mockResolvedValue(outcomeFor('baofeng-uv5r-mini'));
    fireEvent.click(screen.getByRole('button', { name: 'Connect and read' }));
    await waitFor(() =>
      expect(openRadioSessionForEgress).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ link: 'ble' }),
      ),
    );
  });
});
