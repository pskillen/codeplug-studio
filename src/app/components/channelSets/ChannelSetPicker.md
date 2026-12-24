# ChannelSetPicker

## Purpose

Library workflow for generating curated channel sets (PMR446, DMR446, dPMR446, UK V/U FM simplex grids, CB) into the active project with preview, dedup, and optional zone creation.

## Props

| Prop     | Type | Description                                           |
| -------- | ---- | ----------------------------------------------------- |
| _(none)_ | —    | Reads active project and library from app state hooks |

## Usage

```tsx
import ChannelSetPicker from '@app/components/channelSets/ChannelSetPicker.tsx';

<ChannelSetPicker />;
```

Routed at `/library/channels/add-channel-set` via `AddChannelSetPage`.

## Behaviour

- mk2 D4 layout on `DirectoryIngestPage` — filter `Panel`, v2 `DataTable` preview, status `Pill`s for dedup/skip
- Set selector lists all channel sets with channel counts
- Live preview table: per-channel checkbox (default on; skip rows disabled), name, frequency (`<MHz> simplex` for simplex rows; RX/TX column reserved for future split channels), mode, dedup status; selectable addable rows
- Options: name prefix, power %, **bandwidth** (12.5 or 25 kHz; hidden for digital sets: DMR446 generates DMR simplex CC1/TS1 channels, dPMR446 generates dPMR channels), forbid transmit, optional zone
- The optional power override applies to every added channel. It starts at the set's own default (10% for dPMR446, blank for the others) and goes back to it when the set changes. Leave it blank for **Radio default** (`null`), enter a number from 0 through 100 (fractions are allowed), or enter 101 for **Above High**. Invalid values disable **Add**.
- Persists via `persistChannelSetImport` → `putChannel` loop and optional `putZone`
- Navigates to channels list or new zone on success

## Related

- [Library CRUD](../../../../docs/features/library/README.md)
- [Channel sets reference](../../../../docs/reference/channel-sets.md)
- Core: `src/core/domain/channelSets/`, `src/core/services/channelSetImport.ts`
