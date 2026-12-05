import { useEffect, useId, useState } from 'react';

import type { FirmwareReleaseSummary } from '@core/firmware/releases/types.ts';
import type { FirmwareUpdaterDescriptor } from '@integrations/radio-io';

import { Pill } from '../../components/v2/index.ts';
import { listPublishedReleases } from '../../services/firmwareFlash.ts';
import classes from './FirmwareFlasherPage.module.css';

/**
 * Which radios and stock versions have a published release, from the release index only (no patch is downloaded).
 * Shown on the wizard's first step for every offered radio, and again on "Your radio" for the chosen radio alone, where
 * the row for the radio in hand is marked once the radio is read or its Radio Info lines are answered.
 */
export default function FirmwareCompatibilityMatrix({
  offered,
  chosen = false,
  yourBase,
}: {
  offered: readonly FirmwareUpdaterDescriptor[];
  /** On "Your radio": `offered` is the chosen radio alone, and the table asks whether the radio in hand is supported. */
  chosen?: boolean;
  /** The stock base the radio in hand runs, once known: its row is marked "Your radio". */
  yourBase?: string;
}) {
  const headingId = useId();
  const [availability, setAvailability] = useState<
    readonly (readonly FirmwareReleaseSummary[])[] | 'error' | null
  >(null);

  useEffect(() => {
    let active = true;
    Promise.all(offered.map((radio) => listPublishedReleases(radio.radioId, false))).then(
      (lists) => {
        if (active) setAvailability(lists);
      },
      () => {
        if (active) setAvailability('error');
      },
    );
    return () => {
      active = false;
    };
  }, [offered]);

  const single = chosen ? offered[0] : null;
  const helps = [...new Set(offered.flatMap((r) => r.stock.compatibility?.help ?? []))];

  return (
    <section className={classes.compatibility} aria-labelledby={headingId}>
      <h2 id={headingId}>
        {single ? `Is your ${single.stock.label} supported?` : 'Firmware compatibility'}
      </h2>
      {helps.map((help) => (
        <p key={help} className={classes.copy}>
          {single ? help : `For the ${labelFor(offered, help)}: ${lowerFirst(help)}`}
        </p>
      ))}
      <div
        className={classes.tableScroll}
        tabIndex={0}
        role="region"
        aria-label="Firmware compatibility table"
      >
        <table className={classes.compatibilityTable}>
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Suffix</th>
              <th scope="col">Hardware</th>
              <th scope="col">Original firmware</th>
              <th scope="col">Supported</th>
            </tr>
          </thead>
          <tbody>
            {offered.flatMap((radio, index) => {
              const variants = radio.stock.compatibility?.rows ?? [null];
              return variants.map((variant) => {
                const releases = Array.isArray(availability) ? availability[index] : undefined;
                const release = releases?.find(
                  (item: FirmwareReleaseSummary) =>
                    item.radioId === radio.radioId &&
                    (variant === null || item.release?.base === variant.base),
                );
                const status =
                  availability === 'error'
                    ? 'Availability unavailable'
                    : availability === null
                      ? 'Loading…'
                      : (release?.label ?? 'Not yet');
                const yours =
                  variant !== null && yourBase !== undefined && variant.base === yourBase;
                return (
                  <tr
                    key={`${radio.radioId}:${variant?.base ?? ''}`}
                    className={yours ? classes.compatibilityYours : undefined}
                    aria-current={yours ? 'true' : undefined}
                  >
                    <th scope="row">
                      {radio.stock.label}
                      {yours ? (
                        <>
                          {' '}
                          <Pill tone="accent">Your radio</Pill>
                        </>
                      ) : null}
                    </th>
                    <td>{variant?.suffix}</td>
                    <td>{variant?.hardware}</td>
                    <td>{variant?.firmware ?? radio.stock.version}</td>
                    <td>{status}</td>
                  </tr>
                );
              });
            })}
          </tbody>
        </table>
      </div>
      {availability === 'error' ? (
        <p role="alert" className={classes.copy}>
          Could not load firmware availability. Please try again later.
        </p>
      ) : null}
    </section>
  );
}

/** The labels of the offered radios that share `help`. */
function labelFor(offered: readonly FirmwareUpdaterDescriptor[], help: string): string {
  return offered
    .filter((r) => r.stock.compatibility?.help === help)
    .map((r) => r.stock.label)
    .join(' and ');
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}
