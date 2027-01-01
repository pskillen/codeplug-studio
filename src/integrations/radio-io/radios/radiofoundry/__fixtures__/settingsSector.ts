import {
  CHANNEL_RECORD_SIZE,
  SETTINGS_AREA_ADDRESS,
  SETTINGS_AREA_SIZE,
  channelSlotAddress,
} from '@core/import-export/formats/radiofoundry/layout.ts';
import {
  isChannelTagLive,
  readChannelTagHeaders,
} from '@core/import-export/formats/radiofoundry/channelTags.ts';
import {
  decodeP25UnitIdRecord,
  P25_RADIO_WIDE_KEY,
  RADIOFOUNDRY_KIND_P25,
} from '@core/import-export/formats/radiofoundry/p25.ts';
import {
  crc32,
  firstSettingsEntry,
  readRadioFoundrySettingsArea,
} from '@core/import-export/formats/radiofoundry/settingsArea.ts';
import { encodeRadioFoundrySettingsSector } from '@core/import-export/formats/radiofoundry/settingsAreaWrite.ts';
import { BLOCK_SIZE, EEPROM_IMAGE_END } from '../constants.ts';
import { FakeRadioFoundryRadio, type FakeRadioFoundryOptions } from './fakeRadioFoundryRadio.ts';

export function eepromWithSecretKey0305(): Uint8Array {
  const data = [0x05, 0x03, 0x04, 0x00, 0xde, 0xad, 0xbe, 0xef];
  const sector = new Uint8Array(SETTINGS_AREA_SIZE).fill(0xff);
  const crc = crc32(Uint8Array.from(data));
  sector.set([0x52, 0x46, 0x4b, 0x56, 1, 16, data.length & 0xff, data.length >> 8], 0);
  sector.set([crc & 0xff, (crc >>> 8) & 0xff, (crc >>> 16) & 0xff, (crc >>> 24) & 0xff], 8);
  sector.set(data, 16);
  const eeprom = new Uint8Array(EEPROM_IMAGE_END).fill(0xff);
  eeprom.set(sector, SETTINGS_AREA_ADDRESS);
  return eeprom;
}

/** Where the settings are, and a sector that holds one setting of one byte. */
export function settingsSectorWith(key: number, value: number) {
  const encoded = encodeRadioFoundrySettingsSector([{ key, value: Uint8Array.of(value) }]);
  if (!encoded.ok) throw new Error('settings do not fit');
  return { address: SETTINGS_AREA_ADDRESS, sector: encoded.sector };
}

/** The settings in a radio's memory, as key and bytes. */
export function settingsIn(read: (address: number) => number): [number, number[]][] {
  const sector = Uint8Array.from({ length: SETTINGS_AREA_SIZE }, (_, i) =>
    read(SETTINGS_AREA_ADDRESS + i),
  );
  return readRadioFoundrySettingsArea(sector).entries.map((e) => [e.key, [...e.value]]);
}

/** A fake radio whose 0xE000 block is `sector` (4096 bytes, tail 0xFF if shorter). */
export function radioWithSettingsSector(
  sector: Uint8Array,
  options?: FakeRadioFoundryOptions,
): FakeRadioFoundryRadio {
  const radio = new FakeRadioFoundryRadio(options);
  const block = new Uint8Array(BLOCK_SIZE);
  block.fill(0xff);
  block.set(sector.subarray(0, Math.min(sector.length, SETTINGS_AREA_SIZE)));
  radio.setBlock(SETTINGS_AREA_ADDRESS, block);
  return radio;
}

/** Inspect P25 settings and the matching channel records on a scripted radio after a write. */
export function readScriptedP25Settings(radio: { block(address: number): Uint8Array }) {
  const area = readRadioFoundrySettingsArea(radio.block(SETTINGS_AREA_ADDRESS));
  const tags = readChannelTagHeaders(area);
  const channels = tags
    .filter((tag) => tag.kind === RADIOFOUNDRY_KIND_P25)
    .map((tag) => {
      const { record } = channelSlotAddress(tag.channelNumber);
      const offset = record % BLOCK_SIZE;
      const channel = radio.block(record - offset).subarray(offset, offset + CHANNEL_RECORD_SIZE);
      return {
        channelNumber: tag.channelNumber,
        txAllowed: tag.txAllowed,
        live: isChannelTagLive(tag, channel),
      };
    });
  const unitId = decodeP25UnitIdRecord(firstSettingsEntry(area, P25_RADIO_WIDE_KEY)?.value);
  return { state: area.state, tagCount: tags.length, channels, unitId };
}
