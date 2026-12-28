import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EgressPath } from '@core/models/egressPath.ts';
import {
  SETTING_FIELDS,
  defaultRadioSettings,
  type RadioSettings,
} from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { readKtWp12Mm9pdySettingsFromRadio } from '../../services/radioIoKtWp12Mm9pdySettingsRead.ts';
import {
  clearKtWp12Mm9pdyRadioSettings,
  ktWp12Mm9pdySettingsForWrite,
  replaceSettings,
  setRead,
} from '../../state/ktWp12Mm9pdyRadioSettingsSession.ts';
import { DesignSystemV2Provider } from '../v2/index.ts';
import KtWp12Mm9pdyRadioSettingsEditor from './KtWp12Mm9pdyRadioSettingsEditor.tsx';

vi.mock('../../services/radioIoKtWp12Mm9pdySettingsRead.ts', () => ({
  readKtWp12Mm9pdySettingsFromRadio: vi.fn(),
}));
vi.mock('../../services/radioIoSession.ts', async (original) => ({
  ...(await original<object>()),
  isRadioSerialSupported: () => true,
}));

const egress = { id: 'e1', profileId: 'radio-io-kt-wp12-mm9pdy' } as EgressPath;
const show = () =>
  render(
    <DesignSystemV2Provider>
      <KtWp12Mm9pdyRadioSettingsEditor buildId="b" egress={egress} />
    </DesignSystemV2Provider>,
  );
const held = () => ktWp12Mm9pdySettingsForWrite('b');
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const wait = (ms = 300) => act(() => void vi.advanceTimersByTime(ms));
/** Press a button of the question on screen, once it has faded in, and let it fade out. */
const answer = (name: string) => {
  wait();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
  wait();
};
const RADIO: RadioSettings = {
  values: { ...defaultRadioSettings().values, backlight: 2, scanWait: 33 },
  transmitRanges: [{ lowHz: 145e6, highHz: 145.5e6 }],
  startLines: ['FROM RADIO', ''],
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  clearKtWp12Mm9pdyRadioSettings();
  vi.useRealTimers();
});

const NOT_DONE = { state: 'none', label: 'Not done', text: 'It won’t transmit.' } as const;

describe('KtWp12Mm9pdyRadioSettingsEditor', () => {
  it('starts with none, and gives a full set from the defaults', () => {
    show();
    expect(screen.getByText(/has no settings of its own/)).toBeInTheDocument();
    expect(screen.getByText(/Nobody has tried this on a real radio/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    fireEvent.click(button('Start from the defaults'));
    expect(held()).toEqual(defaultRadioSettings());
    expect(screen.getAllByRole('combobox')).toHaveLength(SETTING_FIELDS.length);
    for (const { label } of SETTING_FIELDS) expect(screen.getByLabelText(label)).toBeVisible();
  });

  it('sets a setting to the value chosen, and that one only', () => {
    replaceSettings('b', defaultRadioSettings());
    show();
    fireEvent.change(screen.getByLabelText('Light time'), { target: { value: '0' } });
    const { values, ...rest } = defaultRadioSettings();
    expect(held()).toEqual({ ...rest, values: { ...values, backlightTime: 0 } });
    expect(screen.getByLabelText('Light time')).toHaveDisplayValue('Always on');
  });

  it('shows a value it doesn’t offer as it is, and keeps it', () => {
    replaceSettings('b', RADIO);
    show();
    expect(screen.getByLabelText('Scan time, in Wait')).toHaveDisplayValue(
      '3.3 s (not one Studio offers)',
    );
    fireEvent.change(screen.getByLabelText('Beeps'), { target: { value: '0' } });
    expect(held()?.values.scanWait).toBe(33);
  });

  it('takes a start-up line after a moment or on blur, and only a good one', () => {
    replaceSettings('b', defaultRadioSettings());
    show();
    const line = screen.getByLabelText('Start-up text, line 1');
    type(line, 'GB3AA');
    expect(held()?.startLines[0]).toBe('');
    wait();
    expect(held()?.startLines).toEqual(['GB3AA', '']);
    type(line, 'Café');
    fireEvent.blur(line);
    expect(held()?.startLines[0]).toBe('GB3AA');
    expect(screen.getByText(/no accents.*Until then the line stays “GB3AA”/)).toBeInTheDocument();
    type(line, 'A'.repeat(17));
    wait();
    expect(held()?.startLines[0]).toBe('GB3AA');
    type(line, 'A'.repeat(16));
    fireEvent.blur(line);
    expect(held()?.startLines[0]).toBe('A'.repeat(16));
    type(screen.getByLabelText('Start-up text, line 2'), 'Two');
    wait();
    expect(held()?.startLines).toEqual(['A'.repeat(16), 'Two']);
  });

  it('takes both start-up lines when they are typed together', () => {
    replaceSettings('b', defaultRadioSettings());
    show();
    type(screen.getByLabelText('Start-up text, line 1'), 'One');
    type(screen.getByLabelText('Start-up text, line 2'), 'Two');
    wait();
    expect(held()?.startLines).toEqual(['One', 'Two']);
  });

  it('takes nothing from a radio by itself, and asks before it replaces the build’s', async () => {
    vi.mocked(readKtWp12Mm9pdySettingsFromRadio).mockResolvedValue({
      readAt: 0,
      settings: RADIO,
      unknown: ['Light level: unknown value 14, which counts as 8'],
      calibration: NOT_DONE,
    });
    const own = { ...defaultRadioSettings(), startLines: ['MINE', ''] as [string, string] };
    replaceSettings('b', own);
    show();
    await act(async () => {
      fireEvent.click(button('Read a radio'));
      await Promise.resolve();
    });
    expect(held()).toEqual(own);
    expect(screen.getByText(/leaves them out.*unknown value 14/)).toBeInTheDocument();
    expect(
      screen.getByText(/^Calibration check: It won’t transmit\. Use Allow transmitting/),
    ).toBeInTheDocument();
    fireEvent.click(button('Use these settings in this build'));
    expect(held()).toEqual(own);
    answer('Cancel');
    expect(held()).toEqual(own);
    fireEvent.click(button('Use these settings in this build'));
    answer('Replace');
    expect(held()).toEqual(RADIO);
    // The fields show the new set too.
    expect(screen.getByLabelText('Start-up text, line 1')).toHaveValue('FROM RADIO');
    expect(screen.getByLabelText('From, MHz')).toHaveValue('145');
  });

  it('doesn’t point to Allow transmitting on production, where it is hidden', () => {
    vi.stubGlobal('__BUILD_ENV__', 'prod');
    setRead('b', { readAt: 0, settings: RADIO, unknown: [], calibration: NOT_DONE });
    show();
    vi.unstubAllGlobals();
    expect(screen.getByText('Calibration check: It won’t transmit.')).toBeInTheDocument();
  });

  it('uses what was read at once in a build that has none', () => {
    setRead('b', { readAt: 0, settings: RADIO, unknown: [], calibration: NOT_DONE });
    show();
    fireEvent.click(button('Use these settings in this build'));
    expect(held()).toEqual(RADIO);
  });

  it('says why a read brought nothing, and leaves the build alone', async () => {
    vi.mocked(readKtWp12Mm9pdySettingsFromRadio).mockRejectedValue(new Error('No good settings.'));
    show();
    await act(async () => {
      fireEvent.click(button('Read a radio'));
      await Promise.resolve();
    });
    expect(screen.getByText('No good settings.')).toBeInTheDocument();
    expect(held()).toBeUndefined();
  });

  it('doesn’t put what was typed into a set that replaced the one it was typed in', () => {
    replaceSettings('b', defaultRadioSettings());
    show();
    type(screen.getByLabelText('Start-up text, line 1'), 'TYPED');
    type(screen.getAllByLabelText('To, MHz')[0]!, '148');
    act(() => replaceSettings('b', RADIO));
    wait();
    expect(held()).toEqual(RADIO);
  });

  it('asks before it removes the settings', () => {
    replaceSettings('b', RADIO);
    show();
    fireEvent.click(button('Remove from this build'));
    expect(held()).toEqual(RADIO);
    answer('Remove');
    expect(held()).toBeUndefined();
  });
});

describe('transmit ranges', () => {
  const row = (n: number) => within(screen.getByRole('group', { name: `Range ${n}` }));
  const from = (n: number) => row(n).getByLabelText('From, MHz');
  const to = (n: number) => row(n).getByLabelText('To, MHz');
  const start = (transmitRanges = defaultRadioSettings().transmitRanges) => {
    replaceSettings('b', { ...defaultRadioSettings(), transmitRanges });
    show();
  };

  it('take a good range after a moment and name one wider than the defaults', () => {
    start();
    expect(screen.queryByText(/Wider than/)).toBeNull();
    type(to(1), '148');
    expect(held()?.transmitRanges[0]?.highHz).toBe(146e6);
    wait();
    expect(held()?.transmitRanges[0]).toEqual({ lowHz: 144e6, highHz: 148e6 });
    expect(screen.getByText(/Wider than Studio’s default ranges: 144 to 148 MHz/)).toBeVisible();
  });

  it.each([
    ['147', /start has to be below the end/],
    ['133', /The radio works on/],
    ['144.00001', /62\.5 Hz step/],
    ['fast', /as a number of MHz/],
    ['', /Fill in both/],
  ])('keep the last good one while the start is “%s”', (text, says) => {
    start();
    type(from(1), text);
    fireEvent.blur(from(1));
    expect(held()?.transmitRanges[0]).toEqual({ lowHz: 144e6, highHz: 146e6 });
    expect(screen.getByRole('alert')).toHaveTextContent(says);
    expect(screen.getByRole('alert')).toHaveTextContent('stays 144 to 146 MHz');
  });

  it('don’t use a new one until it is good, and allow four', () => {
    start();
    fireEvent.click(button('Add a range'));
    fireEvent.blur(from(3));
    expect(screen.queryByRole('alert')).toBeNull();
    type(from(3), '145');
    fireEvent.blur(from(3));
    expect(held()?.transmitRanges).toHaveLength(2);
    type(to(3), '145,5');
    fireEvent.blur(to(3));
    expect(held()?.transmitRanges[2]).toEqual({ lowHz: 145e6, highHz: 145.5e6 });
    fireEvent.click(button('Add a range'));
    expect(screen.queryByRole('button', { name: 'Add a range' })).toBeNull();
    expect(screen.getByText('The radio holds 4 ranges.')).toBeInTheDocument();
  });

  it('can all go, and then the page says the radio never transmits', () => {
    start();
    fireEvent.click(button('Remove range 1'));
    expect(held()?.transmitRanges).toEqual([{ lowHz: 430e6, highHz: 440e6 }]);
    expect(screen.queryByText(/never transmits/)).toBeNull();
    fireEvent.click(button('Remove range 1'));
    expect(held()?.transmitRanges).toEqual([]);
    expect(screen.getByText(/the radio never transmits/)).toBeInTheDocument();
  });

  it('takes what was typed in another row before one is removed', () => {
    start();
    type(to(2), '435');
    fireEvent.click(button('Remove range 1'));
    expect(held()?.transmitRanges).toEqual([{ lowHz: 430e6, highHz: 435e6 }]);
  });

  it('keep an odd one from a radio until it is changed', () => {
    const odd = { lowHz: 100e6, highHz: 600e6 };
    start([odd, { lowHz: 144e6, highHz: 146e6 }]);
    expect(screen.getByText(/came from a radio, and stays as it is/)).toBeInTheDocument();
    fireEvent.blur(from(1));
    type(to(2), '145');
    wait();
    expect(held()?.transmitRanges).toEqual([odd, { lowHz: 144e6, highHz: 145e6 }]);
  });
});
