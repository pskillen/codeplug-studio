/**
 * RadioFoundry Connect pre-flight: firmware row and STORAGE INFO before the pre-write read.
 */

import { pushGeneralInfoWarning, type ExportWarning } from '@core/import-export/exportWarning.ts';
import { summariseRadioFoundryBuild } from '@core/radios/radiofoundry/firmware.ts';
import { adviseRadioError, RadioInterlockError } from '../../kit/errors.ts';
import type { RadioPreflightResult, RadioPreflightRow, RadioSession } from '../../types.ts';
import {
  isRadioFoundryCableRadio,
  RF_STORAGE_NO_MAP,
  RF_STORAGE_NOT_READY,
  RF_STORAGE_NOT_STARTED,
  RF_STORAGE_FOREIGN_INTERLOCK,
  STORAGE_FOREIGN_REFUSAL,
  type RadioFoundryStorageInfoReply,
} from './protocol.ts';
import type { RadioFoundryStorageRegion } from './storageInfo.ts';
import { RADIOFOUNDRY_M17_CONTACTS_FEATURE } from '@core/import-export/formats/radiofoundry/contactRecords.ts';
import { radioFoundryM17ContactsLeftOutNote } from './writeSource.ts';
import { RADIOFOUNDRY_NXDN_FEATURE } from '@core/import-export/formats/radiofoundry/nxdn.ts';
import { RADIOFOUNDRY_P25_FEATURE } from '@core/import-export/formats/radiofoundry/p25.ts';
import { RADIOFOUNDRY_YSF_FEATURE } from '@core/import-export/formats/radiofoundry/ysf.ts';

function regionName(region: RadioFoundryStorageRegion): string {
  switch (region) {
    case 'none':
      return 'none';
    case 'ours':
      return 'ours';
    case 'foreign':
      return 'foreign';
    default:
      return 'unknown';
  }
}

function storageDebugLines(
  boardLabel: string,
  reply: RadioFoundryStorageInfoReply,
  firmwareLine: string,
): string[] {
  const buildLine = firmwareLine;
  if (reply.kind === 'no-map') {
    return [
      'op: STORAGE INFO (read-only)',
      'STORAGE INFO: status 4 (no map)',
      `board: ${boardLabel}`,
      buildLine,
    ];
  }
  if (reply.kind === 'unknown-command') {
    return [
      'op: STORAGE INFO (read-only)',
      'STORAGE INFO: status 1 (unknown command)',
      `board: ${boardLabel}`,
      buildLine,
    ];
  }
  if (reply.kind === 'no-reply') {
    return [
      'op: STORAGE INFO (read-only)',
      'STORAGE INFO: no reply',
      `board: ${boardLabel}`,
      buildLine,
    ];
  }
  const { info } = reply;
  return [
    'op: STORAGE INFO (read-only)',
    `STORAGE INFO: region ${regionName(info.region)}, claim pending ${info.claimPending ? 'yes' : 'no'}`,
    `board: ${boardLabel}`,
    buildLine,
  ];
}

export const RADIOFOUNDRY_M17_PARKED_NOTE =
  "This radio's build doesn't run M17: its M17 channels will be parked (they tune but stay silent).";

function m17Preflight(
  features: readonly string[] | undefined,
  includesM17: boolean,
): { row?: RadioPreflightRow; findings: ExportWarning[] } {
  if (!includesM17) return { findings: [] };
  if (features?.includes('M17')) {
    return { row: { label: 'M17', value: 'runs', status: 'ok' }, findings: [] };
  }
  const findings: ExportWarning[] = [];
  pushGeneralInfoWarning(findings, RADIOFOUNDRY_M17_PARKED_NOTE, 'Firmware compatibility');
  return {
    row: { label: 'M17', value: 'not in this build', status: 'warn' },
    findings,
  };
}

export const RADIOFOUNDRY_NXDN_PARKED_NOTE =
  "This radio's build doesn't run NXDN: its NXDN channels will be parked (they tune but stay silent).";

function nxdnPreflight(
  features: readonly string[] | undefined,
  includesNxdn: boolean,
): { row?: RadioPreflightRow; findings: ExportWarning[] } {
  if (!includesNxdn) return { findings: [] };
  if (features?.includes(RADIOFOUNDRY_NXDN_FEATURE)) {
    return { row: { label: 'NXDN', value: 'runs', status: 'ok' }, findings: [] };
  }
  const findings: ExportWarning[] = [];
  pushGeneralInfoWarning(findings, RADIOFOUNDRY_NXDN_PARKED_NOTE, 'Firmware compatibility');
  return { row: { label: 'NXDN', value: 'not in this build', status: 'warn' }, findings };
}

export const RADIOFOUNDRY_P25_PARKED_NOTE =
  "This radio's build doesn't run P25: its P25 channels will be parked (they tune but stay silent).";

function p25Preflight(
  features: readonly string[] | undefined,
  includesP25: boolean,
): { row?: RadioPreflightRow; findings: ExportWarning[] } {
  if (!includesP25) return { findings: [] };
  if (features?.includes(RADIOFOUNDRY_P25_FEATURE)) {
    return { row: { label: 'P25', value: 'runs', status: 'ok' }, findings: [] };
  }
  const findings: ExportWarning[] = [];
  pushGeneralInfoWarning(findings, RADIOFOUNDRY_P25_PARKED_NOTE, 'Firmware compatibility');
  return { row: { label: 'P25', value: 'not in this build', status: 'warn' }, findings };
}

/** VERSION `features=` of a build that reads the dPMR channel layout Studio writes. */
const RADIOFOUNDRY_DPMR_FEATURE = 'DPMR_ADDR';
/** What our earlier dPMR builds listed. Another project's dPMR, with a layout of its own, uses the same name. */
const RADIOFOUNDRY_DPMR_OLD_FEATURE = 'DPMR';

export const RADIOFOUNDRY_DPMR_OLD_NOTE =
  "This firmware is from before dPMR support had its own name. If it's one of our RadioFoundry builds, dPMR channels work. Another project's dPMR firmware may read them wrongly.";

export const RADIOFOUNDRY_DPMR_PARKED_NOTE =
  "This radio's build doesn't run dPMR: its dPMR channels will be parked (they tune but stay silent).";

function dpmrPreflight(
  features: readonly string[] | undefined,
  includesDpmr: boolean,
): { row?: RadioPreflightRow; findings: ExportWarning[] } {
  if (!includesDpmr) return { findings: [] };
  if (features?.includes(RADIOFOUNDRY_DPMR_FEATURE)) {
    return { row: { label: 'dPMR', value: 'runs', status: 'ok' }, findings: [] };
  }
  const findings: ExportWarning[] = [];
  if (features?.includes(RADIOFOUNDRY_DPMR_OLD_FEATURE)) {
    pushGeneralInfoWarning(findings, RADIOFOUNDRY_DPMR_OLD_NOTE, 'Firmware compatibility');
    return { row: { label: 'dPMR', value: 'runs, older marker', status: 'ok' }, findings };
  }
  pushGeneralInfoWarning(findings, RADIOFOUNDRY_DPMR_PARKED_NOTE, 'Firmware compatibility');
  return { row: { label: 'dPMR', value: 'not in this build', status: 'warn' }, findings };
}

export const RADIOFOUNDRY_YSF_PARKED_NOTE =
  "This radio's build doesn't run YSF: its YSF channels will be parked (they tune but stay silent).";

function ysfPreflight(
  features: readonly string[] | undefined,
  includesYsf: boolean,
): { row?: RadioPreflightRow; findings: ExportWarning[] } {
  if (!includesYsf) return { findings: [] };
  if (features?.includes(RADIOFOUNDRY_YSF_FEATURE)) {
    return { row: { label: 'YSF', value: 'runs', status: 'ok' }, findings: [] };
  }
  const findings: ExportWarning[] = [];
  pushGeneralInfoWarning(findings, RADIOFOUNDRY_YSF_PARKED_NOTE, 'Firmware compatibility');
  return { row: { label: 'YSF', value: 'not in this build', status: 'warn' }, findings };
}

function m17ContactsPreflight(
  features: readonly string[] | undefined,
  count: number,
): { row?: RadioPreflightRow; findings: ExportWarning[] } {
  if (count <= 0) return { findings: [] };
  if (features?.includes(RADIOFOUNDRY_M17_CONTACTS_FEATURE)) {
    return {
      row: { label: 'M17 contacts', value: `${count} to write`, status: 'ok' },
      findings: [],
    };
  }
  const findings: ExportWarning[] = [];
  pushGeneralInfoWarning(
    findings,
    radioFoundryM17ContactsLeftOutNote(count),
    'Contacts and directories',
  );
  return {
    row: { label: 'M17 contacts', value: 'not in this build: left out', status: 'warn' },
    findings,
  };
}

function refusalForStorage(
  reply: RadioFoundryStorageInfoReply,
  storageReadyFlagClear: boolean,
): { message: string; storageLabel: string; interlockKey?: string } {
  if (reply.kind === 'info') {
    if (reply.info.region === 'foreign') {
      return {
        message: STORAGE_FOREIGN_REFUSAL,
        storageLabel: 'foreign',
        interlockKey: RF_STORAGE_FOREIGN_INTERLOCK,
      };
    }
    if (reply.info.region === 'none') {
      return { message: RF_STORAGE_NOT_STARTED, storageLabel: 'did not start' };
    }
    if (reply.info.region === 'ours' && storageReadyFlagClear) {
      return { message: RF_STORAGE_NOT_READY, storageLabel: 'not ready' };
    }
  }
  if (reply.kind === 'no-map') {
    return { message: RF_STORAGE_NO_MAP, storageLabel: 'no flash map' };
  }
  return { message: RF_STORAGE_NOT_READY, storageLabel: 'not ready' };
}

export async function radioFoundryWritePreflight(
  session: RadioSession,
  ctx: {
    signal?: AbortSignal;
    includesM17?: boolean;
    includesNxdn?: boolean;
    includesP25?: boolean;
    includesDpmr?: boolean;
    includesYsf?: boolean;
    m17ContactCount?: number;
  },
): Promise<RadioPreflightResult> {
  const radio = session.radio;
  if (!isRadioFoundryCableRadio(radio)) {
    return { identity: { model: session.descriptor.label }, rows: [] };
  }
  const version = radio.firmwareVersion();
  const summary = summariseRadioFoundryBuild(version);
  const firmwareLabel = summary.label === 'not reported' ? 'not reported' : summary.label;
  const identity = {
    model: radio.board.label,
    firmware: firmwareLabel === 'not reported' ? undefined : firmwareLabel,
    ...(summary.notes.length > 0 ? { firmwareNotes: summary.notes } : {}),
  };
  const m17 = m17Preflight(version?.features, ctx.includesM17 === true);
  const nxdn = nxdnPreflight(version?.features, ctx.includesNxdn === true);
  const p25 = p25Preflight(version?.features, ctx.includesP25 === true);
  const dpmr = dpmrPreflight(version?.features, ctx.includesDpmr === true);
  const ysf = ysfPreflight(version?.features, ctx.includesYsf === true);
  const m17Contacts = m17ContactsPreflight(version?.features, ctx.m17ContactCount ?? 0);
  const rows = [
    { label: 'Model', value: radio.board.label, status: 'ok' as const },
    {
      label: 'Firmware',
      value: firmwareLabel,
      status: firmwareLabel === 'not reported' ? ('warn' as const) : ('ok' as const),
    },
    ...(m17.row ? [m17.row] : []),
    ...(nxdn.row ? [nxdn.row] : []),
    ...(p25.row ? [p25.row] : []),
    ...(dpmr.row ? [dpmr.row] : []),
    ...(ysf.row ? [ysf.row] : []),
    ...(m17Contacts.row ? [m17Contacts.row] : []),
  ];
  const allFindings = [
    ...m17.findings,
    ...nxdn.findings,
    ...p25.findings,
    ...dpmr.findings,
    ...ysf.findings,
    ...m17Contacts.findings,
  ];
  const findings = allFindings.length > 0 ? allFindings : undefined;
  const writable = radio.storageWritable();
  if (writable === true) {
    return {
      identity,
      rows: [...rows, { label: 'Storage', value: 'writable', status: 'ok' as const }],
      ...(findings ? { findings } : {}),
    };
  }
  const reply = await radio.readStorageInfo(ctx.signal);
  const { message, storageLabel, interlockKey } = refusalForStorage(reply, writable === false);
  const err = adviseRadioError(new RadioInterlockError(message, interlockKey), {
    retry: 'none',
    sent: 'nothing-sent',
  });
  err.debugText = storageDebugLines(
    radio.board.label,
    reply,
    version ? `firmware: ${summary.label}` : 'firmware: not reported',
  ).join('\n');
  return {
    identity,
    rows: [...rows, { label: 'Storage', value: storageLabel, status: 'bad' as const }],
    refusal: err,
    ...(findings ? { findings } : {}),
  };
}
