import { NumberInput, Select, TextInput } from '@mantine/core';
import { useState } from 'react';
import {
  DPMR_ADDRESSING_OPTIONS,
  DPMR_FIELD_HINTS as hints,
  DPMR_FIELD_LABELS as labels,
  DPMR_SQUELCH_OPTIONS,
  dpmrAddressingOf,
  parseDpmrNumber,
} from '../../../lib/dpmrProfileFields.ts';
import {
  DPMR_CHANNEL_CODE_MAX,
  DPMR_COMMON_ID_MAX,
  DPMR_COMMON_ID_MIN,
  DPMR_DIALED_ERROR,
  DPMR_OWN_NUMBER_ERROR,
} from '@core/domain/dpmrAddress.ts';
import type { ModePanelProps, ProfileFor } from './types.ts';
import DigitalModeGroups from './DigitalModeGroups.tsx';

const AUTO_CODE = 'auto';

export default function DpmrModePanel({
  profile,
  onPatch,
  context,
}: ModePanelProps<ProfileFor<'dpmr'>>) {
  const [called, setCalled] = useState(profile.calledId ?? '');
  const [own, setOwn] = useState(profile.ownId ?? '');
  const [prevCalled, setPrevCalled] = useState(profile.calledId);
  const [prevOwn, setPrevOwn] = useState(profile.ownId);
  if (prevCalled !== profile.calledId) {
    setPrevCalled(profile.calledId);
    if (parseDpmrNumber(called, 'called') !== profile.calledId) setCalled(profile.calledId ?? '');
  }
  if (prevOwn !== profile.ownId) {
    setPrevOwn(profile.ownId);
    if (parseDpmrNumber(own, 'own') !== profile.ownId) setOwn(profile.ownId ?? '');
  }
  const configured = dpmrAddressingOf(profile) === 'configured';
  const explicitCode = profile.channelCode != null;

  // The stored ID, if it is valid. Read from the library: `savedChannel` is the form's row, which
  // already holds what has been typed.
  function storedNumber(kind: 'called' | 'own'): string | null {
    const stored = context.library.channels
      .find((c) => c.id === context.savedChannel?.id)
      ?.modeProfiles.find((m) => m.mode === 'dpmr');
    const text = (kind === 'own' ? stored?.ownId : stored?.calledId) ?? '';
    const parsed = parseDpmrNumber(text, kind);
    return parsed === 'invalid' ? null : parsed;
  }

  return (
    <DigitalModeGroups
      access={
        <>
          <Select
            label={labels.channelCode}
            description={hints.channelCode}
            data={[
              { value: AUTO_CODE, label: 'Automatic (from the frequency)' },
              { value: 'set', label: 'Set a code number' },
            ]}
            value={explicitCode ? 'set' : AUTO_CODE}
            onChange={(v) => onPatch({ channelCode: v === 'set' ? 0 : null })}
            allowDeselect={false}
          />
          {explicitCode ? (
            <NumberInput
              label="Code number"
              value={profile.channelCode ?? 0}
              onChange={(v) => onPatch({ channelCode: typeof v === 'number' ? v : 0 })}
              min={0}
              max={DPMR_CHANNEL_CODE_MAX}
              allowDecimal={false}
            />
          ) : null}
          <Select
            label={labels.squelch}
            description={hints.squelch}
            data={DPMR_SQUELCH_OPTIONS}
            value={profile.squelchMode ?? 'address'}
            onChange={(v) => onPatch({ squelchMode: v === 'all' ? 'all' : null })}
            allowDeselect={false}
          />
        </>
      }
      call={
        <>
          <Select
            label={labels.addressing}
            data={DPMR_ADDRESSING_OPTIONS.map((o) => ({ ...o }))}
            value={dpmrAddressingOf(profile)}
            onChange={(v) => {
              if (v === 'configured') return onPatch({ addressing: 'configured' });
              // Initial addressing hides both IDs, so a bad entry goes back to the stored ID
              // instead of refusing the save from a field that is not shown.
              onPatch({
                addressing: null,
                ...(parseDpmrNumber(called, 'called') === 'invalid'
                  ? { calledId: storedNumber('called') }
                  : {}),
                ...(parseDpmrNumber(own, 'own') === 'invalid'
                  ? { ownId: storedNumber('own') }
                  : {}),
              });
            }}
            allowDeselect={false}
          />
          {configured ? (
            <TextInput
              label={labels.calledId}
              description={hints.calledId}
              placeholder="*******"
              value={called}
              error={
                parseDpmrNumber(called, 'called') === 'invalid' ? DPMR_DIALED_ERROR : undefined
              }
              onChange={(e) => {
                const text = e.currentTarget.value;
                setCalled(text);
                // Bad text goes up too, so that validation refuses the save.
                const parsed = parseDpmrNumber(text, 'called');
                onPatch({ calledId: parsed === 'invalid' ? text : parsed });
              }}
            />
          ) : (
            <NumberInput
              label={labels.commonId}
              description={hints.commonId}
              value={profile.commonId ?? 1}
              onChange={(v) => onPatch({ commonId: typeof v === 'number' ? v : null })}
              min={DPMR_COMMON_ID_MIN}
              max={255}
              allowDecimal={false}
              error={
                profile.commonId != null &&
                profile.commonId > DPMR_COMMON_ID_MAX &&
                profile.commonId !== 255
                  ? 'Use 1–254, or 255 for all call'
                  : undefined
              }
            />
          )}
        </>
      }
      listen={{
        note:
          profile.squelchMode === 'all'
            ? 'Plays every call on the channel code.'
            : 'Plays calls to this channel, to you and to everyone.',
      }}
      you={
        configured ? (
          <TextInput
            label={labels.ownId}
            description={hints.ownId}
            placeholder="Radio default"
            value={own}
            error={parseDpmrNumber(own, 'own') === 'invalid' ? DPMR_OWN_NUMBER_ERROR : undefined}
            onChange={(e) => {
              const text = e.currentTarget.value;
              setOwn(text);
              const parsed = parseDpmrNumber(text, 'own');
              onPatch({ ownId: parsed === 'invalid' ? text : parsed });
            }}
          />
        ) : (
          {
            note: 'Initial addressing uses the Common ID as your address.',
          }
        )
      }
    />
  );
}
