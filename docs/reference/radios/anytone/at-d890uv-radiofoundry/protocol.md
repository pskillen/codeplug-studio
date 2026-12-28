# AT-D890UV (RadioFoundry) — programming cable

Egress `radio-io-at-d890uv-radiofoundry` on `anytone-at-d890uv-radiofoundry`. Write only. Bench-written on 2026-12-21; Write is available on production.

## Not the stock D890

This is the open firmware's unified codeplug over the RadioFoundry fast protocol, not the Anytone CPS protocol the [stock AT-D890UV](../at-d890uv/protocol.md) and the MM9PDY build use. The cable board's model id is `AT-D890UV-RadioFoundry`; the backup code matches the stock ids `AT-D890UV` and `ID890UV` exactly so this id is never read as the stock radio's.

## Transport

USB CDC-ACM **1FC9:0094**, 115200 (ignored by CDC), base **0**, image end **0x1920000**. The radio is a serial device at boot unless "USB network at start" is stored.

## Identity

Connect sends INFO and refuses a physical base other than 0, then VERSION and refuses a `board=` that is not one of `AT-D890UV` or `d890uv` (see [firmware](../../radiofoundry/firmware.md)). A VERSION that is missing still connects.

## Storage

The D890 build keeps the codeplug in a NAND sector journal on bit-banged SPI. Studio's writes to it work on the radio; per-request speed and END/COMMIT timing have not been recorded.

## Bench-written by Studio

Yes, on 2026-12-21, and in regular use since. That confirms the codeplug write only: it does not say that every channel mode or keps have been tried on this radio.

## Related

- [cable write](../../radiofoundry/cable-write.md) · [firmware](../../radiofoundry/firmware.md)
