/**
 * Collect directory shadow rows for CPS file export — mirrors Web Serial Write overlap rules.
 */

import {
  cpsDualBankOptionsForBuild,
  shouldIncludeDirectoryRow,
  type DualBankRadioWriteOptions,
} from '@core/domain/digitalIdDirectoryProjection.ts';
import {
  DM32_CPS_DIRECTORY_WARNING,
  OPENGD77_CPS_DIRECTORY_WARNING,
  projectedRowToAssembledDigitalContact,
  type CpsDirectoryProjectionPayload,
} from '@core/domain/cpsDigitalDirectoryProjection.ts';
import { isDm32RadioIoProfileId } from '@core/import-export/formatProfiles.ts';
import { dmrContactDigitalIdSet } from '@core/import-export/dmrContactBanks.ts';
import type { CpsExportOptions } from '@core/import-export/types.ts';
import { digitalIdDatabaseCap } from '@core/import-export/profileExportLimits.ts';
import { BuildCapabilityTrait, traitProfileFor } from '@core/models/traits.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { EgressPath } from '@core/models/egressPath.ts';
import type { AssembledBuild, LibrarySlice } from '@core/services/assemble.ts';
import { assemble } from '@core/services/assemble.ts';
import type { DigitalContact } from '@core/models/library.ts';
import type { AssembledEntity } from '@core/services/assemble.ts';
import { mergeExportOptions } from '@core/import-export/exportSettingsMerge.ts';
import type { DigitalIdDirectoryEntry } from '@core/models/digitalIdDirectory.ts';
import type { ProjectPersistence } from '@integrations/persistence/index.ts';
import { mapDirectoryEntryToRadioDigitalContactDto } from '@integrations/radioid/mapDirectoryEntryToRadioDto.ts';
import { pushGeneralWarning, type ExportWarning } from '@core/import-export/exportWarning.ts';

function hasSeparateDigitalIdList(profileId: string): boolean {
  return (
    traitProfileFor(profileId)?.traits.includes(BuildCapabilityTrait.SeparateDigitalIdList) ?? false
  );
}

/**
 * Anytone (AT-D890) CPS: contacts always go to `DMRTalkGroups.CSV`; the toggles choose the rows of
 * `DMRDigitalContactList.CSV` (the ID database). Directory rows for a build contact's ID skip.
 */
async function collectAnytoneCpsProjection(
  store: ProjectPersistence,
  projectId: string,
  assembled: AssembledBuild,
  egress: EgressPath,
  options: DualBankRadioWriteOptions,
  warnings: ExportWarning[],
  namesOnly: boolean,
): Promise<CpsDirectoryProjectionPayload> {
  const directoryDigitalContacts: AssembledEntity<DigitalContact>[] = [];
  if (options.includeDigitalIdDirectory && !namesOnly) {
    // Only DMR contacts are written (#1438), so only their IDs shadow directory rows.
    const libraryIds = dmrContactDigitalIdSet(assembled.digitalContacts);
    const cap = digitalIdDatabaseCap('anytone', egress.profileId) ?? Infinity;
    let skippedOverlap = 0;
    let truncated = 0;
    await store.iterateDigitalIdDirectory(projectId, (row: DigitalIdDirectoryEntry) => {
      if (!shouldIncludeDirectoryRow(row.digitalId, libraryIds)) {
        if (row.digitalId > 0) skippedOverlap++;
        return;
      }
      if (directoryDigitalContacts.length >= cap) {
        truncated++;
        return;
      }
      const dto = mapDirectoryEntryToRadioDigitalContactDto(row);
      directoryDigitalContacts.push(
        projectedRowToAssembledDigitalContact(
          {
            digitalId: dto.digitalId,
            wireName: dto.wireName,
            callsign: dto.callsign,
            city: dto.city,
            province: dto.province,
            country: dto.country,
            remark: dto.remark,
          },
          projectId,
        ),
      );
    });
    if (skippedOverlap > 0) {
      pushGeneralWarning(
        warnings,
        `Skipped ${skippedOverlap} directory row(s) whose DMR ID already exists on a library digital contact`,
        'Contacts and directories',
      );
    }
    if (truncated > 0) {
      pushGeneralWarning(
        warnings,
        `Directory has more contacts than the AT-D890 ID database allows; only ${cap} export from directory`,
        'Contacts and directories',
      );
    }
  }
  return {
    dualBank: {
      includeLibraryContacts: options.includeLibraryContacts,
      directoryDigitalContacts,
      dm32RadioIds: [],
      includeDm32RadioIdFile: false,
      keepLibraryContactsInAssembly: true,
    },
    warnings,
  };
}

function dualBankCpsDirectoryWarning(egress: EgressPath): string {
  if (egress.formatId === 'dm32' || isDm32RadioIoProfileId(egress.profileId)) {
    return DM32_CPS_DIRECTORY_WARNING;
  }
  return OPENGD77_CPS_DIRECTORY_WARNING;
}

async function collectDualBankCpsProjection(
  _store: ProjectPersistence,
  _projectId: string,
  _library: LibrarySlice,
  egress: EgressPath,
  options: DualBankRadioWriteOptions,
  warnings: ExportWarning[],
): Promise<CpsDirectoryProjectionPayload> {
  if (options.includeDigitalIdDirectory) {
    pushGeneralWarning(warnings, dualBankCpsDirectoryWarning(egress), 'Contacts and directories');
  }
  return {
    dualBank: {
      includeLibraryContacts: options.includeLibraryContacts,
      directoryDigitalContacts: [],
      dm32RadioIds: [],
      includeDm32RadioIdFile: false,
    },
    warnings,
  };
}

export interface EnrichCpsExportOptionsWithDirectoryOptions {
  /**
   * The options are only used to list file names. No CPS file name depends on the directory's
   * rows (the ID database file is always listed), so the rows are not read.
   */
  namesOnly?: boolean;
}

/** Stream directory rows and attach `directoryProjection` to CPS export options. */
export async function enrichCpsExportOptionsWithDirectory(
  store: ProjectPersistence,
  projectId: string,
  build: RadioBuild,
  egress: EgressPath,
  library: LibrarySlice,
  baseOptions: CpsExportOptions,
  enrichOptions: EnrichCpsExportOptionsWithDirectoryOptions = {},
): Promise<CpsExportOptions> {
  const merged = mergeExportOptions(
    build,
    egress.formatId,
    { ...baseOptions, profileId: baseOptions.profileId ?? egress.profileId },
    library,
  );
  const warnings: ExportWarning[] = [];
  let directoryProjection: CpsDirectoryProjectionPayload | undefined;

  if (egress.formatId === 'anytone' && hasSeparateDigitalIdList(egress.profileId)) {
    const dualOptions =
      merged.cpsDualBankDirectory ?? cpsDualBankOptionsForBuild(build.exportSettings);
    const assembled = assemble(build, library, {
      formatId: egress.formatId,
      profileId: egress.profileId,
    });
    directoryProjection = await collectAnytoneCpsProjection(
      store,
      projectId,
      assembled,
      egress,
      dualOptions,
      warnings,
      enrichOptions.namesOnly === true,
    );
  } else if (hasSeparateDigitalIdList(egress.profileId)) {
    const dualOptions =
      merged.cpsDualBankDirectory ?? cpsDualBankOptionsForBuild(build.exportSettings);
    if (dualOptions.includeDigitalIdDirectory || !dualOptions.includeLibraryContacts) {
      directoryProjection = await collectDualBankCpsProjection(
        store,
        projectId,
        library,
        egress,
        dualOptions,
        warnings,
      );
    }
  }

  if (!directoryProjection) {
    return merged;
  }

  return {
    ...merged,
    directoryProjection: {
      ...directoryProjection,
      warnings: [...(directoryProjection.warnings ?? []), ...warnings],
    },
  };
}
