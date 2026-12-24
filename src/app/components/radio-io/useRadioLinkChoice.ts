import { useCallback, useMemo, useState } from 'react';
import type { BleLinkSpec, RadioDescriptor } from '@integrations/radio-io/index.ts';
import {
  loadRadioLinkPreference,
  saveRadioLinkPreference,
} from '@integrations/preferences/index.ts';
import { resolveRadioBleChoiceGate } from '../../services/radioLinkGate.ts';
import { resolveBleWriteRefusal, resolveRadioWriteGate } from '../../services/radioWriteEnvGate.ts';
import {
  getRadioBleUnsupportedMessage,
  getRadioSerialUnsupportedMessage,
  isRadioBleSupported,
  isRadioSerialSupported,
  type RadioLinkKind,
} from '../../services/radioIoSession.ts';
import { useDeveloperMode } from '../../hooks/useDeveloperMode.ts';

export interface RadioLinkOption {
  enabled: boolean;
  /** Why it is off, when it is. */
  reason?: string;
}

export interface RadioLinkChoiceState {
  /** The Cable / Bluetooth choice is shown (the radio has Bluetooth links and the prod gate allows them). */
  visible: boolean;
  /** The link to use. `serial` whenever the choice is not visible. */
  link: RadioLinkKind;
  setLink: (kind: RadioLinkKind) => void;
  cable: RadioLinkOption;
  bluetooth: RadioLinkOption;
  /** The Bluetooth link spec in play, for its hint and read note; set only while `link` is `ble`. */
  spec?: BleLinkSpec;
  /** True when the chosen link can be used on this device. */
  linkSupported: boolean;
}

/**
 * Cable / Bluetooth choice for one radio. Availability comes from feature detection, never the user agent.
 * Default: the saved choice if it works here, else Cable if it works, else Bluetooth.
 */
export function useRadioLinkChoice(
  descriptor: Pick<RadioDescriptor, 'bleLinks'> | undefined,
  opts?: {
    /**
     * `write` also needs the Bluetooth link's Write gate to allow it (`prodWriteDisabled` hides the choice on prod
     * without developer mode, so the Write dialog is cable-only there). Default `read`.
     */
    purpose?: 'read' | 'write';
    /** With `write`: the radio target, so a link that never writes it is offered as off, with the reason. */
    profileId?: string;
  },
): RadioLinkChoiceState {
  const [developerMode] = useDeveloperMode();
  const [picked, setPicked] = useState<RadioLinkKind | null>(null);
  const writeAllowed =
    opts?.purpose !== 'write' ||
    (descriptor?.bleLinks ?? []).some(
      (spec) =>
        resolveRadioWriteGate(
          descriptor as Pick<RadioDescriptor, 'prodWriteDisabled'>,
          undefined,
          undefined,
          developerMode,
          spec,
        ) === 'allowed',
    );
  const visible =
    resolveRadioBleChoiceGate(descriptor, { developerMode }) === 'allowed' && writeAllowed;
  const serialOk = isRadioSerialSupported();
  const bleOk = isRadioBleSupported();

  const cable = useMemo<RadioLinkOption>(
    () =>
      serialOk
        ? { enabled: true }
        : {
            enabled: false,
            reason: bleOk
              ? 'Cable needs a computer, or the Android app'
              : getRadioSerialUnsupportedMessage(),
          },
    [serialOk, bleOk],
  );
  const refused =
    opts?.purpose === 'write'
      ? resolveBleWriteRefusal(descriptor?.bleLinks?.[0], opts.profileId)
      : undefined;
  const bluetooth = useMemo<RadioLinkOption>(() => {
    if (refused !== undefined) return { enabled: false, reason: refused };
    return bleOk ? { enabled: true } : { enabled: false, reason: getRadioBleUnsupportedMessage() };
  }, [bleOk, refused]);

  const setLink = useCallback((kind: RadioLinkKind) => {
    setPicked(kind);
    saveRadioLinkPreference(kind);
  }, []);

  let link: RadioLinkKind = 'serial';
  if (visible) {
    const enabled = (k: RadioLinkKind) => (k === 'serial' ? cable.enabled : bluetooth.enabled);
    const saved = loadRadioLinkPreference();
    if (picked && enabled(picked)) link = picked;
    else if (saved && enabled(saved)) link = saved;
    else if (cable.enabled) link = 'serial';
    else if (bluetooth.enabled) link = 'ble';
  }

  return {
    visible,
    link,
    setLink,
    cable,
    bluetooth,
    spec: visible && link === 'ble' ? descriptor?.bleLinks?.[0] : undefined,
    linkSupported: link === 'ble' ? bluetooth.enabled : cable.enabled,
  };
}
