import { parseRadioFoundryCodeplug } from '@core/import-export/formats/radiofoundry/parse.ts';

/** Channel names a RadioFoundry codeplug image holds, in slot order. */
export function radioFoundryFileChannelNames(bytes: Uint8Array): string[] {
  return parseRadioFoundryCodeplug(bytes, 'p').channels.map((channel) => channel.name);
}
