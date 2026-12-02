# QYT KT-WP12 test fixtures

Real images are never committed (they are users' codeplugs). Tests build a synthetic image:
`src/integrations/radio-io/radios/btech-family/__fixtures__/syntheticImage.ts`.

## Synthetic image recipe

- `0x4000` bytes of `0xFF`. Channel and name areas stay `0xFF` (all empty).
- `0x0C80`-`0x0FFF` and `0x1C80`-`0x30FF`: `(offset * 7) & 0xFF` ("settings and unknowns"; must survive a Write).
- `0x3100`-`0x3D7F`: `(offset * 13) & 0xFF` ("factory"; must never be written).
- Band block at `0x3D80`: each limit is 3 bytes, one decimal digit per byte, in MHz. `vhf_low +0x00`, `vhf_high +0x03`,
  `vhf2 +0x10/+0x13`, `uhf_low +0x20`, `uhf_high +0x23`, `uhf2 +0x30/+0x33`. Defaults 136/174, 136/174, 400/480,
  400/520. `'garbage'` writes `0x0A` digits.
- ASCII `KT-WP1` at `0x3D8A`; fingerprint ASCII at `0x3F70` (default `WP3094`).
- Optional `patches` are applied last.

## Fake radio

`__fixtures__/fakeBtechRadio.ts`: a synchronous `BytePipe` over an image. Magic gives a 50-byte ident (`0x06`, zeros,
fingerprint at offset 16); a read frame gives a 69-byte reply; a write frame applies its bytes and replies `0x06`; a
bare `0x06` ends a Read. It records `writes`, `readEnds` and `magics`. Options: `identAck`, `fingerprint`, `readAck`
(send `0x05`), `badHeaderAt`, `silentAt` (timeout), `strayBeforeAck` (write ACK variants).
