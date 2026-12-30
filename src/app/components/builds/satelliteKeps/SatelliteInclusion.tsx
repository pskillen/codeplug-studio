import { useId } from 'react';
import { buildChoice } from '@core/domain/satellite/spacecraftEdit.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import styles from './SatelliteChoices.module.css';

export function SatelliteInclusion({
  build,
  id,
  label,
  enabled,
  disabled,
  onChange,
}: {
  build: RadioBuild;
  id: string;
  label: string;
  enabled: boolean;
  disabled: boolean;
  onChange: (value: ReturnType<typeof buildChoice>) => void;
}) {
  const group = useId();
  const current = buildChoice(build, id);
  return (
    <div role="radiogroup" aria-label={label + ' on ' + build.name} className={styles.segments}>
      {(['exclude', 'inherit', 'include'] as const).map((value) => (
        <label key={value}>
          <input
            type="radio"
            name={group}
            value={value}
            checked={value === current}
            disabled={disabled}
            onChange={() => onChange(value)}
          />
          <span>
            {value === 'inherit'
              ? 'Default ' + (enabled ? 'on' : 'off')
              : value === 'include'
                ? 'Include'
                : 'Exclude'}
          </span>
        </label>
      ))}
    </div>
  );
}
