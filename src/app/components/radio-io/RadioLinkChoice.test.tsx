import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as session from '../../services/radioIoSession.ts';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/radios/uv5r-mini/descriptor.ts';
import {
  UV5R_MINI_FFE0_LINK,
  UV5R_MINI_NUS_LINK,
} from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { AT_D890UV_DESCRIPTOR } from '@integrations/radio-io/radios/at-d890uv/descriptor.ts';
import { RADIO_LINK_KEY } from '@integrations/preferences/index.ts';
import { DEVELOPER_MODE_KEY } from '@integrations/preferences/developerMode.ts';
import DesignSystemV2Provider from '../v2/DesignSystemV2Provider.tsx';
import RadioLinkChoice from './RadioLinkChoice.tsx';
import { useRadioLinkChoice } from './useRadioLinkChoice.ts';
import type { RadioDescriptor } from '@integrations/radio-io/types.ts';

function Harness({
  descriptor,
  purpose,
  profileId,
}: {
  descriptor: RadioDescriptor;
  purpose?: 'read' | 'write';
  profileId?: string;
}) {
  const choice = useRadioLinkChoice(descriptor, { purpose, profileId });
  return (
    <DesignSystemV2Provider>
      <span data-testid="link">{choice.link}</span>
      <RadioLinkChoice choice={choice} />
    </DesignSystemV2Provider>
  );
}

function platform(serial: boolean, ble: boolean) {
  detect.serial.mockReturnValue(serial);
  detect.ble.mockReturnValue(ble);
}

function setEnv(env: string) {
  vi.stubGlobal('__BUILD_ENV__', env);
}

const detect = vi.hoisted(() => ({ serial: vi.fn(() => true), ble: vi.fn(() => true) }));

vi.mock('../../services/radioIoSession.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/radioIoSession.ts')>()),
  isRadioSerialSupported: detect.serial,
  isRadioBleSupported: detect.ble,
}));

describe('RadioLinkChoice', () => {
  beforeEach(() => {
    localStorage.clear();
    setEnv('dev');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('desktop: both on, Cable by default', () => {
    platform(true, true);
    render(<Harness descriptor={UV5R_MINI_DESCRIPTOR} />);
    expect(screen.getByTestId('link').textContent).toBe('serial');
    expect(screen.getByRole('button', { name: 'Cable' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Bluetooth' })).toBeEnabled();
  });

  it('Chrome Android: Cable off with its reason, Bluetooth default', () => {
    platform(false, true);
    render(<Harness descriptor={UV5R_MINI_DESCRIPTOR} />);
    expect(screen.getByTestId('link').textContent).toBe('ble');
    expect(screen.getByRole('button', { name: 'Cable' })).toBeDisabled();
    expect(screen.getByText('Cable needs a computer, or the Android app')).toBeTruthy();
    const hints = screen.getAllByTestId('radio-link-hint').map((h) => h.textContent);
    // No profile (a read): both links' hints.
    expect(hints).toHaveLength(2);
    expect(hints[0]).toContain('Wireless Cps');
    expect(hints[1]).toBe(UV5R_MINI_NUS_LINK.connectHint);
  });

  it('app: both on', () => {
    platform(true, true);
    render(<Harness descriptor={UV5R_MINI_DESCRIPTOR} />);
    expect(screen.getByRole('button', { name: 'Bluetooth' })).toBeEnabled();
  });

  it('serial-only browser: Bluetooth off with the unsupported line', () => {
    platform(true, false);
    render(<Harness descriptor={UV5R_MINI_DESCRIPTOR} />);
    expect(screen.getByRole('button', { name: 'Bluetooth' })).toBeDisabled();
    expect(screen.getByText(session.getRadioBleUnsupportedMessage())).toBeTruthy();
    expect(screen.getByTestId('link').textContent).toBe('serial');
  });

  it('neither: both off', () => {
    platform(false, false);
    render(<Harness descriptor={UV5R_MINI_DESCRIPTOR} />);
    expect(screen.getByRole('button', { name: 'Cable' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Bluetooth' })).toBeDisabled();
  });

  it('honours a saved choice and saves a new pick', () => {
    platform(true, true);
    localStorage.setItem(RADIO_LINK_KEY, 'ble');
    render(<Harness descriptor={UV5R_MINI_DESCRIPTOR} />);
    expect(screen.getByTestId('link').textContent).toBe('ble');
    expect(screen.getByText(/Keep this screen on/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cable' }));
    expect(screen.getByTestId('link').textContent).toBe('serial');
    expect(localStorage.getItem(RADIO_LINK_KEY)).toBe('serial');
  });

  it('prod hides it, developer mode shows it, staging shows it', () => {
    platform(true, true);
    setEnv('prod');
    const { unmount } = render(<Harness descriptor={UV5R_MINI_DESCRIPTOR} />);
    expect(screen.queryByTestId('radio-link-choice')).toBeNull();
    expect(screen.getByTestId('link').textContent).toBe('serial');
    unmount();
    localStorage.setItem(DEVELOPER_MODE_KEY, 'on');
    const second = render(<Harness descriptor={UV5R_MINI_DESCRIPTOR} />);
    expect(screen.getByTestId('radio-link-choice')).toBeTruthy();
    second.unmount();
    localStorage.clear();
    setEnv('staging');
    render(<Harness descriptor={UV5R_MINI_DESCRIPTOR} />);
    expect(screen.getByTestId('radio-link-choice')).toBeTruthy();
  });

  it('renders nothing for a radio without bleLinks', () => {
    platform(true, true);
    render(<Harness descriptor={AT_D890UV_DESCRIPTOR} />);
    expect(screen.queryByTestId('radio-link-choice')).toBeNull();
    expect(screen.getByTestId('link').textContent).toBe('serial');
  });

  it('write purpose: a link with prodWriteDisabled is hidden on prod, shown with developer mode and elsewhere', () => {
    platform(true, true);
    const readable = {
      ...UV5R_MINI_DESCRIPTOR,
      bleLinks: [{ ...UV5R_MINI_DESCRIPTOR.bleLinks![0]!, prodDisabled: false }],
    } as RadioDescriptor;
    setEnv('prod');
    const read = render(<Harness descriptor={readable} purpose="read" />);
    expect(screen.getByTestId('radio-link-choice')).toBeTruthy();
    read.unmount();
    const write = render(<Harness descriptor={readable} purpose="write" />);
    expect(screen.queryByTestId('radio-link-choice')).toBeNull();
    expect(screen.getByTestId('link').textContent).toBe('serial');
    write.unmount();
    localStorage.setItem(DEVELOPER_MODE_KEY, 'on');
    const dev = render(<Harness descriptor={readable} purpose="write" />);
    expect(screen.getByTestId('radio-link-choice')).toBeTruthy();
    dev.unmount();
    localStorage.clear();
    setEnv('staging');
    render(<Harness descriptor={readable} purpose="write" />);
    expect(screen.getByTestId('radio-link-choice')).toBeTruthy();
  });

  it('a profile narrows the hints to its own link', () => {
    platform(true, true);
    localStorage.setItem(RADIO_LINK_KEY, 'ble');
    const open = render(
      <Harness descriptor={UV5R_MINI_DESCRIPTOR} profileId="radio-io-uv5r-mini-open" />,
    );
    expect(screen.getAllByTestId('radio-link-hint').map((h) => h.textContent)).toEqual([
      UV5R_MINI_NUS_LINK.connectHint,
    ]);
    open.unmount();
    render(<Harness descriptor={UV5R_MINI_DESCRIPTOR} profileId="radio-io-uv5r-mini-mm9pdy" />);
    expect(screen.getAllByTestId('radio-link-hint').map((h) => h.textContent)).toEqual([
      UV5R_MINI_FFE0_LINK.connectHint,
    ]);
  });

  it('write purpose on prod: the Open profile Bluetooth Write is hidden, shown with developer mode and on dev', () => {
    platform(true, true);
    const d = {
      ...UV5R_MINI_DESCRIPTOR,
      bleLinks: [
        { ...UV5R_MINI_FFE0_LINK, prodDisabled: false },
        { ...UV5R_MINI_NUS_LINK, prodDisabled: false },
      ],
      bleLinksForProfile: (p?: string) =>
        p === 'radio-io-uv5r-mini-open'
          ? [{ ...UV5R_MINI_NUS_LINK, prodDisabled: false }]
          : [{ ...UV5R_MINI_FFE0_LINK, prodDisabled: false }],
    } as RadioDescriptor;
    const props = {
      descriptor: d,
      purpose: 'write' as const,
      profileId: 'radio-io-uv5r-mini-open',
    };
    setEnv('prod');
    const prod = render(<Harness {...props} />);
    expect(screen.queryByTestId('radio-link-choice')).toBeNull();
    prod.unmount();
    localStorage.setItem(DEVELOPER_MODE_KEY, 'on');
    const dev = render(<Harness {...props} />);
    expect(screen.getByTestId('radio-link-choice')).toBeTruthy();
    dev.unmount();
    localStorage.clear();
    setEnv('dev');
    render(<Harness {...props} />);
    expect(screen.getByTestId('radio-link-choice')).toBeTruthy();
  });
});
