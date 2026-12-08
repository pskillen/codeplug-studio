import { useCallback, useMemo, useState } from 'react';
import {
  getRadioBleUnsupportedMessage,
  getRadioSerialUnsupportedMessage,
  isRadioBleSupported,
  isRadioSerialSupported,
  type BleLinkSpec,
  type RadioDescriptor,
} from '@integrations/radio-io/index.ts';
import {
  loadRadioLinkPreference,
  saveRadioLinkPreference,
} from '@integrations/preferences/index.ts';
import { resolveRadioBleChoiceGate } from '../../services/radioLinkGate.ts';
import type { RadioLinkKind } from '../../services/radioIoSession.ts';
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
): RadioLinkChoiceState {
  const [developerMode] = useDeveloperMode();
  const [picked, setPicked] = useState<RadioLinkKind | null>(null);
  const visible = resolveRadioBleChoiceGate(descriptor, { developerMode }) === 'allowed';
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
  const bluetooth = useMemo<RadioLinkOption>(
    () => (bleOk ? { enabled: true } : { enabled: false, reason: getRadioBleUnsupportedMessage() }),
    [bleOk],
  );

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
