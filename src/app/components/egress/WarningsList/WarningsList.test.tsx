import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import { pushKepsExcludedWarning } from '@core/import-export/exportWarning.ts';
import WarningsList from './WarningsList.tsx';

function wrap(ui: ReactElement) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

function cleanShorten(i: number): ExportWarning {
  return {
    kind: 'wire_name',
    severity: 'info',
    remediation: 'shortened',
    entityKind: 'Channel',
    original: `Name ${i}`,
    exported: `N${i}`,
    limit: 16,
  };
}

function unlinked(message: string): ExportWarning {
  return { kind: 'unlinked', severity: 'problem', message };
}

function shortened(params: {
  entityKind: string;
  original: string;
  exported: string;
  limit?: number;
  profileLabel?: string;
}): ExportWarning {
  return {
    kind: 'wire_name',
    severity: 'info',
    remediation: 'shortened',
    limit: 16,
    profileLabel: 'Anytone AT-D890UV',
    ...params,
  };
}

function stillTooLong(params: {
  entityKind: string;
  original: string;
  exported: string;
  limit?: number;
  profileLabel?: string;
}): ExportWarning {
  return {
    kind: 'wire_name',
    severity: 'problem',
    remediation: 'truncated',
    limit: 16,
    profileLabel: 'Anytone AT-D890UV',
    ...params,
  };
}

describe('WarningsList', () => {
  it('full shows problems open with counts and folds clean shortens behind one line', () => {
    const warnings: ExportWarning[] = [
      {
        kind: 'wire_name',
        severity: 'problem',
        remediation: 'truncated',
        entityKind: 'Channel',
        original: 'Long',
        exported: 'Lon',
        limit: 16,
      },
      cleanShorten(1),
      cleanShorten(2),
    ];
    wrap(<WarningsList warnings={warnings} mode="full" />);
    expect(screen.getByText('Check before export')).toBeTruthy();
    expect(screen.getByText('2 names shortened')).toBeTruthy();
    fireEvent.click(screen.getByText('2 names shortened'));
    expect(screen.getByText('Channel names shortened (2)')).toBeTruthy();
  });

  it('problems mode renders nothing when there are only notes', () => {
    wrap(<WarningsList warnings={[cleanShorten(1)]} mode="problems" testId="problems-only" />);
    expect(screen.queryByTestId('problems-only')).toBeNull();
  });

  it('chip mode counts problems and notes', () => {
    wrap(
      <WarningsList
        warnings={[
          {
            kind: 'wire_name',
            severity: 'problem',
            remediation: 'truncated',
            entityKind: 'Channel',
            original: 'A',
            exported: 'B',
            limit: 16,
          },
          cleanShorten(1),
        ]}
        mode="chip"
      />,
    );
    expect(screen.getByText('1 problem · 1 detail')).toBeTruthy();
  });

  it('recap folds everything under one line', () => {
    wrap(<WarningsList warnings={[cleanShorten(1)]} mode="recap" />);
    expect(screen.getByText('No problems · 1 detail')).toBeTruthy();
    expect(screen.getByText('Details')).toBeTruthy();
  });

  it('a channel with an entityId shows callsign then name on the original side', () => {
    const warnings: ExportWarning[] = [
      {
        kind: 'wire_name',
        severity: 'info',
        remediation: 'shortened',
        entityKind: 'Channel',
        original: 'Wire Only',
        exported: 'Short',
        limit: 16,
        entityId: 'ch-1',
      },
    ];
    wrap(
      <WarningsList warnings={warnings} mode="full" channelLabel={() => 'GB3XX — Glasgow North'} />,
    );
    fireEvent.click(screen.getByText('1 name shortened'));
    expect(screen.getByText(/GB3XX — Glasgow North/)).toBeTruthy();
  });

  it('folds unlinked problems in the yellow alert and clean shortens in the info section', () => {
    const warnings: ExportWarning[] = [
      unlinked('Including 19 channel(s) not linked to a zone'),
      unlinked('Including 7 talk group(s) not referenced by a channel'),
      shortened({
        entityKind: 'Channel',
        original: 'Aberdeen Approach',
        exported: 'Aber Approach',
      }),
      shortened({
        entityKind: 'Channel',
        original: 'Edinburgh Approach',
        exported: 'Edinb Approach',
      }),
      shortened({
        entityKind: 'Talk group',
        original: 'Australia, New Zealand',
        exported: 'Aus+NZ',
      }),
    ];
    wrap(<WarningsList warnings={warnings} mode="full" />);

    expect(screen.getByText('Check before export')).toBeTruthy();
    const unlinkedControl = screen.getByRole('button', { name: /Export unlinked items \(2\)/ });
    expect(unlinkedControl).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('warnings-list-notes')).toBeInTheDocument();
    fireEvent.click(screen.getByText('3 names shortened'));
    expect(screen.getByText(/"Aberdeen Approach" → "Aber Approach"/)).toBeTruthy();
  });

  it('renders clean shortens as info only — no Check before export alert', () => {
    wrap(
      <WarningsList
        warnings={[
          shortened({
            entityKind: 'Channel',
            original: 'Aberdeen Approach',
            exported: 'Aber Approach',
          }),
          shortened({
            entityKind: 'Channel',
            original: 'Edinburgh Approach',
            exported: 'Edinb Approach',
          }),
        ]}
        mode="full"
      />,
    );

    expect(screen.queryByText('Check before export')).toBeNull();
    expect(screen.getByTestId('warnings-list-notes')).toBeTruthy();
    fireEvent.click(screen.getByText('2 names shortened'));
    expect(screen.getByText(/"Aberdeen Approach" → "Aber Approach"/)).toBeTruthy();
  });

  it('renders both sections when clean and still-too-long shortens mix', () => {
    wrap(
      <WarningsList
        warnings={[
          shortened({
            entityKind: 'Channel',
            original: 'Aberdeen Approach',
            exported: 'Aber Approach',
          }),
          stillTooLong({
            entityKind: 'Channel',
            original: 'This Name Remains Far Too Long After Shortening',
            exported: 'StillTooLongNameX',
          }),
        ]}
        mode="full"
      />,
    );

    expect(screen.getByText('Check before export')).toBeTruthy();
    expect(screen.getByTestId('warnings-list-notes')).toBeTruthy();
    const problemChannels = screen.getByRole('button', { name: /Channel names shortened \(1\)/ });
    fireEvent.click(problemChannels);
    expect(screen.getByText(/still too long/)).toBeTruthy();
    fireEvent.click(screen.getByText('1 name shortened'));
    expect(screen.getByText(/"Aberdeen Approach" → "Aber Approach"/)).toBeTruthy();
  });

  it('keeps non-group general warnings visible without an accordion', () => {
    wrap(
      <WarningsList
        warnings={[
          {
            kind: 'general',
            severity: 'problem',
            message: 'Build exceeded profile channel cap',
          },
        ]}
        mode="full"
      />,
    );

    expect(screen.getByText('Check before export')).toBeTruthy();
    expect(screen.getByText('Build exceeded profile channel cap')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('warnings-list-notes')).toBeNull();
  });

  it('expands unlinked problem groups in full mode', () => {
    const warnings: ExportWarning[] = [
      {
        kind: 'unlinked',
        severity: 'problem',
        message: 'Including 19 channel(s) not linked to a zone',
      },
    ];
    wrap(<WarningsList warnings={warnings} mode="full" />);
    const unlinked = screen.getByRole('button', { name: /Export unlinked items \(1\)/ });
    expect(unlinked).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(unlinked);
    expect(unlinked).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Including 19 channel\(s\)/)).toBeInTheDocument();
  });

  it('expands unlinked items on click', () => {
    wrap(
      <WarningsList
        warnings={[
          unlinked('Including 19 channel(s) not linked to a zone'),
          unlinked('Including 22304 digital contact(s) not referenced by a channel'),
        ]}
        mode="full"
      />,
    );

    const unlinkedControl = screen.getByRole('button', { name: /Export unlinked items \(2\)/ });
    expect(unlinkedControl).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(unlinkedControl);
    expect(unlinkedControl).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Including 19 channel\(s\)/)).toBeInTheDocument();
    expect(screen.getByText(/Including 22304 digital contact\(s\)/)).toBeInTheDocument();
  });

  it('keps_excluded is a folded note', () => {
    const warnings: ExportWarning[] = [];
    pushKepsExcludedWarning(warnings, {
      satelliteId: 'AO-91',
      transmitterId: null,
      reason: 'wrong mode',
    });
    wrap(<WarningsList warnings={warnings} mode="full" />);
    expect(screen.getByText('1 detail')).toBeTruthy();
    fireEvent.click(screen.getByText('1 detail'));
    expect(screen.getByText('Skipped AO-91: wrong mode')).toBeTruthy();
  });
});

describe('WarningsList problems mode shows every problem (G55)', () => {
  const problems: ExportWarning[] = [
    {
      kind: 'wire_name',
      severity: 'problem',
      remediation: 'shortened',
      entityKind: 'Channel',
      original: 'ABCDEFGHIJKLMNOPQ',
      exported: 'ABCDEFGHIJKLMNOP',
      limit: 16,
    },
    {
      kind: 'wire_name',
      severity: 'problem',
      remediation: 'disambiguated',
      entityKind: 'Zone',
      original: 'Home',
      exported: 'Home2',
      limit: 16,
    },
    {
      kind: 'member_cap',
      severity: 'problem',
      capKind: 'zone-expanded-cap',
      label: 'Big zone',
      count: 300,
      cap: 250,
    },
    { kind: 'unlinked', severity: 'problem', message: 'Orphan included.' },
    { kind: 'general', severity: 'problem', message: 'A general problem.' },
    { kind: 'zone_order', severity: 'problem', zoneName: 'Zed' },
    { kind: 'zone_scan_set', severity: 'problem', issue: 'too-few', zoneName: 'Tiny', count: 1 },
    {
      kind: 'zone_scan_set',
      severity: 'problem',
      issue: 'firmware-too-old',
      reason: 'Firmware is old.',
    },
    {
      kind: 'zone_scan_set',
      severity: 'problem',
      issue: 'room-exceeded',
      limit: 10,
      needed: 12,
      unit: 'sets',
      consequence: 'Some are dropped.',
    },
  ];

  it.each(problems.map((w, i) => [`${w.kind} #${i}`, w] as const))(
    'renders something for %s',
    (_name, warning) => {
      wrap(<WarningsList warnings={[warning]} mode="problems" />);
      const list = screen.getByTestId('warnings-list');
      expect(list.textContent?.trim().length ?? 0).toBeGreaterThan(0);
    },
  );
});

describe('build defaults in place', () => {
  const note: ExportWarning = {
    kind: 'build_default',
    source: 'build',
    changed: [],
    severity: 'info',
    field: 'transmit',
    buildValue: 'Allow TX',
    libraryValue: 'RX only',
    changedCount: 3,
    kept: [{ channelId: 'a', label: 'GB3XX — Repeater', value: 'RX only' }],
  };

  it('shows them open and leaves them out of the folded notes', () => {
    wrap(<WarningsList warnings={[note, cleanShorten(1)]} mode="full" />);
    const block = screen.getByTestId('warnings-list-build');
    expect(block).toHaveTextContent('3 channels use Allow TX in this build');
    expect(block).toHaveTextContent('The library default is RX only.');
    expect(block).toHaveTextContent('GB3XX — Repeater');
    expect(screen.getByText('1 name shortened')).toBeInTheDocument();
  });

  it('counts open notices separately from details and keeps the TX result visible on Done', () => {
    const danger: ExportWarning = {
      ...note,
      field: 'transmit',
      buildValue: 'RX only',
      severity: 'problem',
      kept: [{ channelId: 'b', value: 'Allow TX', label: 'Harbour' }],
    };
    wrap(
      <WarningsList
        warnings={[danger, { ...note, field: 'txPermit' }, cleanShorten(1)]}
        mode="recap"
      />,
    );
    expect(screen.getByRole('heading', { name: '1 channel still allows TX' })).toBeVisible();
    expect(screen.getByText('1 problem · 1 notice · 1 detail')).toBeVisible();
  });

  it('shows an inherited RX only exception before expanding a large, searchable list', async () => {
    const kept = Array.from({ length: 1001 }, (_, i) => ({
      channelId: String(i),
      label: 'GB3' + i + ' — Hill ' + i,
      value: 'Allow TX',
    }));
    wrap(
      <WarningsList
        warnings={[
          {
            ...note,
            source: 'library',
            changedCount: 0,
            buildValue: 'RX only',
            severity: 'problem',
            kept,
          },
        ]}
        mode="problems"
      />,
    );
    expect(screen.getByText('1001 channels still allow TX')).toBeVisible();
    expect(screen.getByText(/uses the library default of RX only/)).toBeVisible();
    expect(screen.getByText('GB30 — Hill 0')).toBeVisible();
    expect(screen.queryByText('GB31000 — Hill 1000')).toBeNull();
    fireEvent.click(screen.getByText(/Show all 1001/));
    const search = await screen.findByLabelText('Find by callsign or name');
    fireEvent.click(screen.getByText('Next'));
    expect(screen.getByText('GB325 — Hill 25')).toBeVisible();
    fireEvent.change(search, { target: { value: 'gb31000' } });
    expect(screen.getByText('GB31000 — Hill 1000')).toBeVisible();
    fireEvent.change(search, { target: { value: 'hill 999' } });
    expect(screen.getByText('GB3999 — Hill 999')).toBeVisible();
  });

  it('shows no folded notes when they are the only info', () => {
    wrap(<WarningsList warnings={[note]} mode="full" />);
    expect(screen.queryByTestId('warnings-list-notes')).not.toBeInTheDocument();
  });

  it('puts a receive-only build that still transmits with the problems', () => {
    wrap(
      <WarningsList
        warnings={[
          { ...note, severity: 'problem', buildValue: 'RX only', libraryValue: 'Allow TX' },
        ]}
        mode="problems"
      />,
    );
    expect(screen.getByText('Check before writing')).toBeInTheDocument();
    expect(screen.getByText('GB3XX — Repeater')).toBeInTheDocument();
  });
});
