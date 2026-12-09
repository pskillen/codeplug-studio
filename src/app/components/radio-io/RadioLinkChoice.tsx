import { Stack, Text } from '@mantine/core';
import { FormField, SegmentedControl } from '../v2/index.ts';
import type { RadioLinkKind } from '../../services/radioIoSession.ts';
import type { RadioLinkChoiceState } from './useRadioLinkChoice.ts';

export interface RadioLinkChoiceProps {
  /** State from {@link useRadioLinkChoice}. */
  choice: RadioLinkChoiceState;
  disabled?: boolean;
  /** Shown under Bluetooth after the spec's hint (a link's `readNote`, when it has one). */
  children?: React.ReactNode;
}

/** "Connect with: Cable | Bluetooth". Renders nothing when the radio has no Bluetooth link to offer. */
export default function RadioLinkChoice({ choice, disabled, children }: RadioLinkChoiceProps) {
  if (!choice.visible) return null;
  const reasons = [
    !choice.cable.enabled ? choice.cable.reason : undefined,
    !choice.bluetooth.enabled ? choice.bluetooth.reason : undefined,
  ].filter((r): r is string => Boolean(r));
  return (
    <Stack gap="xs" data-testid="radio-link-choice">
      <FormField label="Connect with">
        <SegmentedControl<RadioLinkKind>
          size="sm"
          aria-label="Connect with"
          value={choice.link}
          onChange={choice.setLink}
          disabled={disabled}
          options={[
            { value: 'serial', label: 'Cable', disabled: !choice.cable.enabled },
            { value: 'ble', label: 'Bluetooth', disabled: !choice.bluetooth.enabled },
          ]}
        />
      </FormField>
      {reasons.map((r) => (
        <Text key={r} size="sm" c="dimmed" data-testid="radio-link-reason">
          {r}
        </Text>
      ))}
      {choice.link === 'ble' ? (
        <>
          {choice.hints.map((hint) => (
            <Text key={hint} size="sm" data-testid="radio-link-hint">
              {hint}
            </Text>
          ))}
          <Text size="sm">Keep this screen on and the radio close until it finishes.</Text>
          {children}
        </>
      ) : null}
    </Stack>
  );
}
