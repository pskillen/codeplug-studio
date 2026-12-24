import { Group, Stack, Text } from '@mantine/core';
import { Button, Checkbox } from '../v2/index.ts';

export interface StockFirmwareConfirmProps {
  label: string;
  note: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** The button shown once ticked, e.g. "Write again". */
  retryLabel: string;
  onRetry: () => void;
}

/** The unticked box that lets the operator confirm past a link's one confirmable write refusal. */
export default function StockFirmwareConfirm({
  label,
  note,
  checked,
  onChange,
  retryLabel,
  onRetry,
}: StockFirmwareConfirmProps) {
  return (
    <Stack gap="xs" mt="sm" align="flex-start" data-testid="stock-firmware-confirm">
      <label>
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <Checkbox checked={checked} onCheckedChange={onChange} />
          <Text size="sm">{label}</Text>
        </Group>
      </label>
      <Text size="sm">{note}</Text>
      {checked ? (
        <Button variant="primary" size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </Stack>
  );
}
