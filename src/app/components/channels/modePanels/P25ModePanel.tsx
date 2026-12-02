import { Checkbox, Select, TextInput } from '@mantine/core';
import { useState } from 'react';
import { P25_NAC_ANY_RX } from '@core/domain/modeProfiles.ts';
import { digitalCallFromSelectValue, digitalCallValue } from '../../../lib/digitalCallSelect.ts';
import {
  formatNac,
  parseNac,
  P25_FIELD_HINTS as hints,
  P25_FIELD_LABELS as labels,
  P25_SQUELCH_OPTIONS,
  P25_TALKAROUND_OPTIONS,
  p25CallOptions,
  p25RxGroupListOptions,
  p25SquelchFromSelectValue,
  p25TalkaroundFromSelectValue,
} from '../../../lib/p25ProfileFields.ts';
import type { ModePanelProps, ProfileFor } from './types.ts';
import DigitalModeGroups, { TwoUp } from './DigitalModeGroups.tsx';
import OwnDigitalIdSelect from './OwnDigitalIdSelect.tsx';

export default function P25ModePanel({
  profile,
  onPatch,
  context,
}: ModePanelProps<ProfileFor<'p25'>>) {
  const [rx, setRx] = useState(
    profile.rxNac == null || profile.rxNac === P25_NAC_ANY_RX ? '' : formatNac(profile.rxNac),
  );
  const [tx, setTx] = useState(profile.txNac == null ? '' : formatNac(profile.txNac));
  const [previousRx, setPreviousRx] = useState(profile.rxNac);
  const [previousTx, setPreviousTx] = useState(profile.txNac);
  if (previousRx !== profile.rxNac) {
    setPreviousRx(profile.rxNac);
    if (parseNac(rx) !== profile.rxNac)
      setRx(
        profile.rxNac == null || profile.rxNac === P25_NAC_ANY_RX ? '' : formatNac(profile.rxNac),
      );
  }
  if (previousTx !== profile.txNac) {
    setPreviousTx(profile.txNac);
    if (parseNac(tx) !== profile.txNac)
      setTx(profile.txNac == null ? '' : formatNac(profile.txNac));
  }
  const update = (text: string, field: 'rxNac' | 'txNac') => {
    (field === 'rxNac' ? setRx : setTx)(text);
    const parsed = parseNac(text);
    if (parsed !== 'invalid') onPatch({ [field]: parsed });
  };
  return (
    <DigitalModeGroups
      access={
        <>
          <TwoUp compact={context.compact}>
            <>
              <TextInput
                label={labels.rxNac}
                description={hints.rxNac}
                placeholder="293"
                value={rx}
                disabled={profile.rxNac === P25_NAC_ANY_RX}
                error={parseNac(rx) === 'invalid' ? 'Enter 3 hex digits, 000–FFF' : undefined}
                onChange={(e) => update(e.currentTarget.value, 'rxNac')}
              />
              <Checkbox
                label="Any"
                checked={profile.rxNac === P25_NAC_ANY_RX}
                onChange={(e) =>
                  onPatch({ rxNac: e.currentTarget.checked ? P25_NAC_ANY_RX : null })
                }
              />
            </>
            <TextInput
              label={labels.txNac}
              description={hints.txNac}
              placeholder="Same as RX"
              value={tx}
              error={parseNac(tx) === 'invalid' ? 'Enter 3 hex digits, 000–FFF' : undefined}
              onChange={(e) => update(e.currentTarget.value, 'txNac')}
            />
          </TwoUp>
          <Select
            label={labels.squelch}
            description={hints.squelch}
            data={P25_SQUELCH_OPTIONS}
            value={profile.squelchMode === 'selective' ? 'selective' : ''}
            onChange={(v) => onPatch({ squelchMode: p25SquelchFromSelectValue(v) })}
            allowDeselect={false}
          />
          <Select
            label={labels.talkaround}
            description={hints.talkaround}
            data={P25_TALKAROUND_OPTIONS}
            value={profile.operatingMode ?? ''}
            onChange={(v) => onPatch({ operatingMode: p25TalkaroundFromSelectValue(v) })}
            allowDeselect={false}
          />
        </>
      }
      call={
        <Select
          label={labels.call}
          description={hints.call}
          data={p25CallOptions(context.library)}
          value={digitalCallValue(profile.contactRef)}
          onChange={(v) => onPatch({ contactRef: digitalCallFromSelectValue(v) })}
          searchable
          clearable
        />
      }
      listen={
        <Select
          label={labels.rxGroupList}
          data={p25RxGroupListOptions(context.library, profile.rxGroupListId)}
          value={profile.rxGroupListId ?? ''}
          onChange={(v) => onPatch({ rxGroupListId: v || null })}
          searchable
          clearable
        />
      }
      you={
        <OwnDigitalIdSelect
          label={labels.unitId}
          protocol="p25"
          library={context.library}
          value={profile.ownDigitalIdId}
          onChange={(ownDigitalIdId) => onPatch({ ownDigitalIdId })}
        />
      }
    />
  );
}
