import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DataTable, {
  type DataTableColumn,
  compareDataTableValues,
  sortRowsByColumn,
} from './DataTable.tsx';
import { trackMinWidth } from '../../lib/dataTable/trackMinWidth.ts';
import DesignSystemV2Provider from './DesignSystemV2Provider.tsx';

function mockMobileViewport() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: true,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

interface Row {
  id: string;
  name: string;
  score: number;
}

const ROWS: Row[] = [
  { id: '1', name: 'Bravo', score: 20 },
  { id: '2', name: 'Alpha', score: 5 },
  { id: '3', name: 'Charlie', score: 12 },
];

const COLUMNS: DataTableColumn<Row>[] = [
  {
    key: 'name',
    header: 'Name',
    render: (row) => row.name,
    sortable: true,
    sortValue: (row) => row.name,
  },
  {
    key: 'score',
    header: 'Score',
    render: (row) => row.score,
    sortable: true,
    sortValue: (row) => row.score,
  },
];

describe('DataTable v2', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders every row and column', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable columns={COLUMNS} rows={ROWS} getRowId={(row) => row.id} />
      </DesignSystemV2Provider>,
    );

    expect(screen.getByText('Bravo')).toBeInTheDocument();
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Charlie')).toBeInTheDocument();
  });

  it('sorts by column on header click, ascending then descending then unsorted', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable columns={COLUMNS} rows={ROWS} getRowId={(row) => row.id} />
      </DesignSystemV2Provider>,
    );

    const rowsInOrder = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent);

    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(rowsInOrder()[0]).toContain('Alpha');

    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(rowsInOrder()[0]).toContain('Charlie');

    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    // Unsorted falls back to original row order (Bravo first).
    expect(rowsInOrder()[0]).toContain('Bravo');
  });

  it('keeps null sort values last regardless of direction', () => {
    interface NullableRow {
      id: string;
      value: number | null;
    }
    const rows: NullableRow[] = [
      { id: 'a', value: 10 },
      { id: 'b', value: null },
      { id: 'c', value: 5 },
    ];
    const columns: DataTableColumn<NullableRow>[] = [
      { key: 'value', header: 'Value', render: (r) => r.value, sortValue: (r) => r.value },
    ];

    expect(
      sortRowsByColumn(rows, columns, { key: 'value', direction: 'asc' }).map((r) => r.id),
    ).toEqual(['c', 'a', 'b']);
    expect(
      sortRowsByColumn(rows, columns, { key: 'value', direction: 'desc' }).map((r) => r.id),
    ).toEqual(['a', 'c', 'b']);
  });

  it('compareDataTableValues sorts nulls after values', () => {
    expect(compareDataTableValues(null, 5)).toBeGreaterThan(0);
    expect(compareDataTableValues(5, null)).toBeLessThan(0);
    expect(compareDataTableValues(null, null)).toBe(0);
  });

  it('shows the search input and calls onChange', () => {
    const onChange = vi.fn();
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          search={{ value: '', onChange }}
        />
      </DesignSystemV2Provider>,
    );

    fireEvent.change(screen.getByLabelText('Search table'), { target: { value: 'alp' } });
    expect(onChange).toHaveBeenCalledWith('alp');
  });

  it('shows "Showing N of M" when resultCount differs from totalRowCount', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          resultCount={3}
          totalRowCount={10}
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.getByText('Showing 3 of 10')).toBeInTheDocument();
  });

  it('shows filteredEmptyMessage instead of emptyMessage when rows are empty but totalRowCount > 0', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={[]}
          getRowId={(row) => row.id}
          totalRowCount={5}
          emptyMessage="Nothing here"
          filteredEmptyMessage="No matches for that filter"
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.getByText('No matches for that filter')).toBeInTheDocument();
    expect(screen.queryByText('Nothing here')).not.toBeInTheDocument();
  });

  it('shows emptyMessage when there are no rows and no totalRowCount', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={[]}
          getRowId={(row) => row.id}
          emptyMessage="Nothing here"
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.getByText('Nothing here')).toBeInTheDocument();
  });

  it('toggles row selection and calls onSelectionChange', () => {
    const onSelectionChange = vi.fn();
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          selectable
          selectedKeys={[]}
          onSelectionChange={onSelectionChange}
        />
      </DesignSystemV2Provider>,
    );

    fireEvent.click(screen.getByLabelText('Select row 1'));
    expect(onSelectionChange).toHaveBeenCalledWith(['1']);
  });

  it('uses rowLabel for row checkbox accessible name when provided', () => {
    const onSelectionChange = vi.fn();
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          selectable
          selectedKeys={[]}
          onSelectionChange={onSelectionChange}
          rowLabel={(row) => row.name}
        />
      </DesignSystemV2Provider>,
    );

    fireEvent.click(screen.getByLabelText('Select Bravo'));
    expect(onSelectionChange).toHaveBeenCalledWith(['1']);
  });

  it('excludes non-selectable rows from select-all and gates their checkbox', () => {
    const onSelectionChange = vi.fn();
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          selectable
          selectedKeys={[]}
          onSelectionChange={onSelectionChange}
          isRowSelectable={(row) => row.id !== '2'}
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.queryByLabelText('Select row 2')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Select all rows'));
    expect(onSelectionChange).toHaveBeenCalledWith(expect.arrayContaining(['1', '3']));
    expect(onSelectionChange.mock.calls[0][0]).not.toContain('2');
  });

  it('shows the selection toolbar with bulk actions and a clear control once rows are selected', () => {
    const onClearSelection = vi.fn();
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          selectable
          selectedKeys={['1']}
          onSelectionChange={() => undefined}
          onClearSelection={onClearSelection}
          bulkActions={<button type="button">Delete selected</button>}
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete selected' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClearSelection).toHaveBeenCalled();
  });

  it('reorderMode disables column sort and displays rows in given order', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable columns={COLUMNS} rows={ROWS} getRowId={(row) => row.id} reorderMode />
      </DesignSystemV2Provider>,
    );

    // Sort buttons are gone — headers render as plain text under reorderMode.
    expect(screen.queryByRole('button', { name: /Name/ })).not.toBeInTheDocument();
    const rowsInOrder = screen
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.textContent);
    expect(rowsInOrder[0]).toContain('Bravo');
  });

  it('shows an interactive drag handle per row (not up/down buttons) when onReorder is provided', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          reorderMode
          onReorder={() => undefined}
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.getAllByRole('button', { name: 'Drag to reorder' })).toHaveLength(ROWS.length);
    expect(screen.queryByRole('button', { name: /Move row/ })).not.toBeInTheDocument();
  });

  it('drag handle is static (non-interactive) when onReorder is not provided', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable columns={COLUMNS} rows={ROWS} getRowId={(row) => row.id} reorderMode />
      </DesignSystemV2Provider>,
    );

    expect(screen.queryByRole('button', { name: 'Drag to reorder' })).not.toBeInTheDocument();
  });

  it('bulkReorder toolbar Move up applies to all selected rows', () => {
    const onReorder = vi.fn();
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          selectable
          selectedKeys={['3']}
          onSelectionChange={() => undefined}
          reorderMode
          bulkReorder
          onReorder={onReorder}
        />
      </DesignSystemV2Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Move selected up' }));
    expect(onReorder).toHaveBeenCalledWith([ROWS[0], ROWS[2], ROWS[1]]);
  });

  it('row activate calls onRowActivate for a selectable row and not for a gated row', () => {
    const onRowActivate = vi.fn();
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          selectable
          isRowSelectable={(row) => row.id !== '2'}
          onRowActivate={onRowActivate}
        />
      </DesignSystemV2Provider>,
    );

    fireEvent.click(screen.getAllByRole('row')[1]!);
    expect(onRowActivate).toHaveBeenCalledWith(ROWS[0]);

    onRowActivate.mockClear();
    fireEvent.click(screen.getAllByRole('row')[2]!);
    expect(onRowActivate).not.toHaveBeenCalled();
  });

  it('getRowVariant("nestParent") applies the quiet-background row class', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          getRowVariant={(row) => (row.id === '1' ? 'nestParent' : undefined)}
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.getAllByRole('row')[1]!.className).toMatch(/rowNestParent/);
    expect(screen.getAllByRole('row')[2]!.className).not.toMatch(/rowNestParent/);
  });

  it('getRowVariant("active") applies the accent-tint row class', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          getRowVariant={(row) => (row.id === '2' ? 'active' : undefined)}
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.getAllByRole('row')[2]!.className).toMatch(/rowActive/);
    expect(screen.getAllByRole('row')[1]!.className).not.toMatch(/rowActive/);
  });

  it('nested rows expand to show children and collapse again', () => {
    const parentRows = [{ id: 'p1', name: 'Zone A', score: 0 }];
    const children: Record<string, Row[]> = {
      p1: [{ id: 'c1', name: 'Channel 1', score: 0 }],
    };
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={parentRows}
          getRowId={(row) => row.id}
          nested
          getChildren={(row) => children[row.id]}
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.queryByText('Channel 1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expand row' }));
    expect(screen.getByText('Channel 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse row' }));
    expect(screen.queryByText('Channel 1')).not.toBeInTheDocument();
  });

  it('shows a column-visibility popover for hideable columns and hides a column when unchecked', () => {
    const columnsWithHideable: DataTableColumn<Row>[] = [
      ...COLUMNS,
      { key: 'extra', header: 'Extra', render: () => 'x', hideable: true },
    ];
    render(
      <DesignSystemV2Provider>
        <DataTable columns={columnsWithHideable} rows={ROWS} getRowId={(row) => row.id} />
      </DesignSystemV2Provider>,
    );

    expect(screen.getAllByText('Extra').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Show/hide cols' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Extra' }));
    expect(screen.queryByRole('columnheader', { name: 'Extra' })).not.toBeInTheDocument();
  });

  it('applies the extreme scale data attribute for sticky-header dense tables', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable columns={COLUMNS} rows={ROWS} getRowId={(row) => row.id} scale="extreme" />
      </DesignSystemV2Provider>,
    );

    expect(screen.getByRole('table')).toHaveAttribute('data-scale', 'extreme');
  });

  it('uses a minmax floor for flexible columns so wide tables can scroll horizontally', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable columns={COLUMNS} rows={ROWS} getRowId={(row) => row.id} />
      </DesignSystemV2Provider>,
    );

    expect(screen.getAllByRole('row')[0]).toHaveStyle({
      gridTemplateColumns: 'minmax(8rem, 1fr) minmax(8rem, 1fr)',
    });
  });

  it('renders mobileCard instead of column cells on a mobile viewport', () => {
    mockMobileViewport();
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          mobileCard={(row) => <div>Card: {row.name}</div>}
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.getByText('Card: Bravo')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Name' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Score' })).not.toBeInTheDocument();
  });

  it('ignores mobileCard on a desktop viewport, rendering normal columns', () => {
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          mobileCard={(row) => <div>Card: {row.name}</div>}
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.queryByText('Card: Bravo')).not.toBeInTheDocument();
    expect(screen.getByText('Bravo')).toBeInTheDocument();
  });

  it('hides selection checkboxes but keeps row activation working with mobileCard on a mobile viewport', () => {
    mockMobileViewport();
    const onSelectionChange = vi.fn();
    const onRowActivate = vi.fn();
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLUMNS}
          rows={ROWS}
          getRowId={(row) => row.id}
          selectable
          selectedKeys={[]}
          onSelectionChange={onSelectionChange}
          onRowActivate={onRowActivate}
          mobileCard={(row) => <div>Card: {row.name}</div>}
        />
      </DesignSystemV2Provider>,
    );

    expect(screen.queryByLabelText('Select row 1')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Select all rows')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Card: Bravo'));
    expect(onRowActivate).toHaveBeenCalledWith(ROWS[0]);
  });

  it('virtualizes large lists when virtualize is true', () => {
    const rows = Array.from({ length: 200 }, (_, index) => ({
      id: String(index),
      name: `Row ${index}`,
      score: index,
    }));
    render(
      <DesignSystemV2Provider>
        <DataTable columns={COLUMNS} rows={rows} getRowId={(row) => row.id} virtualize />
      </DesignSystemV2Provider>,
    );

    expect(document.querySelector('[data-virtualized="true"]')).not.toBeNull();
    expect(screen.getAllByRole('row').length).toBeLessThan(rows.length);
  });
});

describe('DataTable sticky header and first column', () => {
  const renderTable = (props: Partial<React.ComponentProps<typeof DataTable<Row>>> = {}) =>
    render(
      <DesignSystemV2Provider>
        <DataTable columns={COLUMNS} rows={ROWS} getRowId={(r) => r.id} {...props} />
      </DesignSystemV2Provider>,
    );

  it('sticks the header on list tables by default', () => {
    renderTable();
    const table = screen.getByRole('table');
    expect(table).toHaveAttribute('data-sticky-header', 'true');
    expect(table).toHaveAttribute('data-split', 'true');
    expect(table).not.toHaveAttribute('data-sticky-column');
  });

  it('leaves embedded tables and extreme scale alone', () => {
    const { unmount } = renderTable({ variant: 'embedded' });
    expect(screen.getByRole('table')).not.toHaveAttribute('data-sticky-header');
    unmount();
    renderTable({ scale: 'extreme' });
    expect(screen.getByRole('table')).not.toHaveAttribute('data-sticky-header');
    expect(screen.getByRole('table')).not.toHaveAttribute('data-split');
  });

  it('can switch the sticky header off', () => {
    renderTable({ stickyHeader: false });
    expect(screen.getByRole('table')).not.toHaveAttribute('data-sticky-header');
  });

  it('pins the first column with the checkbox column in front', () => {
    renderTable({ stickyFirstColumn: true, selectable: true });
    const table = screen.getByRole('table');
    expect(table).toHaveAttribute('data-sticky-column', 'true');
    const headers = screen.getAllByRole('columnheader');
    expect(headers[0]!.style.left).toBe('0px');
    expect(headers[1]!.style.left).toBe('40px');
    expect(headers[1]!.className).toMatch(/pinnedLast/);
    expect(headers[2]!.className).not.toMatch(/pinned/);
    const firstRowCells = screen.getAllByRole('row')[1]!.querySelectorAll('[role=cell]');
    expect((firstRowCells[1] as HTMLElement).style.left).toBe('40px');
  });

  it('does not pin anything by default', () => {
    renderTable({ selectable: true });
    expect(screen.getAllByRole('columnheader')[1]!.style.left).toBe('');
  });
});

describe('DataTable mobile identity line', () => {
  afterEach(() => vi.restoreAllMocks());
  const COLS: DataTableColumn<Row>[] = [{ ...COLUMNS[0]!, hideOnMobile: true }, COLUMNS[1]!];
  const renderTable = (props: Partial<React.ComponentProps<typeof DataTable<Row>>> = {}) =>
    render(
      <DesignSystemV2Provider>
        <DataTable
          columns={COLS}
          rows={ROWS}
          getRowId={(r) => r.id}
          mobileIdentity={(row) => <span>ident-{row.name}</span>}
          mobileIdentityLabel="Thing"
          {...props}
        />
      </DesignSystemV2Provider>,
    );

  it('renders the identity line and no name column on mobile', () => {
    mockMobileViewport();
    renderTable();
    expect(screen.getByText('ident-Bravo')).toBeInTheDocument();
    expect(screen.getByText('Thing')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Name' })).not.toBeInTheDocument();
    // identity line is a cell of the same row, not a separate row
    expect(screen.getAllByRole('row')).toHaveLength(ROWS.length + 1);
    expect(screen.getByRole('table')).toHaveAttribute('data-split', 'true');
  });

  it('moves the checkbox onto the identity line and keeps selection and activation working', () => {
    mockMobileViewport();
    const onSelectionChange = vi.fn();
    const onRowActivate = vi.fn();
    renderTable({ selectable: true, onSelectionChange, onRowActivate });
    const row = screen.getAllByRole('row')[1]!;
    const identityCell = screen.getByText('ident-Bravo').parentElement!.parentElement!;
    const box = identityCell.querySelector('input[type=checkbox], [role=checkbox]') as HTMLElement;
    expect(box).toBeTruthy();
    // grid has no lead track: 1 column (score)
    expect(row.style.gridTemplateColumns).toBe('minmax(5.5rem, 1fr)');
    fireEvent.click(box);
    expect(onSelectionChange).toHaveBeenCalledWith(['1']);
    expect(onRowActivate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('ident-Bravo'));
    expect(onRowActivate).toHaveBeenCalledWith(ROWS[0]);
  });

  it('is ignored on desktop: normal columns, no identity line', () => {
    renderTable({ selectable: true });
    expect(screen.queryByText('ident-Bravo')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument();
  });
});

describe('trackMinWidth', () => {
  it('reads the floor of a track', () => {
    expect(trackMinWidth('minmax(8rem, 1fr)')).toBe('8rem');
    expect(trackMinWidth('120px')).toBe('120px');
    expect(trackMinWidth('1fr')).toBe('0px');
    expect(trackMinWidth('minmax(max-content, 1fr)')).toBe('8rem');
  });
});
