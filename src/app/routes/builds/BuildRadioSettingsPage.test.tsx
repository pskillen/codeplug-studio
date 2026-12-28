import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { newRadioBuildForProfile } from '@core/domain/factories.ts';
import {
  defaultRadioSettings,
  type RadioSettings,
} from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import * as featureDetect from '@integrations/radio-io/transport/featureDetect.ts';
import * as d890Session from '../../state/atD890RadioSettingsSession.ts';
import * as rt95Session from '../../state/rt95RadioSettingsSession.ts';
import {
  clearKtWp12Mm9pdyRadioSettings,
  ktWp12Mm9pdySettingsForWrite,
  replaceSettings,
} from '../../state/ktWp12Mm9pdyRadioSettingsSession.ts';
import { DesignSystemV2Provider } from '../../components/v2/index.ts';
import { BuildLayoutProvider } from './BuildLayoutContext.tsx';
import BuildRadioSettingsPage, {
  RADIO_SETTINGS_UNSUPPORTED_MESSAGE,
} from './BuildRadioSettingsPage.tsx';

// The whole AT-D890UV page is slow to render several times over on a CI runner.
vi.setConfig({ testTimeout: 30_000 });

vi.mock('../../state/useLibrary.ts', async () => {
  const { emptyLibrary } = await import('@core/domain/factories.ts');
  return {
    useLibrary: () => ({
      projectId: 'proj',
      library: emptyLibrary(),
      loading: false,
      reload: async () => {},
      deleteEntity: async () => ({ ok: true }),
      deleteAllDigitalContacts: async () => ({ ok: true }),
      setDefaultOwnDigitalId: async () => {},
    }),
  };
});

vi.mock('../../services/radioIoSession.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/radioIoSession.ts')>();
  return { ...actual, isRadioSerialSupported: () => true };
});

vi.mock('@integrations/radio-io/transport/featureDetect.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof featureDetect>();
  return { ...actual, isCapacitorSerialSupported: vi.fn(() => false) };
});

const { setRead, clearAllOverrides } = d890Session;

const READ = {
  serial: 'ABCD1234567',
  masterIdName: 'DEMO-1',
  readAt: new Date(2026, 9, 26, 14, 2).getTime(),
  bandCode: 3,
  languageLock: 0 as const,
  decoded: {},
};

function page(profileId: string, buildId: string) {
  const { build, egress } = newRadioBuildForProfile('proj', profileId);
  return (
    <MemoryRouter>
      <BuildLayoutProvider
        value={{
          build,
          buildId,
          egressPaths: [egress],
          activeEgress: egress,
          setActiveEgressId: () => {},
          reloadEgressPaths: async () => {},
        }}
      >
        <DesignSystemV2Provider>
          <BuildRadioSettingsPage />
        </DesignSystemV2Provider>
      </BuildLayoutProvider>
    </MemoryRouter>
  );
}

function renderPage(profileId: string) {
  return render(page(profileId, `page-${profileId}`));
}

describe('BuildRadioSettingsPage', () => {
  it('shows an info banner on a radio without a settings page', () => {
    renderPage('radio-io-uv5r-mini');
    expect(screen.getByText(RADIO_SETTINGS_UNSUPPORTED_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Read a radio' })).not.toBeInTheDocument();
  });

  it('shows the KT-WP12 MM9PDY editor', () => {
    renderPage('radio-io-kt-wp12-mm9pdy');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Radio settings — KT-WP12 (MM9PDY firmware)',
    );
    expect(screen.getByRole('button', { name: 'Start from the defaults' })).toBeInTheDocument();
  });

  it('shows and names nothing of the KT-WP12 MM9PDY on production', () => {
    vi.stubGlobal('__BUILD_ENV__', 'prod');
    const { container } = renderPage('radio-io-kt-wp12-mm9pdy');
    vi.unstubAllGlobals();
    expect(screen.getByText(RADIO_SETTINGS_UNSUPPORTED_MESSAGE)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/KT-WP12|transmit range/i);
  });

  describe('from one KT-WP12 MM9PDY build straight to another', () => {
    const settings = (highHz: number, line: string): RadioSettings => ({
      ...defaultRadioSettings(),
      transmitRanges: [
        { lowHz: 144e6, highHz },
        { lowHz: 430e6, highHz: 440e6 },
      ],
      startLines: [line, ''],
    });
    const A = settings(174e6, 'BUILD A');
    const B = settings(146e6, 'BUILD B');
    const ktPage = (buildId: string) => page('radio-io-kt-wp12-mm9pdy', buildId);
    const to = (n: number) => screen.getAllByLabelText('To, MHz')[n - 1]!;
    const line = () => screen.getByLabelText('Start-up text, line 1');
    const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
    const wait = () => act(() => void vi.advanceTimersByTime(300));

    beforeEach(() => {
      vi.useFakeTimers();
      // One set each, so both are at the same revision.
      replaceSettings('a', A);
      replaceSettings('b', B);
    });
    afterEach(() => {
      cleanup();
      clearKtWp12Mm9pdyRadioSettings();
      vi.useRealTimers();
    });

    it('shows the other build’s settings, and an edit there stores only itself', () => {
      const { rerender } = render(ktPage('a'));
      expect([to(1), line()].map((el) => (el as HTMLInputElement).value)).toEqual([
        '174',
        'BUILD A',
      ]);
      rerender(ktPage('b'));
      expect([to(1), line()].map((el) => (el as HTMLInputElement).value)).toEqual([
        '146',
        'BUILD B',
      ]);
      type(to(2), '435');
      wait();
      expect(ktWp12Mm9pdySettingsForWrite('b')).toEqual({
        ...B,
        transmitRanges: [B.transmitRanges[0], { lowHz: 430e6, highHz: 435e6 }],
      });
      expect(ktWp12Mm9pdySettingsForWrite('a')).toEqual(A);
    });

    it('takes down the question about the first build', () => {
      const { rerender } = render(ktPage('a'));
      fireEvent.click(screen.getByRole('button', { name: 'Remove from this build' }));
      wait();
      expect(within(screen.getByRole('dialog')).getByText(/gone for good/)).toBeInTheDocument();
      rerender(ktPage('b'));
      wait();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(ktWp12Mm9pdySettingsForWrite('a')).toEqual(A);
      expect(ktWp12Mm9pdySettingsForWrite('b')).toEqual(B);
    });

    const leaveFor = {
      'the other build': (view: ReturnType<typeof render>) => view.rerender(ktPage('b')),
      'another page': (view: ReturnType<typeof render>) => view.unmount(),
    };
    it.each(['the other build', 'another page'] as const)(
      'saves what was just typed in the build it was typed in, on leaving for %s',
      (where) => {
        const view = render(ktPage('a'));
        type(to(1), '148');
        type(to(2), '435');
        type(line(), 'TYPED');
        leaveFor[where](view);
        const saved = {
          ...A,
          transmitRanges: [
            { lowHz: 144e6, highHz: 148e6 },
            { lowHz: 430e6, highHz: 435e6 },
          ],
          startLines: ['TYPED', ''],
        };
        expect(ktWp12Mm9pdySettingsForWrite('a')).toEqual(saved);
        wait();
        expect(ktWp12Mm9pdySettingsForWrite('a')).toEqual(saved);
        expect(ktWp12Mm9pdySettingsForWrite('b')).toEqual(B);
      },
    );

    it.each(['the other build', 'another page'] as const)(
      'saves nothing half-typed or refused, on leaving for %s',
      (where) => {
        const view = render(ktPage('a'));
        type(to(1), '14');
        type(to(2), '');
        type(line(), 'Café');
        fireEvent.click(screen.getByRole('button', { name: 'Add a range' }));
        type(screen.getAllByLabelText('From, MHz')[2]!, '145');
        leaveFor[where](view);
        wait();
        expect(ktWp12Mm9pdySettingsForWrite('a')).toEqual(A);
        expect(ktWp12Mm9pdySettingsForWrite('b')).toEqual(B);
      },
    );
  });

  it('shows the RT95 editor for stock RT95 Web Serial', () => {
    renderPage('radio-io-rt95');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Radio settings — RT95$/);
    expect(screen.getByRole('button', { name: 'Read a radio' })).toBeInTheDocument();
    expect(screen.queryByText(RADIO_SETTINGS_UNSUPPORTED_MESSAGE)).not.toBeInTheDocument();
  });

  it('adds MM9PDY firmware to the RT95 title', () => {
    renderPage('radio-io-rt95-mm9pdy');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Radio settings — RT95 (MM9PDY firmware)',
    );
  });

  it('shows the editor for a stock D890, with a plain title', () => {
    renderPage('radio-io-at-d890uv');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      /^Radio settings — AT-D890UV$/,
    );
    expect(screen.getByRole('button', { name: 'Read a radio' })).toBeInTheDocument();
    expect(screen.queryByText(RADIO_SETTINGS_UNSUPPORTED_MESSAGE)).not.toBeInTheDocument();
  });

  it('adds the MM9PDY firmware to the title for an MM9PDY D890', () => {
    renderPage('radio-io-at-d890uv-mm9pdy');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Radio settings — AT-D890UV (MM9PDY firmware)',
    );
  });

  it('shows Brandmeister AirSecurity only on the MM9PDY AT-D890UV', () => {
    const stock = renderPage('radio-io-at-d890uv');
    expect(
      screen.queryByRole('heading', { name: 'Brandmeister AirSecurity' }),
    ).not.toBeInTheDocument();
    stock.unmount();

    const other = renderPage('radio-io-uv5r-mini');
    expect(
      screen.queryByRole('heading', { name: 'Brandmeister AirSecurity' }),
    ).not.toBeInTheDocument();
    other.unmount();

    renderPage('radio-io-at-d890uv-mm9pdy');
    expect(screen.getByRole('heading', { name: 'Brandmeister AirSecurity' })).toBeInTheDocument();
  });

  describe('Danger zone Change… link', () => {
    afterEach(() => {
      clearAllOverrides('page-radio-io-at-d890uv');
      clearAllOverrides('page-radio-io-at-d890uv-mm9pdy');
      vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(false);
    });

    it('is wired from the page for both D890 targets', () => {
      for (const profile of ['radio-io-at-d890uv', 'radio-io-at-d890uv-mm9pdy']) {
        act(() => setRead(`page-${profile}`, READ));
        const { unmount } = renderPage(profile);
        expect(screen.getByRole('link', { name: 'Change…' })).toHaveAttribute(
          'href',
          `/builds/page-${profile}/export/danger-zone`,
        );
        unmount();
      }
    });

    it('is absent in the native app (Capacitor)', () => {
      vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(true);
      act(() => setRead('page-radio-io-at-d890uv', READ));
      renderPage('radio-io-at-d890uv');
      expect(screen.getByText('Frequency range')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Change…' })).toBeNull();
    });
  });
});

const TWO_BUILD_CASES = [
  {
    profileId: 'radio-io-rt95',
    session: rt95Session,
    overridesOf: (id: string) => rt95Session.getRt95RadioSettingsSession(id).overrides,
    text: { id: 'startingDisplay', label: 'Starting Display' },
    password: { first: 'Password digits', again: 'Password digits again' },
  },
  {
    profileId: 'radio-io-at-d890uv',
    session: d890Session,
    overridesOf: (id: string) => d890Session.getAtD890RadioSettingsSession(id).overrides,
    text: { id: 'powerOnLine1', label: 'Power-on line 1' },
    password: { first: 'New power-on password', again: 'Type the power-on password again' },
  },
];

describe.each(TWO_BUILD_CASES)(
  "$profileId: one build's settings page straight to another's",
  ({ profileId, session, overridesOf, text, password }) => {
    const A = `two-a-${profileId}`;
    const B = `two-b-${profileId}`;

    afterEach(() => {
      act(() => {
        for (const id of [A, B]) {
          session.clearAllOverrides(id);
          session.setShowAdvanced(id, false);
        }
      });
    });

    function openAThenB(inA: () => void = () => {}) {
      const view = render(page(profileId, A));
      inA();
      view.rerender(page(profileId, B));
    }

    const type = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });

    it('stores an edit in B when both builds leave the field at Keep', () => {
      openAThenB();
      type(text.label, 'BRAVO');
      expect(overridesOf(B).get(text.id)).toBe('BRAVO');
      expect(overridesOf(A).size).toBe(0);
    });

    it('stores an edit in B when both builds set the field to the same value', () => {
      session.setOverride(A, text.id, 'SAME');
      session.setOverride(B, text.id, 'SAME');
      openAThenB();
      type(text.label, 'BRAVO');
      expect(overridesOf(B).get(text.id)).toBe('BRAVO');
      expect(overridesOf(A).get(text.id)).toBe('SAME');
    });

    it('drops a "Clear all?" that was open in A', async () => {
      session.setOverride(A, text.id, 'ALPHA');
      session.setOverride(B, text.id, 'BRAVO');
      const view = render(page(profileId, A));
      fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
      expect(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear all' }),
      ).toBeInTheDocument();
      view.rerender(page(profileId, B));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(overridesOf(A).get(text.id)).toBe('ALPHA');
      expect(overridesOf(B).get(text.id)).toBe('BRAVO');
    });

    it('does not carry a half-typed password into B', () => {
      session.setShowAdvanced(A, true);
      session.setShowAdvanced(B, true);
      openAThenB(() => type(password.first, '123456'));
      expect(screen.getByLabelText(password.first)).toHaveValue('');
      type(password.again, '123456');
      expect(overridesOf(B).size).toBe(0);
      expect(overridesOf(A).size).toBe(0);
    });
  },
);

it('does not carry a pasted AirSecurity seed into another build', () => {
  const profileId = 'radio-io-at-d890uv-mm9pdy';
  const view = render(page(profileId, 'seed-a'));
  fireEvent.change(screen.getByLabelText('AirSecurity seed'), {
    target: { value: 'gezd gnbv gy3t qojq gezd gnbv gy3t qojq' },
  });
  expect(screen.getByRole('button', { name: 'Write seed' })).toBeEnabled();
  view.rerender(page(profileId, 'seed-b'));
  expect(screen.getByLabelText('AirSecurity seed')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Write seed' })).toBeDisabled();
});
