# QYT KT-WP12 clone protocol

Facts from CHIRP `chirp/drivers/btech.py` at `75918bed` (cited, not copied). Framing code:
`src/integrations/radio-io/kit/codecs/btechClone.ts`; radio module: `src/integrations/radio-io/radios/btech-family/`.

| What              | Fact                                                                               | CHIRP                                     |
| ----------------- | ---------------------------------------------------------------------------------- | ----------------------------------------- |
| Line              | 9600 baud 8N1; every read timeout 1.5 s                                            | `_do_ident` l. 420-431; `STIMEOUT` l. 143 |
| Enter             | discard received bytes, send the 8-byte magic `55 20 18 11 02 FF DC 02`            | `MSTRING_KTWP12` l. 332                   |
| Ident             | read 50 bytes; byte 0 must be `0x06`; ASCII `WP3094` must occur anywhere in the 50 | l. 436-458; `KTWP12_fp` l. 300            |
| Settle            | wait 100 ms after a good ident                                                     | l. 462                                    |
| Read frame        | 5 bytes: `06 53 addr_hi addr_lo 40`                                                | `_make_frame` l. 382, `_download` l. 497  |
| Read reply        | 69 bytes: ACK (`0x06` or `0x05`), `58 addr_hi addr_lo 40`, 64 data bytes           | `_recv` l. 391-417                        |
| Read loop         | `0x0000`, `0x0040`, ... `0x3FC0`: 256 blocks, image `0x4000` bytes                 | `MEM_SIZE`, `BLOCK_SIZE` l. 41-42         |
| Read end          | one bare `0x06`; the radio sends nothing back                                      | l. 514                                    |
| Image fingerprint | `WP3094` at image `0x3F70`                                                         | mem format `#seekto 0x3F70`               |

A short read, a bad ACK, or a header whose command, address or length differ is an error naming the block
(`0x%04x`). Neither CHIRP nor Studio retries. Every download and every upload is preceded by exactly one ident;
`connect` with a handshake counts as the ident for the next operation.

**The restart after each session.** Bench (owner's radio, FTDI FT232): after the read's final `0x06` the radio
reboots. While it starts up it sends ASCII text on the line that begins `Uart functional ` (`55 61 72 74 20 66 75 6e
63 74 69 6f 6e 61 6c 20`, at least 69 bytes). Entering clone mode while it boots gets no answer; a later attempt got
the text where a block reply belonged (`Bad ACK 0x55`). A boot takes about 5 s: the text arrives part-way and the
radio then goes silent while it finishes. A later bench Write (read, then upload in one connection) showed a magic
sent into that silent boot **restarts the radio a second time**, and the handshake then gave up halfway through the
second boot. Studio therefore, after a session it ended itself, sends **nothing** for at least 7 s
(`restartMinWaitMs`), however the line looks; after that it also waits until the line has been quiet for 2 s
(`restartQuietMs`), discarding what arrived, but never longer than 13 s in all (`restartWaitMs`). Then it idents,
up to three times (`identAttempts`). A try that gets startup text or no answer counts as a fresh restart (the magic
itself may have restarted the radio), so the whole wait runs again before the next try. Worst case is about 44 s;
the usual case is about 9 s plus the ident. Progress shows "Waiting for the radio to restart…" meanwhile, and Cancel
works during the wait. Values are in `btech-family/layout.ts`; the stages (wait start and end, the first startup
bytes in hex, each try's timing and reply) go to the browser console as `[btech-clone]` and into the error's debug
text. A reply that starts with printable ASCII (a real one starts `0x06` or `0x05`) is reported
as "The radio restarted during the read" with the raw bytes in the debug text. A new connection cannot know a
session just ended, so a second read straight after the first may still meet the banner: wait for the radio to finish
starting up.

Wire time for a Read: 256 blocks x about 74 bytes at 9600 baud, roughly 20 s.

## Write

Write was bench-written on the owner's radio (2026-12-02) and shows on production. Restore sends the same frames through the same sender ([backup-restore.md](backup-restore.md)).

| Step           | Detail                                                                                       | CHIRP               |
| -------------- | -------------------------------------------------------------------------------------------- | ------------------- |
| Pre-write read | A full Read (256 blocks) of the radio, then the build is overlaid on it                      | Studio's own choice |
| Ident again    | Magic, 50-byte ident, `WP3094` check, before the first frame                                 | `_upload` l. 519    |
| Frames         | 784 frames, address `0x0000` to `0x30F0` step `0x10`: `06 58 hi lo 10` + 16 bytes (21 bytes) | l. 519-575          |
| ACK            | `0x06`, or one stray byte then `0x06` (the stray byte is noted in the trace)                 | l. 560-575          |
| End            | Nothing is sent after the last ACK. The radio restarts after it, as after a read             |                     |

**The fence.** No frame at or above `0x3100` is ever sent, and none that is misaligned or not 16 bytes. CHIRP
restricts upload below `0x3100` (l. 522); the band block (`0x3D80`), fingerprint (`0x3F70`) and probable factory
calibration live above it. The check runs for the whole plan before the first byte and again for each frame
(`btech-family/writeFence.ts`); a source test pins that `sendBtechWriteFrame` is the only code that builds a write
frame and that every pipe write sits in one of the four senders.

**After the upload.** The upload is a session end too: Check write or Restore later in the same connection waits out the restart.

**Re-ident after the pre-write read.** The pre-write read ends with `0x06`, so the radio restarts; Write waits it
out as above before the second ident.

**No answer to the magic.** Where the [MM9PDY radio type](../kt-wp12-mm9pdy/README.md) is offered, the message says the
radio may be off, the cable out, or the radio not running its stock firmware, and points to that type. Where it is hidden,
as on production, the message is a plain time-out. Studio doesn't try the other protocol.

**Errors.** A refused frame, a refused ident or a failed re-ident says `sent: nothing-sent`. A failure after the
first frame says `sent: may-hold-part` and `retry: rewrite`: Write again.

**Timing.** The upload is 784 frames of 21 bytes plus ACKs, about 18 s at 9600 baud; the pre-write read is about
20 s.
