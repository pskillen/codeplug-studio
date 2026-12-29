import { Modal, Stack } from '@mantine/core';
import type { RadioBuild } from '@core/models/formatBuild.ts';
import type { FormatId } from '@core/import-export/types.ts';
import type { CpsAppExportOptions } from '../../services/buildCpsExportService.ts';
import { useBuildCpsExportPreview } from '../../hooks/useBuildCpsExportPreview.ts';
import CpsCsvPreview from './CpsCsvPreview.tsx';
import { WarningsList } from '../egress/index.ts';

export interface CpsCsvPreviewModalProps {
  opened: boolean;
  onClose: () => void;
  build: RadioBuild;
  formatId: FormatId;
  profileId: string;
  exportOptions: CpsAppExportOptions;
}

export default function CpsCsvPreviewModal({
  opened,
  onClose,
  build,
  formatId,
  profileId,
  exportOptions,
}: CpsCsvPreviewModalProps) {
  const { fileNames, tablesByFile, textByFile, channelSettings, warnings, loading, error } =
    useBuildCpsExportPreview({
      build,
      formatId,
      profileId,
      exportOptions,
      enabled: opened,
    });

  return (
    <Modal opened={opened} onClose={onClose} title="CSV preview" size="90%" centered>
      <Stack gap="md">
        {!loading && !error && (
          <WarningsList channelSettings={channelSettings} warnings={warnings} mode="full" />
        )}
        <CpsCsvPreview
          fileNames={fileNames}
          tablesByFile={tablesByFile}
          textByFile={textByFile}
          loading={loading}
          error={error}
        />
      </Stack>
    </Modal>
  );
}
