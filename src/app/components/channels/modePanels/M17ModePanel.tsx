import { useState } from 'react';
import { Anchor, NumberInput, Select, Stack, Switch, TextInput } from '@mantine/core';
import { Link } from 'react-router-dom';
import {
  isM17Can,
  M17_CAN_ERROR,
  M17_DESTINATION_ERROR,
  normalizeM17Destination,
} from '@core/domain/m17Address.ts';
import { resolveM17Destination } from '@core/domain/m17Contacts.ts';
import { defaultOwnDigitalId } from '@core/domain/ownDigitalIds.ts';
import {
  M17_DESTINATION_HINT,
  M17_DESTINATION_LABEL,
  m17DestinationOptions,
  m17DestinationPatch,
  m17DestinationValue,
} from '../../../lib/m17DestinationOptions.ts';
import { OWN_ID_FIELD_HINTS, OWN_ID_PAGE_PATH } from '../../../lib/ownDigitalIdOptions.ts';
import DigitalModeGroups from './DigitalModeGroups.tsx';
import type { ModePanelProps, ProfileFor } from './types.ts';

export default function M17ModePanel({
  profile,
  onPatch,
  context,
}: ModePanelProps<ProfileFor<'m17'>>) {
  const { can, destination, playEveryCan } = profile;
  const contacts = context.library.digitalContacts;
  const callsign = defaultOwnDigitalId(context.library.ownDigitalIds, 'm17')?.callsign;
  const resolved = resolveM17Destination(profile, contacts);
  // A picked contact supplies its own (validated) callsign; only stored text can be wrong.
  const canonicalDestination = resolved.contact ? '' : normalizeM17Destination(destination);
  const [search, setSearch] = useState('');

  return (
    <DigitalModeGroups
      access={
        <>
          <NumberInput
            label="CAN"
            description="Channel Access Number, 0–15. Blank uses CAN 0."
            min={0}
            max={15}
            clampBehavior="none"
            value={can ?? ''}
            onChange={(value) =>
              onPatch({ can: value === '' || value === '-' ? null : Number(value) })
            }
            error={can != null && !isM17Can(can) ? M17_CAN_ERROR : undefined}
          />
          <Switch
            label="Play every CAN"
            aria-label="Play every CAN"
            description="Open squelch for any CAN."
            checked={playEveryCan === true}
            onChange={(event) => onPatch({ playEveryCan: event.currentTarget.checked })}
          />
        </>
      }
      call={
        <Select
          label={M17_DESTINATION_LABEL}
          description={
            resolved.dangling
              ? 'The contact this channel called is gone. It now calls the callsign shown.'
              : M17_DESTINATION_HINT
          }
          data={m17DestinationOptions(profile, contacts, search)}
          value={m17DestinationValue(profile, contacts)}
          onChange={(value) => onPatch(m17DestinationPatch(value, contacts))}
          searchValue={search}
          onSearchChange={setSearch}
          searchable
          allowDeselect={false}
          nothingFoundMessage="Not an M17 callsign"
          error={canonicalDestination === null ? M17_DESTINATION_ERROR : undefined}
        />
      }
      listen={{ note: playEveryCan ? 'Hears every CAN.' : 'Hears only this CAN.' }}
      you={
        <Stack gap={4}>
          <TextInput
            label="M17 callsign"
            description={OWN_ID_FIELD_HINTS.m17}
            value={callsign ?? ''}
            placeholder="No default M17 callsign set"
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
