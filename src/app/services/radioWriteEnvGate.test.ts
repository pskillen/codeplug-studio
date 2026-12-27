import { UV5R_MINI_FFE0_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEVELOPER_MODE_KEY, setDeveloperMode } from '@integrations/preferences/developerMode.ts';
import { OPENGD77_MD9600_DESCRIPTOR } from '@integrations/radio-io/radios/opengd77/md9600/descriptor.ts';
import { AT_D890UV_DESCRIPTOR } from '@integrations/radio-io/radios/at-d890uv/descriptor.ts';
import { RT95_DESCRIPTOR } from '@integrations/radio-io/radios/rt95/descriptor.ts';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/radios/uv5r-mini/descriptor.ts';
import { KT_WP12_MM9PDY_DESCRIPTOR } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/descriptor.ts';
import { listRadioDescriptors } from '@integrations/radio-io/registry.ts';
import * as featureDetect from '@integrations/radio-io/transport/featureDetect.ts';
import {
  isProdBuildEnv,
  resolveRadioWriteGate,
  resolveRadioWriteProdDisabledMessage,
  RADIO_WRITE_NOT_BUILT_MESSAGE,
  RADIO_WRITE_PROD_DISABLED_MESSAGE_WRITE_ONLY,
  RADIO_WRITE_PROD_DISABLED_MESSAGE,
} from './radioWriteEnvGate.ts';

vi.mock('@integrations/radio-io/transport/featureDetect.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof featureDetect>();
  return {
    ...actual,
    isCapacitorSerialSupported: vi.fn(() => false),
  };
});

describe('radioWriteEnvGate', () => {
  it('detects prod build env', () => {
    expect(isProdBuildEnv('prod')).toBe(true);
    expect(isProdBuildEnv('staging')).toBe(false);
    expect(isProdBuildEnv('main')).toBe(false);
    expect(isProdBuildEnv('dev')).toBe(false);
    expect(isProdBuildEnv('local')).toBe(false);
  });

  it('allows write for radios without prodWriteDisabled', () => {
    expect(resolveRadioWriteGate(UV5R_MINI_DESCRIPTOR, 'prod')).toBe('allowed');
    expect(resolveRadioWriteGate(UV5R_MINI_DESCRIPTOR, 'local')).toBe('allowed');
    expect(resolveRadioWriteGate(RT95_DESCRIPTOR, 'prod')).toBe('allowed');
    expect(resolveRadioWriteGate(RT95_DESCRIPTOR, 'staging')).toBe('allowed');
    expect(resolveRadioWriteGate(OPENGD77_MD9600_DESCRIPTOR, 'prod')).toBe('allowed');
    expect(resolveRadioWriteGate(OPENGD77_MD9600_DESCRIPTOR, 'staging')).toBe('allowed');
    expect(resolveRadioWriteGate(AT_D890UV_DESCRIPTOR, 'prod')).toBe('allowed');
    expect(resolveRadioWriteGate(AT_D890UV_DESCRIPTOR, 'staging')).toBe('allowed');
    expect(resolveRadioWriteGate(undefined, 'prod')).toBe('allowed');
  });

  it('hides write on prod only when prodWriteDisabled is set', () => {
    const gated = { prodWriteDisabled: true as const };
    expect(resolveRadioWriteGate(gated, 'prod')).toBe('hidden');
    expect(resolveRadioWriteGate(gated, 'staging')).toBe('allowed');
    expect(resolveRadioWriteGate(gated, 'local')).toBe('allowed');
  });

  const profileGated = {
    compatibleProfiles: [
      { formatId: 'radio-io', profileId: 'p-stock' },
      { formatId: 'radio-io', profileId: 'p-mod', prodWriteDisabled: true },
    ],
  } as const;

  it('hides a prod-disabled profile on prod only; the other profiles stay allowed', () => {
    expect(resolveRadioWriteGate(profileGated, 'prod', 'p-mod')).toBe('hidden');
    for (const env of ['next', 'main', 'dev', 'staging', 'local']) {
      expect(resolveRadioWriteGate(profileGated, env, 'p-mod')).toBe('allowed');
    }
    for (const env of ['prod', 'staging', 'local']) {
      expect(resolveRadioWriteGate(profileGated, env, 'p-stock')).toBe('allowed');
      expect(resolveRadioWriteGate(profileGated, env)).toBe('allowed');
    }
  });

  it('gives a prod-disabled profile no native-platform exemption', () => {
    vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(true);
    expect(resolveRadioWriteGate(profileGated, 'prod', 'p-mod')).toBe('hidden');
    vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(false);
  });

  it('allows RT95 Write on prod for both profiles, MM9PDY included', () => {
    for (const p of ['radio-io-rt95', 'radio-io-rt95-mm9pdy']) {
      expect(resolveRadioWriteGate(RT95_DESCRIPTOR, 'prod', p)).toBe('allowed');
    }
  });

  it('allows UV-5R Mini Write on prod for both profiles, MM9PDY included', () => {
    for (const p of ['radio-io-uv5r-mini', 'radio-io-uv5r-mini-mm9pdy']) {
      for (const env of ['prod', 'next', 'dev', 'staging', 'local']) {
        expect(resolveRadioWriteGate(UV5R_MINI_DESCRIPTOR, env, p)).toBe('allowed');
      }
    }
  });

  it('allows write on native platforms even in prod', () => {
    vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(true);
    const gated = { prodWriteDisabled: true as const };
    expect(resolveRadioWriteGate(gated, 'prod')).toBe('allowed');
    vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(false);
  });

  describe('developer mode (#1650)', () => {
    afterEach(() => localStorage.removeItem(DEVELOPER_MODE_KEY));

    it('shows a prod-disabled descriptor and profile on prod with developer mode on', () => {
      const gated = { prodWriteDisabled: true as const };
      expect(resolveRadioWriteGate(gated, 'prod', undefined, false)).toBe('hidden');
      expect(resolveRadioWriteGate(gated, 'prod', undefined, true)).toBe('allowed');
      expect(resolveRadioWriteGate(profileGated, 'prod', 'p-mod', false)).toBe('hidden');
      expect(resolveRadioWriteGate(profileGated, 'prod', 'p-mod', true)).toBe('allowed');
    });

    it('stays allowed on pre-prod with developer mode off', () => {
      for (const env of ['main', 'dev', 'staging', 'local']) {
        expect(resolveRadioWriteGate(profileGated, env, 'p-mod', false)).toBe('allowed');
      }
    });

    it('reads developer mode from this device when the caller does not pass it', () => {
      expect(resolveRadioWriteGate(profileGated, 'prod', 'p-mod')).toBe('hidden');
      setDeveloperMode(true);
      expect(resolveRadioWriteGate(profileGated, 'prod', 'p-mod')).toBe('allowed');
    });
  });

  it('resolves profile-specific prod-disabled messages', () => {
    expect(resolveRadioWriteProdDisabledMessage('radio-io-at-d890uv')).toBe(
      RADIO_WRITE_PROD_DISABLED_MESSAGE,
    );
    expect(resolveRadioWriteProdDisabledMessage('radio-io-opengd77-md9600')).toBe(
      RADIO_WRITE_PROD_DISABLED_MESSAGE,
    );
    expect(resolveRadioWriteProdDisabledMessage('radio-io-rt95')).toBe(
      RADIO_WRITE_PROD_DISABLED_MESSAGE,
    );
  });

  it('omits the file export advice for the write-only D890 RadioFoundry profile', () => {
    const msg = resolveRadioWriteProdDisabledMessage('radio-io-at-d890uv-radiofoundry');
    expect(msg).toBe('Direct serial Write to this radio is disabled on the production site.');
    expect(msg).not.toContain('file export');
  });

  it('exports a prod-disabled operator message', () => {
    expect(RADIO_WRITE_PROD_DISABLED_MESSAGE).toMatch(/production/i);
    expect(RADIO_WRITE_PROD_DISABLED_MESSAGE).toMatch(/file export/i);
  });
});

describe('Bluetooth Write gate', () => {
  const spec = { prodWriteDisabled: true as const };

  it('hides Bluetooth Write on prod, allows it with developer mode and on other builds', () => {
    expect(resolveRadioWriteGate(UV5R_MINI_DESCRIPTOR, 'prod', undefined, false, spec)).toBe(
      'hidden',
    );
    expect(resolveRadioWriteGate(UV5R_MINI_DESCRIPTOR, 'prod', undefined, true, spec)).toBe(
      'allowed',
    );
    for (const env of ['next', 'dev', 'staging', 'local']) {
      expect(resolveRadioWriteGate(UV5R_MINI_DESCRIPTOR, env, undefined, false, spec)).toBe(
        'allowed',
      );
    }
  });

  it('is unchanged with no spec and has no native-app exemption', () => {
    expect(resolveRadioWriteGate(UV5R_MINI_DESCRIPTOR, 'prod', undefined, false)).toBe('allowed');
    vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(true);
    expect(resolveRadioWriteGate(UV5R_MINI_DESCRIPTOR, 'prod', undefined, false, spec)).toBe(
      'hidden',
    );
    vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(false);
  });

  it('the prod message does not say serial', () => {
    expect(RADIO_WRITE_PROD_DISABLED_MESSAGE).toBe(
      'Direct Write to this radio is disabled on the production site. Use the radio target file export route instead.',
    );
  });
});

describe('UV-5R Mini MM9PDY over Bluetooth has its own prod gate', () => {
  const MM9PDY = 'radio-io-uv5r-mini-mm9pdy';
  /** The link once stock is opened on prod: both of its own flags cleared. */
  const open = { ...UV5R_MINI_FFE0_LINK, prodDisabled: false, prodWriteDisabled: false };
  const gate = (env: string, profileId: string, developerMode = false) =>
    resolveRadioWriteGate(UV5R_MINI_DESCRIPTOR, env, profileId, developerMode, open);

  it('stays hidden on prod when the link is opened for stock', () => {
    expect(gate('prod', 'radio-io-uv5r-mini')).toBe('allowed');
    expect(gate('prod', MM9PDY)).toBe('hidden');
  });

  it('is shown on prod in developer mode, and on staging, next and dev', () => {
    expect(gate('prod', MM9PDY, true)).toBe('allowed');
    for (const env of ['staging', 'next', 'dev']) expect(gate(env, MM9PDY)).toBe('allowed');
  });
});

describe('radios Studio can’t write yet', () => {
  const none = { ...UV5R_MINI_DESCRIPTOR, writeUnavailable: true as const };

  it('hides Write on every site, developer mode and the native app included', () => {
    vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(true);
    for (const env of ['prod', 'next', 'dev', 'staging', 'local'])
      for (const developerMode of [false, true])
        expect(resolveRadioWriteGate(none, env, 'radio-io-uv5r-mini', developerMode)).toBe(
          'hidden',
        );
    vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(false);
  });

  it('takes that from the descriptor, whatever the profile', () => {
    expect(resolveRadioWriteProdDisabledMessage('radio-io-uv5r-mini', none)).toBe(
      RADIO_WRITE_NOT_BUILT_MESSAGE,
    );
  });

  it('says so for exactly the profiles whose adapter has no Write', () => {
    for (const descriptor of listRadioDescriptors())
      for (const { profileId } of descriptor.compatibleProfiles)
        expect(
          resolveRadioWriteProdDisabledMessage(profileId, descriptor) ===
            RADIO_WRITE_NOT_BUILT_MESSAGE,
          profileId,
        ).toBe(descriptor.writeUnavailable === true);
  });
});

describe('KT-WP12 MM9PDY', () => {
  const gate = (env: string, developerMode = false) =>
    resolveRadioWriteGate(KT_WP12_MM9PDY_DESCRIPTOR, env, 'radio-io-kt-wp12-mm9pdy', developerMode);

  it('writes everywhere but on production, where only developer mode shows it', () => {
    expect(gate('prod')).toBe('hidden');
    expect(gate('prod', true)).toBe('allowed');
    for (const env of ['staging', 'next', 'dev']) expect(gate(env)).toBe('allowed');
    vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(true);
    expect(gate('prod')).toBe('hidden');
    vi.mocked(featureDetect.isCapacitorSerialSupported).mockReturnValue(false);
  });

  it('has no export route to point at', () => {
    expect(
      resolveRadioWriteProdDisabledMessage('radio-io-kt-wp12-mm9pdy', KT_WP12_MM9PDY_DESCRIPTOR),
    ).toBe(RADIO_WRITE_PROD_DISABLED_MESSAGE_WRITE_ONLY);
  });
});
