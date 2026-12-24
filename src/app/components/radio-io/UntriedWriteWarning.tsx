import { Alert, Group, Text } from '@mantine/core';
import { Checkbox } from '../v2/index.ts';

export interface UntriedWriteWarningProps {
  warning: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

/** Warning and unticked box before a Write or Restore that has never been tried on a radio. */
export default function UntriedWriteWarning({
  warning,
  label,
  checked,
  onChange,
  disabled,
}: UntriedWriteWarningProps) {
  return (
    <Alert color="yellow" my="sm" data-testid="untried-write-warning">
      <Text size="sm" mb="xs">
        {warning}
      </Text>
      <label>
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <Checkbox checked={checked} onCheckedChange={onChange} disabled={disabled} />
          <Text size="sm">{label}</Text>
        </Group>
      </label>
    </Alert>
  );
}
