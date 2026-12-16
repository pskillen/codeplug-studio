import { useMediaQuery } from '@mantine/hooks';
import { MOBILE_MAX_WIDTH_MEDIA_QUERY } from '../../../lib/breakpoints.ts';
import { sortRowsByColumn } from '../../../components/v2/DataTable.tsx';
import { contactModes, contactPrimaryId } from '@core/domain/digitalContactModes.ts';
import { useMemo, useState } from 'react';
import { IconId, IconPlus } from '@tabler/icons-react';
import { Link, useNavigate } from 'react-router-dom';
import type { AnalogContact, DigitalContact } from '@core/models/library.ts';
import { digitalContactAddressLabel } from '@core/domain/m17Contacts.ts';
import { entityListColumnsKey } from '@integrations/listPrefs/keys.ts';
import DeleteAllDigitalContactsDialog from '../../../components/contacts/DeleteAllDigitalContactsDialog.tsx';
import AddFromDataSourceModal from '../../../components/library/AddFromDataSourceModal.tsx';
import EntityListRowDeleteAction from '../../../components/library/EntityListRowDeleteAction.tsx';
import LibraryInventoryHeader from '../../../components/library/LibraryInventoryHeader.tsx';
import ModePill from '../../../components/pills/ModePill.tsx';
import {
  Button,
  DataTable,
  DesignSystemV2Provider,
  Panel,
  type DataTableColumn,
} from '../../../components/v2/index.ts';
import {
  filterRowsByName,
  filterRowsBySearchFields,
  useListNameQuery,
} from '../../../hooks/useListNameQuery.ts';
import { usePersistedEntityListSort } from '../../../hooks/usePersistedEntityListSort.ts';
import { DATATABLE_NAME_SORT_KEY } from '../../../lib/dataTable/sort.ts';
import { CONTACT_ADD_SOURCES } from '../../../lib/contactDataSources.ts';
import {
  createNameColumn,
  usePersistedColumnVisibility,
  v1SortToV2,
  v2SortToV1,
} from '../../../lib/libraryListTable.tsx';
import { ICON_SIZE_NAV, ICON_STROKE } from '../../../lib/iconSizes.ts';
import {
  formatReferenceCount,
  buildReferenceCountIndex,
  referenceCountFromIndex,
} from '../../../lib/listReferences.ts';
import { useLibrary } from '../../../state/useLibrary.ts';
import { useProjects } from '../../../state/useProjects.ts';
import classes from '../../../components/library/LibraryInventoryPage.module.css';

function DigitalContactsTable({
  contacts,
  library,
  onDeleteAll,
}: {
  contacts: DigitalContact[];
  library: ReturnType<typeof useLibrary>['library'];
  onDeleteAll: () => void;
}) {
  const navigate = useNavigate();
  const mobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY, false, {
    getInitialValueInEffect: false,
  });
  const [detailed, setDetailed] = useState(false);
  const compact = mobile && !detailed;
  const { activeProjectId } = useProjects();
  const { nameFilter, nameFilterInput, nameFilterPending, setNameFilter } =
    useListNameQuery('digital-contacts');
  const [sort, setSort] = usePersistedEntityListSort('digital-contacts', {
    columnKey: DATATABLE_NAME_SORT_KEY,
    direction: 'asc',
  });
  const filtered = useMemo(
    () => filterRowsBySearchFields(contacts, nameFilter, [(c) => c.name, (c) => c.callsign]),
    [contacts, nameFilter],
  );
  const referenceIndex = useMemo(() => buildReferenceCountIndex(library), [library]);
  const columnStorageKey = activeProjectId
    ? entityListColumnsKey('digital-contacts', activeProjectId)
    : undefined;

  const columnDefs = useMemo(
    () => [
      { key: 'callsign', defaultVisible: true },
      { key: 'country', defaultVisible: false },
      { key: 'channels', defaultVisible: true },
      { key: 'comment', defaultVisible: false },
    ],
    [],
  );
  const [visibleKeys, setVisibleKeys] = usePersistedColumnVisibility(columnStorageKey, columnDefs);

  const columns = useMemo((): DataTableColumn<DigitalContact>[] => {
    return [
      createNameColumn<DigitalContact>({
        getName: (c) => c.name,
        getPath: (c) => `/library/digital-contacts/${c.id}`,
      }),
      {
        key: 'mode',
        header: 'Mode',
        hideOnMobile: true,
        // One pill per mode the contact has; sorted on the first.
        render: (c) => (
          <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
            {contactModes(c).map((mode) => (
              <ModePill key={mode} mode={mode} size="xs" />
            ))}
          </span>
        ),
        sortValue: (c) => contactModes(c).join(' '),
      },
      {
        key: 'callsign',
        header: 'Callsign',
        hideable: true,
        hideOnMobile: true,
        render: (c) => c.callsign || '—',
        sortValue: (c) => c.callsign || '',
      },
      {
        key: 'digitalId',
        header: 'ID',
        // Each identity the contact has: numeric IDs, and the callsign for a callsign mode.
        render: (c) => digitalContactAddressLabel(c),
        sortValue: (c) => contactPrimaryId(c) || c.callsign,
      },
      {
        key: 'country',
        header: 'Country',
        hideable: true,
        defaultVisible: false,
        hideOnMobile: true,
        render: (c) => c.country || '—',
        sortValue: (c) => c.country || '',
      },
      {
        key: 'channels',
        header: 'Channels using',
        hideable: true,
        render: (c) =>
          formatReferenceCount(
            referenceCountFromIndex(referenceIndex, { kind: 'digitalContact', id: c.id }),
          ),
        sortValue: (c) =>
          referenceCountFromIndex(referenceIndex, { kind: 'digitalContact', id: c.id }),
      },
      {
        key: 'comment',
        header: 'Comment',
        hideable: true,
        defaultVisible: false,
        hideOnMobile: true,
        render: (c) => c.comment || '—',
        sortValue: (c) => c.comment || '',
      },
      {
        key: 'actions',
        header: '',
        hideable: false,
        width: '52px',
        render: (c) => (
          <EntityListRowDeleteAction kind="digitalContact" entityId={c.id} label={c.name} />
        ),
      },
    ];
  }, [referenceIndex]);

  return (
    <>
      {mobile && (
        <Button
          style={{ marginBottom: 8 }}
          size="sm"
          variant="secondary"
          onClick={() => setDetailed(!detailed)}
        >
          {compact ? 'Table & sorting' : 'Compact view'}
        </Button>
      )}
      <DataTable
        columns={compact ? [] : columns}
        mobileCard={
          compact
            ? (c) => (
                <div className={classes.contact}>
                  <Link className="libraryListNameLink" to={`/library/digital-contacts/${c.id}`}>
                    {c.callsign} {c.name}
                  </Link>
                  <EntityListRowDeleteAction kind="digitalContact" entityId={c.id} label={c.name} />
                  <div className={classes.contactModes}>
                    {contactModes(c).map((mode) => (
                      <ModePill key={mode} mode={mode} size="xs" />
                    ))}
                  </div>
                  <span>{digitalContactAddressLabel(c)}</span>
                </div>
              )
            : undefined
        }
        rows={compact ? sortRowsByColumn(filtered, columns, v1SortToV2(sort)) : filtered}
        getRowId={(c) => c.id}
        scale="extreme"
        totalRowCount={contacts.length}
        visibleKeys={visibleKeys}
        onVisibleKeysChange={setVisibleKeys}
        search={{
          value: nameFilterInput,
          onChange: setNameFilter,
          placeholder: 'Filter name or callsign…',
          pending: nameFilterPending,
        }}
        sort={v1SortToV2(sort)}
        onSortChange={(next) => {
          const v1 = v2SortToV1(next);
          if (v1) setSort(v1);
        }}
        emptyMessage="No digital contacts in this project yet."
        filteredEmptyMessage={
          nameFilter.trim()
            ? `No digital contacts match “${nameFilter.trim()}”.`
            : 'No digital contacts match your filter.'
        }
        caption="Your contacts only — not the ID directory."
        onRowActivate={(c) => navigate(`/library/digital-contacts/${c.id}`)}
      />
      <div className={classes.toolbarActions}>
        <Button variant="ghost" size="sm" disabled={contacts.length === 0} onClick={onDeleteAll}>
          Delete all digital contacts
        </Button>
      </div>
    </>
  );
}

function AnalogContactsTable({
  contacts,
  library,
}: {
  contacts: AnalogContact[];
  library: ReturnType<typeof useLibrary>['library'];
}) {
  const navigate = useNavigate();
  const { nameFilter, nameFilterInput, nameFilterPending, setNameFilter } =
    useListNameQuery('analog-contacts');
  const [sort, setSort] = usePersistedEntityListSort('analog-contacts', {
    columnKey: DATATABLE_NAME_SORT_KEY,
    direction: 'asc',
  });
  const filtered = useMemo(
    () => filterRowsByName(contacts, nameFilter, (c) => c.name),
    [contacts, nameFilter],
  );
  const referenceIndex = useMemo(() => buildReferenceCountIndex(library), [library]);

  const columns = useMemo((): DataTableColumn<AnalogContact>[] => {
    return [
      createNameColumn<AnalogContact>({
        getName: (c) => c.name,
        getPath: (c) => `/library/analog-contacts/${c.id}`,
      }),
      {
        key: 'code',
        header: 'CTCSS tone',
        render: (c) => c.code || '—',
        sortValue: (c) => c.code || '',
      },
      {
        key: 'channels',
        header: 'Channels using',
        render: (c) =>
          formatReferenceCount(
            referenceCountFromIndex(referenceIndex, { kind: 'analogContact', id: c.id }),
          ),
        sortValue: (c) =>
          referenceCountFromIndex(referenceIndex, { kind: 'analogContact', id: c.id }),
      },
      {
        key: 'actions',
        header: '',
        hideable: false,
        width: '52px',
        render: (c) => (
          <EntityListRowDeleteAction kind="analogContact" entityId={c.id} label={c.name} />
        ),
      },
    ];
  }, [referenceIndex]);

  return (
    <DataTable
      columns={columns}
      rows={filtered}
      getRowId={(c) => c.id}
      totalRowCount={contacts.length}
      search={{
        value: nameFilterInput,
        onChange: setNameFilter,
        placeholder: 'Filter name…',
        pending: nameFilterPending,
      }}
      sort={v1SortToV2(sort)}
      onSortChange={(next) => {
        const v1 = v2SortToV1(next);
        if (v1) setSort(v1);
      }}
      emptyMessage="No analog contacts in this project yet."
      filteredEmptyMessage={
        nameFilter.trim()
          ? `No analog contacts match “${nameFilter.trim()}”.`
          : 'No analog contacts match your filter.'
      }
      onRowActivate={(c) => navigate(`/library/analog-contacts/${c.id}`)}
    />
  );
}

export default function ContactsListPage() {
  const navigate = useNavigate();
  const { library, loading, deleteAllDigitalContacts } = useLibrary();
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [addFromOpen, setAddFromOpen] = useState(false);

  const digitalCount = library.digitalContacts.length;
  const analogCount = library.analogContacts.length;
  const countSubtitle = `${digitalCount.toLocaleString()} digital · ${analogCount.toLocaleString()} analog · curated contacts`;

  const listActions = (
    <>
      <Button
        variant="secondary"
        leftSection={<IconId size={ICON_SIZE_NAV} stroke={ICON_STROKE} />}
        onClick={() => navigate('/library/contacts/directory')}
      >
        ID directory
      </Button>
      <Button
        variant="primary"
        leftSection={<IconPlus size={ICON_SIZE_NAV} stroke={ICON_STROKE} />}
        onClick={() => navigate('/library/digital-contacts/new')}
      >
        New contact
      </Button>
    </>
  );

  if (loading) {
    return (
      <DesignSystemV2Provider>
        <div className={classes.page}>
          <LibraryInventoryHeader title="Contacts" subtitle="Loading library…" />
        </div>
      </DesignSystemV2Provider>
    );
  }

  return (
    <DesignSystemV2Provider>
      <div className={classes.page}>
        <LibraryInventoryHeader title="Contacts" subtitle={countSubtitle} actions={listActions} />

        <Panel collapsible title={`Digital contacts (${digitalCount})`}>
          <DigitalContactsTable
            contacts={library.digitalContacts}
            library={library}
            onDeleteAll={() => setDeleteAllOpen(true)}
          />
        </Panel>

        <Panel collapsible title={`Analog contacts (${analogCount})`}>
          <AnalogContactsTable contacts={library.analogContacts} library={library} />
        </Panel>

        <DeleteAllDigitalContactsDialog
          opened={deleteAllOpen}
          onClose={() => setDeleteAllOpen(false)}
          contactCount={library.digitalContacts.length}
          onConfirm={deleteAllDigitalContacts}
        />

        <AddFromDataSourceModal
          opened={addFromOpen}
          onClose={() => setAddFromOpen(false)}
          sources={CONTACT_ADD_SOURCES}
        />
      </div>
    </DesignSystemV2Provider>
  );
}
