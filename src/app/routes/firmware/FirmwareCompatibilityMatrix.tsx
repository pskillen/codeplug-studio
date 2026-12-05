import { useEffect, useState } from 'react';

import type { FirmwareReleaseSummary } from '@core/firmware/releases/types.ts';
import { UV5RMINI_STOCK_BASES } from '@core/radios/baofeng/uv-5r-mini/stockBases.ts';
import type { FirmwareUpdaterDescriptor } from '@integrations/radio-io';

import { listPublishedReleases } from '../../services/firmwareFlash.ts';
import classes from './FirmwareFlasherPage.module.css';

export default function FirmwareCompatibilityMatrix({
  offered,
}: {
  offered: readonly FirmwareUpdaterDescriptor[];
}) {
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

  return (
    <section className={classes.compatibility} aria-labelledby="compatibility-heading">
      <h2 id="compatibility-heading">Firmware compatibility</h2>
      <p className={classes.copy}>
        For the UV-5R Mini, find Hardware and Firmware under MENU → Radio Info. Find the suffix on
        the start-up screen by holding 8 while switching on.
      </p>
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
              const variants = radio.radioId === 'baofeng-uv5rmini' ? UV5RMINI_STOCK_BASES : [null];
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
                return (
                  <tr key={`${radio.radioId}:${variant?.base ?? ''}`}>
                    <th scope="row">{radio.stock.label}</th>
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
