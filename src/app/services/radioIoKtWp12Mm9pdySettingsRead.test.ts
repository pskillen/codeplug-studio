import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EgressPath } from '@core/models/egressPath.ts';
import { createRadioSession } from '@integrations/radio-io/kit/session.ts';
import {
  FakeMm9pdyRadio,
  settle,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/fakeMm9pdyRadio.ts';
import {
  FIXTURE_SETTINGS,
  buildBlankImage,
  buildForeignImage,
  buildMm9pdyImage,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/__fixtures__/syntheticImage.ts';
import { KT_WP12_MM9PDY_DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/descriptor.ts';
import { ADDRESS } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/layout.ts';
import { KtWp12Mm9pdyProtocol } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import { readKtWp12Mm9pdySettingsFromRadio } from './radioIoKtWp12Mm9pdySettingsRead.ts';
import { closeRadioSession, openRadioSessionForEgress } from './radioIoSession.ts';

vi.mock('./radioIoSession.ts', async (original) => ({
  ...(await original<object>()),
  grantRadioSerialPortForEgress: vi.fn(async () => ({ transport: 'web', port: {} })),
  openRadioSessionForEgress: vi.fn(),
  closeRadioSession: vi.fn(),
}));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function read(image: Uint8Array) {
  const pipe = new FakeMm9pdyRadio(image);
  const radio = new KtWp12Mm9pdyProtocol();
  await settle(radio.connect(pipe));
  const descriptor = KT_WP12_MM9PDY_DESCRIPTOR;
  const session = createRadioSession({ descriptor, pipe, radio });
  vi.mocked(openRadioSessionForEgress).mockResolvedValue({ session, descriptor } as never);
  const result = await settle(
    readKtWp12Mm9pdySettingsFromRadio({ id: 'e1' } as EgressPath).then(
      (value) => ({ value, error: null }),
      (error: Error) => ({ value: null, error: error.message }),
    ),
  );
  expect(closeRadioSession).toHaveBeenLastCalledWith(session);
  // HELLO and READ only: nothing that changes the radio.
  expect(new Set(pipe.frames.map((f) => f.type))).toEqual(new Set([0x01, 0x10]));
  return result;
}

describe('readKtWp12Mm9pdySettingsFromRadio', () => {
  it('gives the settings, and nothing else that is in the radio', async () => {
    const { value } = await read(buildMm9pdyImage());
    expect(value).toEqual({
      readAt: expect.any(Number) as number,
      firmware: 'MM9PDY 0.1.0',
      settings: FIXTURE_SETTINGS,
      unknown: [],
      calibration: expect.objectContaining({ state: 'good' }) as object,
    });
  });

  it.each([
    ['blank', buildBlankImage, /no MM9PDY codeplug/],
    ['stock', buildForeignImage, /no MM9PDY codeplug/],
    [
      'half loaded',
      () => buildMm9pdyImage({ header: { complete: false } }),
      /stopped before it was finished/,
    ],
    [
      'without good settings',
      () => {
        const image = buildMm9pdyImage();
        for (const at of ADDRESS.SETTINGS_COPIES) image[at + 8]! ^= 0x55;
        return image;
      },
      /no good settings of its own/,
    ],
  ])('brings nothing in from a radio that is %s', async (_, make, says) => {
    const { value, error } = await read(make());
    expect(value).toBeNull();
    expect(error).toMatch(says);
  });
});
