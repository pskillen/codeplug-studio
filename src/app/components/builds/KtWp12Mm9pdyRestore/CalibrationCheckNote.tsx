/** How a KT-WP12 MM9PDY's calibration check stands, as the radio last said. */
import { Alert } from '@mantine/core';
import type { CalibrationCheck } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/calibrationCheck.ts';
import { calibrationCheckText } from '../../../services/ktWp12Mm9pdyCalibrationText.ts';

export default function CalibrationCheckNote({ check }: { check: CalibrationCheck }) {
  return (
    <Alert
      color={check.state === 'good' ? 'green' : 'orange'}
      title={`Calibration check: ${check.label}`}
      data-testid="kt-wp12-mm9pdy-calibration-check"
    >
      {calibrationCheckText(check)}
    </Alert>
  );
}
