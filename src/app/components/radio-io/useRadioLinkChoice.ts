import { useCallback, useMemo, useState } from 'react';
import {
  bleLinksForProfile,
  type BleLinkSpec,
  type RadioDescriptor,
} from '@integrations/radio-io/index.ts';
import {
  loadRadioLinkPreference,
  saveRadioLinkPreference,
} from '@integrations/preferences/index.ts';
import { visibleBleLinks } from '../../services/radioLinkGate.ts';
import { resolveRadioWriteGate } from '../../services/radioWriteEnvGate.ts';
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
  /**
   * The Bluetooth links in play: the visible ones, narrowed to the build's profile when `profileId` is given. Empty
   * unless `visible`.
   */
  specs: readonly BleLinkSpec[];
  /** Each of `specs`' `connectHint`, in order. */
  hints: readonly string[];
  /**
   * The first of `specs`, for the notes that follow the build's target (read note, Done note, estimate); set only
   * while `link` is `ble`. Once a session is open its `pipe.link.spec` is the truth.
   */
  spec?: BleLinkSpec;
  /** True when the chosen link can be used on this device. */
  linkSupported: boolean;
}

/**
 * Cable / Bluetooth choice for one radio. Availability comes from feature detection, never the user agent.
 * Default: the saved choice if it works here, else Cable if it works, else Bluetooth.
 */
export function useRadioLinkChoice(
  descriptor: Pick<RadioDescriptor, 'bleLinks' | 'bleLinksForProfile'> | undefined,
  opts?: {
    /**
     * `write` also needs the Bluetooth link's Write gate to allow it (`prodWriteDisabled` hides the choice on prod
     * without developer mode, so the Write dialog is cable-only there). Default `read`.
     */
    purpose?: 'read' | 'write';
    /** The build's write profile: narrows the hints and notes to its links. Read callers pass none (every link). */
    profileId?: string;
  },
): RadioLinkChoiceState {
  const [developerMode] = useDeveloperMode();
  const [picked, setPicked] = useState<RadioLinkKind | null>(null);
  const visibleSpecs = useMemo(
    () => visibleBleLinks(descriptor, { developerMode }),
    [descriptor, developerMode],
  );
  const profileId = opts?.profileId;
  const profileSpecs = useMemo(() => {
    if (profileId === undefined) return visibleSpecs;
    const mine = new Set(bleLinksForProfile(descriptor, profileId).map((s) => s.id));
    return visibleSpecs.filter((s) => mine.has(s.id));
  }, [descriptor, profileId, visibleSpecs]);
  const writeAllowed =
    opts?.purpose !== 'write' ||
    profileSpecs.some(
      (spec) =>
        resolveRadioWriteGate(
          descriptor as Pick<RadioDescriptor, 'prodWriteDisabled'>,
          undefined,
          profileId,
          developerMode,
          spec,
        ) === 'allowed',
    );
  const visible = visibleSpecs.length > 0 && writeAllowed;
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
    specs: visible ? profileSpecs : [],
    hints: visible
      ? profileSpecs.map((s) => s.connectHint).filter((h): h is string => Boolean(h))
      : [],
    spec: visible && link === 'ble' ? profileSpecs[0] : undefined,
    linkSupported: link === 'ble' ? bluetooth.enabled : cable.enabled,
  };
}
