import type { DigitalChannelMode } from '@core/models/libraryTypes.ts';
import { DIGITAL_CHANNEL_MODES, modeColor, modeLabel } from '../../lib/channelModes.ts';
import classes from './ContactModeChips.module.css';

export interface ContactModeChipsProps {
  /** The modes that are on. */
  value: readonly DigitalChannelMode[];
  onChange: (modes: DigitalChannelMode[]) => void;
  /**
   * Modes that may not be turned off, each with the reason shown beside the chips when the user
   * tries (a channel of that mode calls the contact).
   */
  locked?: Partial<Record<DigitalChannelMode, string>>;
  /** Called with the reason when a locked or last chip is clicked; `null` clears it. */
  onRefused?: (reason: string | null) => void;
}

/**
 * One toggle chip per digital mode: several may be on, and at least one stays on. The chips are
 * `aria-pressed` buttons in a labelled group.
 */
export default function ContactModeChips({
  value,
  onChange,
  locked,
  onRefused,
}: ContactModeChipsProps) {
  function toggle(mode: DigitalChannelMode) {
    const on = value.includes(mode);
    if (on && locked?.[mode]) {
      onRefused?.(locked[mode]!);
      return;
    }
    if (on && value.length === 1) {
      onRefused?.('A contact needs at least one mode.');
      return;
    }
    onRefused?.(null);
    const next = on ? value.filter((m) => m !== mode) : [...value, mode];
    onChange(DIGITAL_CHANNEL_MODES.filter((m) => next.includes(m)));
  }

  return (
    <div className={classes.root} role="group" aria-label="Modes">
      {DIGITAL_CHANNEL_MODES.map((mode) => {
        const on = value.includes(mode);
        return (
          <button
            key={mode}
            type="button"
            className={[classes.chip, on ? classes.on : ''].filter(Boolean).join(' ')}
            style={
              on ? { backgroundColor: modeColor(mode), borderColor: modeColor(mode) } : undefined
            }
            aria-pressed={on}
            onClick={() => toggle(mode)}
          >
            {modeLabel(mode)}
          </button>
        );
      })}
    </div>
  );
}
