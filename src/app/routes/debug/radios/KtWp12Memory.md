# KT-WP12 memory viewer

## Purpose

Inspect the channels of a captured or opened KT-WP12 clone image without a library or build.

## Props and usage

`KtWp12Memory` takes the open `DebugArchive` (the KT-WP12 descriptor's `Memory`). It rebuilds the `0x4000` image from the `clone` and `factory` regions and decodes it with `decodeBtechChannels`.

## Behaviour

Lists occupied channels only: slot, name, RX and TX MHz (RX only when TX is inhibited), tones, High or Low power, width and scan flag. No archive, or an archive without both regions, shows a notice. Read-only; zones, scan lists and contacts do not exist on this radio.

## Related

[Radio debug](../../../../../docs/features/radio-debug/README.md) · [KT-WP12 channel record](../../../../../docs/reference/radios/qyt/kt-wp12/channel-record.md)
