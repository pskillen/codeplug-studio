import { useState } from 'react';
import { Group, Radio, Stack, Text } from '@mantine/core';
import type { RadioFirmwareChoice } from '@integrations/radio-io/readIntoLibrary.ts';
import { Button } from '../v2/index.ts';

export interface RadioFirmwarePickerProps {
  choice: RadioFirmwareChoice;
  onConfirm: (profileId: string) => void;
  onCancel: () => void;
}

/** Asks which firmware a read could not identify. Shown after the radio session has closed. */
export default function RadioFirmwarePicker({
  choice,
  onConfirm,
  onCancel,
}: RadioFirmwarePickerProps) {
  const [selected, setSelected] = useState<string | null>(choice.recommendedProfileId ?? null);
  return (
    <Stack gap="sm" data-testid="radio-firmware-picker">
      <Text size="sm">{choice.prompt}</Text>
      <Radio.Group value={selected} onChange={setSelected} aria-label="Firmware">
        <Stack gap="xs">
          {choice.options.map((option) => (
            <Radio
              key={option.profileId}
              value={option.profileId}
              label={option.firmwareLabel}
              {...(option.description ? { description: option.description } : {})}
            />
          ))}
        </Stack>
      </Radio.Group>
      <Text size="sm" c="dimmed">
        {selected === null ? 'Choose one to go on. ' : ''}This picks the build&apos;s target.
      </Text>
      <Group justify="flex-end" gap="xs">
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={selected === null}
          onClick={() => {
            if (selected !== null) onConfirm(selected);
          }}
        >
          Use this firmware
        </Button>
      </Group>
    </Stack>
  );
}
