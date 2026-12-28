import 'fake-indexeddb/auto';
import { MantineProvider } from '@mantine/core';
import { emptyLibrary } from '@core/domain/factories.ts';
import { setDeveloperMode, DEVELOPER_MODE_KEY } from '@integrations/preferences/developerMode.ts';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ProjectContext, type ProjectContextValue } from '../../state/ProjectContext.ts';
import { OperatorPositionProvider } from '../../state/operatorPosition.tsx';
import RadioRfCapabilitiesSection from '../builds/RadioRfCapabilitiesSection.tsx';
import ChannelSetPicker from '../channelSets/ChannelSetPicker.tsx';
import LandingSupport from '../landing/LandingSupport.tsx';
import AddFromDataSourceModal from '../library/AddFromDataSourceModal.tsx';
import ChannelListFilters, { ChannelListAppliedFilters } from '../library/ChannelListFilters.tsx';
import RepeaterDirectorySearch from '../repeaters/RepeaterDirectorySearch.tsx';
import DesignSystemV2Provider from '../v2/DesignSystemV2Provider.tsx';
import ChannelModePicker, { AddModeMenu } from './ChannelModePicker.tsx';

// The prod site's gate: `__BUILD_ENV__` is 'local' under vitest, where dPMR is offered.
vi.mock('../../services/prodFeatureGate.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/prodFeatureGate.ts')>();
  return {
    ...actual,
    resolveDpmrGate: (options: { developerMode?: boolean } = {}) =>
      actual.resolveDpmrGate({ ...options, buildEnv: 'prod' }),
  };
});
vi.mock('../../state/useProjects.ts', () => ({ useProjects: () => ({ activeProjectId: 'p' }) }));
const library = emptyLibrary();
vi.mock('../../state/useLibrary.ts', () => ({ useLibrary: () => ({ library }) }));
vi.mock('../CodeplugMap/CodeplugMap.tsx', () => ({ default: () => null }));

const NO_PROJECT: ProjectContextValue = {
  projects: [],
  activeProjectId: null,
  activeProject: null,
  loading: false,
  createProject: async () => 'p',
  switchProject: () => undefined,
  renameProject: async () => undefined,
  deleteProject: async () => undefined,
  refreshProjects: async () => undefined,
};

function show(ui: ReactNode, entry = '/') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <MantineProvider>
        <DesignSystemV2Provider>
          <ProjectContext.Provider value={NO_PROJECT}>
            <OperatorPositionProvider>{ui}</OperatorPositionProvider>
          </ProjectContext.Provider>
        </DesignSystemV2Provider>
      </MantineProvider>
    </MemoryRouter>,
  );
}

const noop = () => undefined;
const dpmrItem = () => screen.queryByRole('menuitem', { name: 'dPMR', hidden: true });

async function openMenu(name: RegExp, role = 'button') {
  fireEvent.click(screen.getByRole(role, { name }));
  await screen.findByRole('menuitem', { name: 'M17', hidden: true });
}

// jsdom has no scrollIntoView, which an open Select calls.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => localStorage.removeItem(DEVELOPER_MODE_KEY));

describe('dPMR with the gate closed', () => {
  const picker = (mode: 'fm' | 'dpmr') => (
    <ChannelModePicker
      modes={[mode]}
      onSwitch={noop}
      onAdd={noop}
      onRemove={noop}
      onPreset={noop}
    />
  );

  it('is not in the mode picker’s More menu', async () => {
    show(picker('fm'));
    await openMenu(/More/, 'radio');
    expect(dpmrItem()).toBeNull();
    act(() => setDeveloperMode(true));
    expect(dpmrItem()).not.toBeNull();
  });

  it('stays in the picker of a channel that has it', async () => {
    show(picker('dpmr'));
    await openMenu(/dPMR/, 'radio');
    expect(dpmrItem()).not.toBeNull();
  });

  it('cannot be added as another mode', async () => {
    show(<AddModeMenu modes={['fm']} onAdd={noop} variant="chip" />);
    await openMenu(/Add another mode/);
    expect(dpmrItem()).toBeNull();
  });

  it('is not a channel list mode filter', async () => {
    show(<ChannelListFilters />);
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
    fireEvent.click(await screen.findByText('Modes'));
    expect(await screen.findByText('M17')).toBeInTheDocument();
    expect(screen.queryByText('dPMR')).toBeNull();
    act(() => setDeveloperMode(true));
    expect(screen.getByText('dPMR')).toBeInTheDocument();
  });

  it('stays listed and removable as a filter already chosen', async () => {
    show(
      <>
        <ChannelListFilters />
        <ChannelListAppliedFilters />
      </>,
      '/?mode=dpmr',
    );
    expect(screen.getByText('dPMR')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
    fireEvent.click(await screen.findByText('Modes'));
    expect(await screen.findAllByText('dPMR')).toHaveLength(2);
  });

  it('is not a repeater directory mode filter', () => {
    show(<RepeaterDirectorySearch source="ukrepeater" title="UK" description="UK" />);
    const options = () =>
      [...document.querySelectorAll('[role="listbox"][aria-label="Mode filter"] [role="option"]')]
        .map((o) => o.textContent)
        .join(' ');
    expect(options()).toContain('M17');
    expect(options()).not.toContain('dPMR');
    act(() => setDeveloperMode(true));
    expect(options()).toContain('dPMR');
  });

  it('has no channel set', async () => {
    show(<ChannelSetPicker />);
    fireEvent.click(screen.getAllByRole('combobox')[0]!);
    await screen.findByRole('option', { name: /^PMR446/, hidden: true });
    expect(screen.queryByRole('option', { name: /dPMR446/, hidden: true })).toBeNull();
    act(() => setDeveloperMode(true));
    expect(screen.getByRole('option', { name: /dPMR446/, hidden: true })).toBeInTheDocument();
  });

  it('is not named in the Add from… copy', () => {
    show(<AddFromDataSourceModal opened onClose={noop} />);
    expect(screen.getByText(/frequency grids such as PMR446, UK CB/)).toBeInTheDocument();
    expect(screen.queryByText(/dPMR/)).toBeNull();
    act(() => setDeveloperMode(true));
    expect(screen.getByText(/PMR446, dPMR446, UK CB/)).toBeInTheDocument();
  });

  it('is not in the landing page’s radio finder or support table', () => {
    show(
      <LandingSupport
        {...{ onStartFromRadio: noop, onStartProject: noop }}
        {...{ onOpenDrive: noop, onImport: noop }}
      />,
    );
    const table = within(screen.getByRole('region', { name: 'Support matrix' }));
    expect(table.getByRole('columnheader', { name: 'M17' })).toBeInTheDocument();
    expect(screen.queryByText('dPMR')).toBeNull();
    act(() => setDeveloperMode(true));
    expect(table.getByRole('columnheader', { name: 'dPMR' })).toBeInTheDocument();
  });

  it('is not in a build’s list of supported modes', () => {
    show(<RadioRfCapabilitiesSection radioTargetId="baofeng-dm32uv-radiofoundry" />);
    expect(screen.getByText('FM, DMR, M17, NXDN, P25, YSF')).toBeInTheDocument();
    expect(screen.queryByText(/dpmr/i)).toBeNull();
    act(() => setDeveloperMode(true));
    expect(screen.getByText('FM, DMR, M17, NXDN, P25, dPMR, YSF')).toBeInTheDocument();
  });
});
