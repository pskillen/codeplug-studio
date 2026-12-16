# UV-5R Mini — PROGRAM + R/W protocol

Handshake and framing for Baofeng UV-5R Mini (UV-17Pro family) over Web Serial. Distinct from CHIRP CSV / `.neonplug` file interchange and from classic UV-5R **S/X**.

**Hub:** [README.md](README.md) · **Memory:** [memory-layout.md](memory-layout.md)

Cite: NeonPlug `baofengProtocol.ts`, `serialConnection.ts`, `constants.ts`; CHIRP `baofeng_uv17Pro.py` (facts only).

## Identity

| Item              | Value                                                       |
| ----------------- | ----------------------------------------------------------- |
| Ident (16 ASCII)  | `PROGRAMCOLORPROU` (`MSTRING_UV17PROGPS`)                   |
| ACK / fingerprint | `0x06`                                                      |
| Block size        | `0x40`                                                      |
| Read opcode       | `0x52` (`R`)                                                |
| Write opcode      | `0x57` (`W`)                                                |
| Crypt             | XOR with symbol table; default **`encrsym = 1`** (`"CO 7"`) |

## Baud (documented disagreement)

| Source                                             | Baud       |
| -------------------------------------------------- | ---------- |
| CHIRP `UV17Pro.BAUD_RATE` (Mini does not override) | **115200** |
| NeonPlug `UV5RMINI_BAUD_RATE`                      | **38400**  |

**Studio Web Serial path ([#673](https://github.com/pskillen/codeplug-studio/issues/673)):** open at **115200** (CHIRP). On ident/handshake timeout or wrong ident, reconnect once at **38400** (NeonPlug). Ident failure messages list baud(s) tried.

## Transport settles and line control

| Step                      | Studio                                                  | NeonPlug      | CHIRP                     |
| ------------------------- | ------------------------------------------------------- | ------------- | ------------------------- |
| After port open           | **300 ms** settle → flush RX buffer → **200 ms** settle | same          | `_clean_buffer` drain     |
| Before each magic / write | flush RX buffer                                         | `buf = []`    | —                         |
| ACK after ident / write   | seek `0x06` (discard leading junk)                      | `waitForByte` | exact after flush         |
| Read block reply          | drain to leading `0x52`, then 68 bytes                  | same          | exact 68 bytes            |
| RTS / DTR                 | assert when Web Serial `setSignals` supported           | —             | `WANTS_RTS` / `WANTS_DTR` |

## Handshake

1. Post-open settle and flush (see table above).
2. Send ident `PROGRAMCOLORPROU`.
3. Seek ACK `0x06` (may follow junk bytes).
4. Flush, send each magic (`F`, `M`, then `SEND!…` trailer); flush before each magic write.

### Magics (NeonPlug)

| Step | Payload                                                             | Expect   |
| ---- | ------------------------------------------------------------------- | -------- |
| 1    | `0x46` (`F`)                                                        | 16 bytes |
| 2    | `0x4d` (`M`)                                                        | 15 bytes |
| 3    | `SEND!` + trailer; **last byte `0x00` = read**, **`0x01` = upload** | 1 byte   |

### Model-reply check

The 15-byte reply to the `M` magic names the model. Studio requires it to start with ASCII `5RMINI`; on any other
reply (another model, or all zeros) the session stops with "This radio doesn't answer as a UV-5R Mini. Nothing was
written." The check runs on the `M` step of both magic sets, so Read, Write and Restore all stop at the handshake,
before the first `W` frame. Sibling layouts that share the code set no prefix and are unchanged.

CHIRP `_do_ident` uses the same ident + fingerprint, then magics with **last byte `0x00` for both** download and upload (no separate upload trailer).

## Frames

### Read

- Request: `0x52` + address (u16 BE) + length (`0x40`)
- Response: 4-byte header (starts `0x52`) + 64-byte payload → decrypt with `encrsym`

### Full read (debug page)

The clone `R` addresses all 64 KiB, `0x0000–0xFFFF`. The radio XORs replies below `0xF000` and sends `0xF000` and up
(calibration) plain, so a full read is decoded below `0xF000` only. Studio reads beyond the clone ranges only on the
read-only debug page, [`/debug/uv5r-mini`](../../../../features/debug/uv5r-mini-full-read.md), which ends with `E`.

### Write

- Request: `0x57` + address (u16 BE) + payload length + **encrypted** payload. The payload size comes from the link:
  `0x40` (64 bytes) on the cable, `0x80` (128 bytes) over Bluetooth (see [Bluetooth LE](#bluetooth-le)). The cipher
  restarts its key phase per payload, so one 128-byte payload ciphers as two 64-byte blocks side by side.
- Response: ACK `0x06`

Studio builds the frame list at the link's frame size (`uv17pro-family/writeFrames.ts`): each `MEM_*` span in steps of
that size. On the cable that is the 521 blocks above, unchanged. Over Bluetooth it is **262 frames**: 256 at
`0x0000–0x7F80`, then `0x8000`, `0x9000`, `0xA000`, `0xA080`, `0xA100` and `0xA180`. The three overhang frames
(`0x8000`, `0x9000`, `0xA180`) carry 64 bytes of the clone and `FF` in bytes 64–127. Every payload is built before
the handshake, so the interlock checks the whole plan with its bytes before the first frame. Each `W` waits for its
ACK at least the link's floor (`ackTimeoutMs`; the layout's 400 ms on the cable). Reads stay at `0x40`. The UV-21Pro V2
shares this code and writes over the cable only, unchanged.

### Write interlock

Write and Restore both send every `W` frame through one funnel (`Uv17ProProtocol.writeBlock`), which calls the Mini's
`assertUv5rMiniWriteAllowed` (`uv5r-mini/writeInterlock.ts`) before any byte of the block goes out. The whole plan is
also checked before the first frame (handshake included), so a refused address sends nothing. Pure, no flag disables
it; a refusal throws `Uv5rMiniWriteRefusedError`. Each rule has a test (`writeInterlock.test.ts`); the exact Write and
Restore plans are pinned in `writePlan.test.ts`.

- **Allowed (cable):** 64-byte blocks, 64-aligned, inside `0x0000–0x803F`, `0x9000–0x903F` or `0xA000–0xA1BF` (521 blocks).
- **Always refused, whatever the profile:** `0xE000` and above (the top 4 KiB sector, `0xF000–0xFFFF`, is RF
  calibration and a `W` there erases the whole sector), `0xB000–0xBFFF` and `0xD000–0xDFFF` (firmware logs),
  `0x8040–0x8FFF` and `0x9040–0x9FFF` (gaps). `0xC000–0xCFFF` is refused on `stock`; the `mm9pdy` profile alone
  also allows 64-byte blocks, 64-aligned, in it (the zone table, [mm9pdy-data.md](mm9pdy-data.md)).
- A Restore whose region selection names anything but the three layout spans is refused before the first frame.
- The context carries `profile` (`stock`, `mm9pdy` or `open`, from the build's target), `operation` (`write`,
  `restore`), `frameBytes`, `link` (`serial`, `ble`), on Bluetooth `linkSpecId` (the link spec's id), and
  optionally the frame's plain `payload`. Other family layouts
  (UV-17Pro, UV-21Pro V2) have no interlock.

The frame size comes from the link (cable: 0x40 payload; stock-family Bluetooth on `FFE0`: 0x80; Open's Nordic UART
link: 0x40), never from a guess, and no flag (developer mode, settings, build environment, the link's prod switch)
reads any of the rules. The link rules, checked in this order with the ones above:

- **L7 (first):** on Bluetooth the link spec id must be a known Mini link, and the profile must match its firmware
  family (`FFE0`: stock and MM9PDY; Nordic UART: Open), or the Write is refused with the user copy in
  [open-uv5r-mini.md](open-uv5r-mini.md#write-allow-list).

- **L1:** the frame size is 0x40 or 0x80.
- **L2:** no 0x80 frame on the cable (it reads 0x44 bytes and takes the rest as the next command).
- **L3:** the length equals the frame size, and a given payload is that long.
- **L4:** the address is aligned to the frame size.
- **L5:** at 0x80 the frame lies wholly inside an allowed span, except the overhang frames `0x8000`, `0x9000` and
  `0xA180` (`UV5R_MINI_OVERHANG_FRAMES`), whose first 64 bytes must be inside (the radio keeps only those). At 0x40
  the span check above is unchanged.
- **L6:** with a payload, an overhang frame carries `FF` in bytes 64–127.
- **L8:** no 0x40 frame on Bluetooth for the `stock` and `mm9pdy` profiles (the stock Bluetooth handler waits for a
  132-byte frame; a 68-byte `W` gets no ACK and the radio reboots).
- **O2 (after L4):** the `open` profile writes 0x40 frames only, on any link.
- **O1:** on `open`, the frame lies inside Open's own list `UV5R_MINI_OPEN_WRITE_SPANS` (the refused ranges still first).
- **W1:** `stock` and `mm9pdy` only: with a payload on Bluetooth, the settings frame at `0x9000` keeps byte `0x22` (Menu › Wireless Cps,
  `UV5R_MINI_WIRELESS_CPS_BYTE`) at 1, so a Bluetooth Write cannot turn Bluetooth programming off.

## XOR crypt (summary)

- Table of 20 four-byte symbols; default index **1** → `0x43,0x4F,0x20,0x37` (`CO 7`)
- Per byte: XOR with symbol[`i % 4`] unless symbol byte is space (`0x20`), or data is `0` / `0xFF` / equal to symbol / equal to `symbol ^ 0xFF`
- Symmetric (same function encrypts and decrypts)

Do not paste CHIRP’s full table into Studio as GPL source — cite NeonPlug `baofengProtocol.ts` / CHIRP driver path when implementing.

## Typical session flow

1. Open serial at **115200**; on ident failure retry once at **38400**.
2. Settle, flush, ident → seek ACK → read magics (flush before each).
3. Read all `MEM_*` regions in `0x40` blocks → assemble packed `0x8240` image ([memory-layout.md](memory-layout.md)). Sync each read reply to opcode `0x52`.
4. For **Write** upload: **Write connect uses the read handshake** so ident runs before any `R` ([#1275](https://github.com/pskillen/codeplug-studio/issues/1275)). Then in-session pre-write read of all `MEM_*` blocks (progress **Pre-write read**), overlay modelled channels onto that live packed image, then **`W` with no second handshake** while the session is live. A second ident or second `F` (`needed 16 bytes`) stays silent inside a session. If the session has gone idle (Review), Write re-handshakes first: see [Clone session idle drop](#clone-session-idle-drop). Restore still idents + upload magics. See [settings.md](settings.md). No persisted stash. Hardware verify pending.
5. For **Restore** (not Write): connect skips ident; `restoreFromBackup` sends ident + upload magics, then selected zip MEM bins — never assemble / stash merge. See [backup-restore.md](backup-restore.md). Hardware verify pending.

## Clone session idle drop

Decoded from the radio's firmware; not yet confirmed on a radio.

- The radio ends a clone session about **2 s** after the last byte it receives. Every byte received restarts that
  countdown. If the last frame was a `W` the radio restarts; otherwise it goes back to its idle screen.
- Outside a session it answers only the ident. Any other frame, a `W` included, is dropped with no reply, which shows
  as `Expected ACK 0x06, timed out` on the first block.
- Inside a session a second ident gets no reply (matching the hardware note above).

What Studio does:

- `UV5R_MINI_LAYOUT.sessionIdleMs` is **1500 ms**. The protocol records when the radio last completed an exchange
  (handshake, read reply or write ACK). Before the first `W` of a Write or Restore, if more than that has passed, it
  runs the ident and the upload magics again, with the [model-reply check](#model-reply-check).
- A re-handshake first waits until **3500 ms** (`sessionEndedAfterMs`) after the last exchange, so a radio still in
  its old session does not swallow the ident. After a Review longer than 3.5 s there is nothing left to wait.
- <a id="open-uv5r-mini-session-length"></a>The 3500 ms is set by Open-UV5R-Mini, whose session lasts **3000 ms** after the last byte (`IDLE_END_MS` in
  its `src/app/program.c`, fork commit `89a21f5`). Inside a session Open reads a second ident as a `P` command and never
  replies. A re-handshake sent 1.5 s to 3 s after the last exchange (the old wait was 2500 ms) therefore made the Write
  fail with a wrong-ident error before any flash changed. At 3200 ms the Write passed with only about 0.2 s of margin,
  so the value leaves 0.5 s over Open's session. Stock firmware (about 2 s) only waits longer. The fork's
  `tests/studio_host.mjs` runs this protocol against Open's programming mode on a PC (`--studio <checkout>`).
- The descriptor also sets `programHoldSafeMs` to **1500 ms**, so a Write whose Review stays open longer reconnects
  and re-reads before writing: the radio was back on its idle screen and may have been changed. The protocol check
  covers Restore and any gap outside Review.
- The Mini's Review has nothing the user must act on, so the Write stepper never stops there
  ([#1638](https://github.com/pskillen/codeplug-studio/issues/1638)): the first `W` follows the pre-write read in the
  same session, inside the 2 s window, and a normal Write needs neither the re-handshake nor a reconnect.
- The UV-21Pro V2 layout shares the code but sets neither value; nothing is known about its idle behaviour.
- Tests: `uv5r-mini/sessionIdle.test.ts`, against `FakeMiniRadio` with its session model on a fake clock.

## Transport and TX budget

- **Cable:** CH340 (`1a86:7523`) on the K-plug cable; the radio has no USB data port (owner RE of the Mini, baofeng-uv5rmini-firmware ledger rows `O/2026-10-22-no-usbc` and `H/2026-10-22-port-check`). The radio sees a plain 115200 8N1 UART, so a USB packet boundary never reaches it. A Web Serial split can add at most one host-side gap (milliseconds) inside a frame. The radio's inter-byte receive timeout is **unknown** (no firmware image); a gap that long would show as `Expected ACK 0x06, timed out`.
- **Frames:** read request 4 B; write frame 68 B (4 + 0x40), the largest frame of any Read, Write, Check write or Restore (the 43 B handshake is the largest of a read-only session). 521 blocks per image.
- **TX bytes per port open** (counted by running the real protocol against a scripted radio):

| Session                                                      | TX bytes                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Write (connect, pre-write read, upload; no second handshake) | 37,555 B (57% of the old 64 KiB buffer, about 4% of the 1 MiB host buffer) |
| Read, or Check write (handshake + download)                  | 2,127 B                                                                    |
| Restore (handshake + all spans)                              | 35,471 B                                                                   |

- **Fresh port per phase:** Write releases the session after upload; Check write opens its own port (new grant, new `port.open`), as does Restore and the baud-fallback reopen. Each open starts a fresh writable stream, so no phase comes near the 1 MiB write buffer ring. A Write stayed under the old 64 KiB buffer as well; about 28 Writes on one stream (not a Studio flow) would be needed to pass 1 MiB. The pipe also rotates the writable before any frame that would straddle the ring boundary, pinned by `uv17pro-family/webSerialSplit.test.ts`.
- **Read replies:** `readBlock` checks opcode, length and the echoed address (`R`+addr in the reply header); the write ACK is a bare `0x06` with no address and ACK seeking stays tolerant of leading junk.

## Write verify

Upload stages **plaintext** 64-byte blocks at each radio `MEM_*` address, only the bytes the radio keeps: a 128-byte
Bluetooth frame stages as two 64-byte blocks, and an overhang frame's `FF` tail is not staged, so a Bluetooth Write
stages the same 521 blocks as a cable Write of the same image. **Verify write** reconnects without a reboot wait, downloads and decrypts the full packed image, and compares staged payloads via packed-offset mapping. Regions follow `uv17pro-family/writeRole.ts`. Feature: [write-verify.md](../../../../features/radio-read-write/write-verify.md).

## Bluetooth LE

Facts from firmware decompilation and the NeonPlug and CHIRP sources. Items marked _unconfirmed_ have not been seen on a radio until the bench gate.

- **Service.** Stock and MM9PDY firmware expose GATT service `FFE0` with characteristic `FFE1` for write (with or without response) and notify. No pairing. The radio advertises as `walkie-talkie` with `FFE0` in the advert. On the radio, Menu › Wireless Cps must be On (settings byte `0x22`, address `0x9022`). _Unconfirmed._
- **Subscribe first.** The radio drops replies while notifications are off. It counts bytes, so a write may be split anywhere; the 16-byte ident fits one 20-byte chunk. It buffers at most 144 bytes and clears the buffer silently on overflow, so keep one frame in flight.
- **`R` is unchanged.** 4-byte request, 68-byte reply, which arrives as several notifications at the default MTU.
- **`W` takes only a `0x80` payload** over Bluetooth (132-byte frame). A 64-byte `W` gets no ACK and the radio restarts at its idle end; if another frame follows, it writes mixed bytes. At `0x8000` and `0x9000` (RAM views) the radio keeps only the first 64 bytes of a frame. A `W` at a 4 KiB-aligned address erases that sector first. CHIRP pads Bluetooth upload tails with `FF`. _Unconfirmed._
- **Studio's Bluetooth Write** sends `0x80` frames read from the link spec (`writeFrameBytes`): 262 frames for the
  clone, `FF` tails at the three overhang frames, each ACK awaited at least the spec's `ackTimeoutMs` (1500 ms), and
  Check write staging only the in-span bytes ([Write](#write)). The frame size, ACK floor and chunk pacing are fields
  of `UV5R_MINI_FFE0_LINK`, so a bench result is a one-line change there. The MM9PDY zone table follows the clone in
  `0x80` frames, header first ([mm9pdy-data.md](mm9pdy-data.md)), and every Bluetooth Write keeps Wireless Cps on
  ([settings.md](settings.md)). _Unconfirmed until the bench gate._
- **Session end.** The clone session ends about 2 s after the last byte (each Bluetooth write restarts that timer). After a write session the radio restarts and the link drops.
- **MM9PDY firmware report.** The report at `0xEFC0` is not served over Bluetooth until a firmware update adds it.
- **Open-UV5R-Mini firmware** uses a different service (Nordic UART) with passkey pairing: see below.

### Open-UV5R-Mini (Nordic UART)

Facts from the Open-UV5R-Mini source (`src/bt/gatt.h`, `src/app/program.c`, fork `c1be427`). _Unconfirmed until bench gate B._

- **Service.** Nordic UART Service `6e400001-b5a3-f393-e0a9-e50e24dcca9e`: write on `6e400002-…`, notify on `6e400003-…` (same suffix). The radio puts the service only in its scan response and shows no name in the idle advert, so Studio's chooser filters on the service. If gate B shows the filter never matches, the spec switches to accept-all (a one-line change).
- **Two ways in** (Open wiki `bluetooth.md`, ae447df). With MENU › BLUETOOTH › BLUETOOTH ON the radio takes programming from the main screen; or open the menu's **BT CPS** item (earlier releases call it BT CHIRP). The session closes after about 3 s idle, and the radio stays where it was after a write rather than restarting.
- **Passkey pairing, paired-only by default.** The radio refuses the notify switch and every write with "insufficient authentication" until the computer or phone has paired. Switching BLUETOOTH on lets a device pair for two minutes and shows `CODE 123456` on the main screen; pressing 5 in BT SERIAL or BT CPS starts pairing for 60 seconds and shows `KEY 123456`. Studio reports the refusal with those instructions.
- **Smaller frames.** The ATT MTU is fixed at 23 (20-byte chunks) and the frame buffer is 4 + `0x80` bytes. `W` frames carry `0x40` bytes: the radio refuses `0x80` at `0x8000` and `0x9000`. Writes go with response, because only that returns the auth refusal.
- **Chooser.** Open's link is listed with stock's; a build for the Open-UV5R-Mini profile writes over it and any other build over FFE0. The prod site hides it until gate B.

Studio module: `src/integrations/radio-io/radios/uv5r-mini/bleLinks.ts` (`UV5R_MINI_FFE0_LINK`, `UV5R_MINI_NUS_LINK`).

## Related

- [fixtures.md](fixtures.md) · [memory-layout.md](memory-layout.md) · [settings.md](settings.md)
- Planned kit: transport [#615](https://github.com/pskillen/codeplug-studio/issues/615), protocol kit [#616](https://github.com/pskillen/codeplug-studio/issues/616)
