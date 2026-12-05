import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { UV5RMINI_UNOFFICIAL_STOCK_COPIES } from '@core/radios/baofeng/uv-5r-mini/firmware.ts';
import { getFirmwareUpdater } from '@integrations/radio-io';

import { DesignSystemV2Provider } from '../../../components/v2/index.ts';
import { INITIAL_FIRMWARE_WIZARD_STATE } from '../firmwareWizardState.ts';
import { radioCheckSetup } from '../radioCheck.ts';
import { UV5RMINI_STOCK_BASES } from '@core/radios/baofeng/uv-5r-mini/stockBases.ts';
import StockStep, { STOCK_ONE_OF_HEADING, STOCK_PER_VERSION_COPY } from './StockStep.tsx';

const MINI = getFirmwareUpdater('baofeng-uv5rmini')!;

function renderMini(base?: (typeof UV5RMINI_STOCK_BASES)[number]) {
  render(
    <DesignSystemV2Provider>
      <StockStep
        state={
          base
            ? {
                ...INITIAL_FIRMWARE_WIZARD_STATE,
                radioCheck: radioCheckSetup(MINI),
                radioRead: { kind: 'none' },
                radioInfo: {
                  firmware: base.firmware,
                  hardware: base.hardware,
                  suffix: base.suffix,
                },
              }
            : INITIAL_FIRMWARE_WIZARD_STATE
        }
        dispatch={vi.fn()}
        updater={MINI}
      />
    </DesignSystemV2Provider>,
  );
  return screen.getByRole('list', { name: 'Where to get the stock firmware' });
}

describe('StockStep, UV-5R Mini', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(UV5RMINI_STOCK_BASES)(
    'a known $version radio names and links only its pinned stock file',
    (base) => {
      const list = renderMini(base);
      expect(within(list).getAllByRole('listitem')).toHaveLength(2);
      const link = within(list).getByRole('link', { name: base.fileName });
      expect(link).toHaveAttribute('href', base.url);
      expect(list).toHaveTextContent('Unofficial, not run by the vendor');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(screen.getByText(`Drop ${base.fileName}`)).toBeInTheDocument();
      for (const other of UV5RMINI_STOCK_BASES.filter((b) => b.base !== base.base))
        expect(screen.queryByText(other.fileName)).toBeNull();
    },
  );

  it('shows all variants as a data-driven fallback when no base is known', () => {
    const list = renderMini();
    expect(within(list).getAllByRole('listitem')).toHaveLength(
      1 + UV5RMINI_UNOFFICIAL_STOCK_COPIES.copies.length,
    );
    expect(screen.getByText(STOCK_ONE_OF_HEADING)).toBeInTheDocument();
    expect(screen.getByText(STOCK_PER_VERSION_COPY, { exact: false })).toBeInTheDocument();
  });

  it('never fetches a link', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    renderMini();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('StockStep, RT95 head', () => {
  it('marks the unofficial mirror with the generic unofficial line', () => {
    render(
      <DesignSystemV2Provider>
        <StockStep
          state={INITIAL_FIRMWARE_WIZARD_STATE}
          dispatch={vi.fn()}
          updater={getFirmwareUpdater('retevis-rt95-head')!}
        />
      </DesignSystemV2Provider>,
    );
    const list = screen.getByRole('list', { name: 'Where to get the stock firmware' });
    const mirror = within(list)
      .getAllByRole('listitem')
      .find((item) => item.textContent?.includes('47.253.5.16'));
    expect(mirror).toBeDefined();
    expect(mirror).toHaveTextContent(
      'Unofficial, not run by the vendor. Studio checks every file against the pinned hashes before using it.',
    );
    expect(within(mirror!).getByRole('link')).toHaveAttribute(
      'href',
      expect.stringContaining('47.253.5.16'),
    );
  });
});
