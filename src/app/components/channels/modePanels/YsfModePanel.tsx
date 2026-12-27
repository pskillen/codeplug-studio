import { Anchor, NumberInput, Select, Stack, TextInput } from '@mantine/core';
import { Link } from 'react-router-dom';
import { defaultOwnDigitalId } from '@core/domain/ownDigitalIds.ts';
import { OWN_ID_FIELD_HINTS, OWN_ID_PAGE_PATH } from '../../../lib/ownDigitalIdOptions.ts';
import DigitalModeGroups from './DigitalModeGroups.tsx';
import type { ModePanelProps, ProfileFor } from './types.ts';

const VOICE_OPTIONS = [
  { value: 'dn', label: 'DN (digital narrow)' },
  { value: 'vw', label: 'VW (voice wide)' },
];

export default function YsfModePanel({
  profile,
  onPatch,
  context,
}: ModePanelProps<ProfileFor<'ysf'>>) {
  const callsign = defaultOwnDigitalId(context.library.ownDigitalIds, 'ysf')?.callsign;
  return (
    <DigitalModeGroups
      access={
        <>
          <NumberInput
            label="TX DG-ID"
            description="The digital group ID you send, 0–99. Blank sends 0."
            value={profile.dgId ?? ''}
            onChange={(v) => onPatch({ dgId: typeof v === 'number' ? v : null })}
            min={0}
            max={99}
            allowDecimal={false}
          />
          <NumberInput
            label="RX DG-ID"
            description="The digital group ID you hear. Blank or 0 hears every DG-ID."
            value={profile.rxDgId ?? ''}
            onChange={(v) => onPatch({ rxDgId: typeof v === 'number' ? v : null })}
            min={0}
            max={99}
            allowDecimal={false}
          />
        </>
      }
      call={
        <>
          <Select
            label="PTT voice"
            description="DN is the usual choice. VW uses the full channel for voice."
            data={VOICE_OPTIONS}
            value={profile.voiceMode ?? 'dn'}
            onChange={(value) => onPatch({ voiceMode: value === 'vw' ? 'vw' : 'dn' })}
            allowDeselect={false}
          />
          <TextInput
            label="WIRES-X DTMF ID"
            description="Optional 5-digit ID for analog nodes"
            value={profile.wiresDtmfId}
            onChange={(e) => onPatch({ wiresDtmfId: e.currentTarget.value })}
          />
        </>
      }
      listen={{
        note: profile.rxDgId ? `Hears only DG-ID ${profile.rxDgId}.` : 'Hears every DG-ID.',
      }}
      you={
        <Stack gap={4}>
          <TextInput
            label="YSF callsign"
            description={OWN_ID_FIELD_HINTS.ysf}
            value={callsign ?? ''}
            placeholder="No default YSF callsign set"
            readOnly
          />
          <Anchor component={Link} to={OWN_ID_PAGE_PATH} size="sm">
            Manage Digital IDs
          </Anchor>
        </Stack>
      }
    />
  );
}
