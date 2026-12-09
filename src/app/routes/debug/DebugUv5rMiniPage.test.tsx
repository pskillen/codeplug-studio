import { decodeUv5rMiniFullRead } from '@integrations/radio-io/radios/uv5r-mini/debugRead/index.ts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DesignSystemV2Provider } from '@app/components/v2/index.ts';
import { setDeveloperMode } from '@integrations/preferences/developerMode.ts';
import { hashUv5rMiniDebugSpans } from '@integrations/radio-io/radios/uv5r-mini/debugRead/index.ts';

import DebugUv5rMiniPage from './DebugUv5rMiniPage.tsx';
import { uv5rMiniDebugReadStore } from './uv5rMiniDebugReads.ts';

vi.mock('@integrations/platform/isNativeApp.ts', () => ({ isNativeApp: vi.fn(() => false) }));

const { bleSupported, grantLink, probeWrite } = vi.hoisted(() => ({
  bleSupported: vi.fn(() => false),
  grantLink: vi.fn(),
  probeWrite: vi.fn(),
}));

vi.mock('@app/services/radioIoSession.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/radioIoSession.ts')>()),
  isRadioSerialSupported: () => true,
  isRadioBleSupported: bleSupported,
}));

vi.mock('@app/services/uv5rMiniDebugRead.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/uv5rMiniDebugRead.ts')>()),
  grantUv5rMiniDebugLink: grantLink,
  probeUv5rMiniBluetoothWrite: probeWrite,
}));

vi.mock('@integrations/download/browserDownload.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@integrations/download/browserDownload.ts')>()),
  downloadZip: vi.fn().mockResolvedValue({ status: 'saved' }),
}));

function addRead(decoded: Uint8Array, store = uv5rMiniDebugReadStore) {
  store.add({
    ident: { f: new Uint8Array(16), m: new Uint8Array(15) },
    raw: decodeUv5rMiniFullRead(decoded),
    decoded,
    spans: hashUv5rMiniDebugSpans(decoded),
  });
}

describe('DebugUv5rMiniPage', () => {
  it('lists the reads, offers the zip with its calibration note, and compares the two newest', () => {
    const a = new Uint8Array(0x10000);
    const b = a.slice();
    b[0x0100] = 0x01; // compared span
    b[0x8800] = 0x01; // log sector: skipped
    addRead(a);
    addRead(b);
    render(
      <MemoryRouter>
        <DesignSystemV2Provider>
          <DebugUv5rMiniPage />
        </DesignSystemV2Provider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Download all (2)' })).toBeTruthy();
    expect(screen.getByText('2 reads not downloaded')).toBeTruthy();
    expect(screen.getByText(/including the radio.s calibration/)).toBeTruthy();
    expect(screen.getByText('The reads differ outside the skipped windows')).toBeTruthy();
    expect(screen.getByText('0x0100')).toBeTruthy();
    expect(screen.queryByText('0x8800')).toBeNull();
    // The channel view under the compare: 0x0100 is slot 9's first RX frequency byte.
    expect(screen.getByTestId('uv5r-mini-channel-diff')).toBeTruthy();
    expect(
      screen.getByText(
        'Slot 9: RX frequency changed; unmodelled bytes and bits of +0x0C..+0x13 unchanged',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('Slot 248 (0x1EE0–0x1EFF, channel data kept apart): identical'),
    ).toBeTruthy();
    // No write or restore control anywhere on the page.
    expect(screen.queryByRole('button', { name: /write|restore/i })).toBeNull();
    // The calibration viewer is on the page and adds no download, export or copy: the zip stays the only one.
    expect(screen.getByTestId('uv5r-mini-calibration')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /download|export|save|copy/i })).toHaveLength(1);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(document.querySelector('[download]')).toBeNull();
  });
});

describe('DebugUv5rMiniPage in the Android app (#1680)', () => {
  afterEach(async () => {
    const { isNativeApp } = await import('@integrations/platform/isNativeApp.ts');
    vi.mocked(isNativeApp).mockReturnValue(false);
  });

  it('offers the read, the compare, the calibration view and Download all, with no write', async () => {
    const { isNativeApp } = await import('@integrations/platform/isNativeApp.ts');
    vi.mocked(isNativeApp).mockReturnValue(true);
    const a = new Uint8Array(0x10000);
    const b = a.slice();
    b[0x0100] = 0x01;
    addRead(a);
    addRead(b);
    render(
      <MemoryRouter>
        <DesignSystemV2Provider>
          <DebugUv5rMiniPage />
        </DesignSystemV2Provider>
      </MemoryRouter>,
    );
    expect(screen.queryByText('Not available in the Android app')).toBeNull();
    expect(screen.getByRole('button', { name: 'Full read' })).toBeTruthy();
    expect(screen.getByText(/one attached cable that matches the Mini/)).toBeTruthy();
    expect(screen.queryByText(/Saving the reads isn.t available/)).toBeNull();
    expect(screen.getByText(/saved to Documents\/Codeplug Studio on the phone/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /write|restore/i })).toBeNull();
    expect(screen.getByText('The reads differ outside the skipped windows')).toBeTruthy();
    expect(screen.getByTestId('uv5r-mini-calibration')).toBeTruthy();
    // Download all goes through the same download helper as in a browser, which saves on the device in the app.
    const { downloadZip } = await import('@integrations/download/browserDownload.ts');
    vi.mocked(downloadZip).mockClear();
    fireEvent.click(screen.getByRole('button', { name: /^Download all/ }));
    expect(vi.mocked(downloadZip)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(downloadZip).mock.calls[0][1]).toMatch(/^uv5r-mini-reads-.+\.zip$/);
    await waitFor(() => expect(screen.getByText('All downloaded')).toBeTruthy());
    vi.mocked(downloadZip).mockClear();
  });
});

describe('DebugUv5rMiniPage leave warning', () => {
  // The store lives as long as the module, so each case loads a fresh page and store.
  beforeEach(() => {
    vi.resetModules();
  });

  async function renderFresh() {
    const page = await import('./DebugUv5rMiniPage.tsx');
    const reads = await import('./uv5rMiniDebugReads.ts');
    const { DesignSystemV2Provider: Provider } = await import('@app/components/v2/index.ts');
    const Page = page.default;
    render(
      <MemoryRouter>
        <Provider>
          <Page />
        </Provider>
      </MemoryRouter>,
    );
    return reads.uv5rMiniDebugReadStore;
  }

  function leaveIsBlocked(): boolean {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it('does not warn with no reads', async () => {
    await renderFresh();
    expect(leaveIsBlocked()).toBe(false);
  });

  it('warns while reads are not downloaded, and stops after Download all', async () => {
    const store = await renderFresh();
    const { act } = await import('@testing-library/react');
    act(() => addRead(new Uint8Array(0x10000), store));
    expect(leaveIsBlocked()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Download all (1)' }));
    const { downloadZip } = await import('@integrations/download/browserDownload.ts');
    expect(downloadZip).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(leaveIsBlocked()).toBe(false));
  });

  it.each([
    { status: 'failed', fileName: 'reads.zip', message: 'write failed' },
    { status: 'failed', fileName: 'reads.zip', phase: 'share', message: 'sharing was cancelled' },
  ])('keeps the warning and retry button after a failed save', async (result) => {
    const store = await renderFresh();
    const { act } = await import('@testing-library/react');
    const { downloadZip } = await import('@integrations/download/browserDownload.ts');
    vi.mocked(downloadZip).mockResolvedValueOnce(result as Awaited<ReturnType<typeof downloadZip>>);
    act(() => addRead(new Uint8Array(0x10000), store));
    fireEvent.click(screen.getByRole('button', { name: 'Download all (1)' }));
    await waitFor(() => expect(downloadZip).toHaveBeenCalled());
    expect(screen.getByText('1 read not downloaded')).toBeTruthy();
    expect(leaveIsBlocked()).toBe(true);
    expect(screen.getByRole('button', { name: 'Download all (1)' })).toBeTruthy();
  });
});

describe('DebugUv5rMiniPage Bluetooth write probe', () => {
  beforeEach(() => {
    localStorage.clear();
    bleSupported.mockReturnValue(true);
    grantLink.mockReset();
    probeWrite.mockReset();
  });
  afterEach(() => {
    setDeveloperMode(false);
    bleSupported.mockReturnValue(false);
    localStorage.clear();
  });

  function renderPage() {
    render(
      <MemoryRouter>
        <DesignSystemV2Provider>
          <DebugUv5rMiniPage />
        </DesignSystemV2Provider>
      </MemoryRouter>,
    );
  }

  it('offers Bluetooth beside Read, but no probe or gap field outside developer mode', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Bluetooth' }));
    expect(screen.getByTestId('radio-link-choice')).toBeTruthy();
    expect(screen.queryByTestId('uv5r-mini-ble-probe')).toBeNull();
    expect(screen.queryByLabelText('Gap between chunks (ms)')).toBeNull();
    expect(screen.queryByRole('button', { name: /write|restore/i })).toBeNull();
  });

  it('shows no probe in developer mode over the cable', () => {
    setDeveloperMode(true);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Cable' }));
    expect(screen.queryByTestId('uv5r-mini-ble-probe')).toBeNull();
    expect(screen.queryByLabelText('Gap between chunks (ms)')).toBeNull();
  });

  it('in developer mode with Bluetooth: gap field, probe disabled until the backup box is ticked, then runs', async () => {
    setDeveloperMode(true);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Bluetooth' }));
    const gap = screen.getByLabelText('Gap between chunks (ms)') as HTMLInputElement;
    // Empty: the granted link's own gap applies; the placeholder shows the first link's.
    expect(gap.value).toBe('');
    expect(gap.placeholder).toBe('30');
    const button = screen.getByRole('button', { name: 'Probe Bluetooth write' });
    expect(button).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByLabelText('I have a cable backup of this radio'));
    expect(button).toHaveProperty('disabled', false);

    const grant = {
      transport: 'ble',
      device: { backend: 'capacitor-ble', deviceId: 'x' },
      specs: [],
    };
    grantLink.mockResolvedValue(grant);
    const before = new Uint8Array(128).fill(0x11);
    const after = before.slice();
    after[3] = 0x12;
    probeWrite.mockResolvedValue({ ackMs: 42, before, after, equal: false });
    fireEvent.click(button);
    await screen.findByTestId('uv5r-mini-ble-probe-result');
    expect(grantLink).toHaveBeenCalledWith('ble');
    expect(probeWrite).toHaveBeenCalledWith(grant, { interChunkDelayMs: undefined });
    expect(screen.getByText('42 ms')).toBeTruthy();
    expect(screen.getByText('no')).toBeTruthy();
    expect(screen.getByText('Before')).toBeTruthy();
    expect(screen.getByText('After')).toBeTruthy();
  });
});
