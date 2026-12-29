import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Dm32DebugCapture } from '@integrations/radio-io/radios/dm32uv/debugCapture.ts';
import { openDebugArchive, type DebugArchive } from './captureArchive.ts';
import { dm32Capture, dm32Page } from './dm32Archive.fixture.ts';
import { archiveDm32Capture } from './dm32Capture.ts';
import { Dm32Memory } from './Dm32Memory.tsx';
import {
  chooseCategory,
  expectPickerCountsMatchPanels,
} from '@app/components/debug/memoryCategoriesTestUtils.ts';

const bcd = (digits: string) =>
  digits
    .match(/../g)!
    .map((p) => parseInt(p, 16))
    .reverse();

function record(name: string, rx: string): Uint8Array {
  const r = new Uint8Array(48);
  r.set(new TextEncoder().encode(name), 0);
  r.set(bcd(rx), 0x10);
  r.set(bcd(rx), 0x14);
  r[0x19] = 0x82;
  return r;
}

/** One channel page holding the given names (slots 1..n), count n. */
function channelCapture(names: string[]): Dm32DebugCapture {
  const page = dm32Page(0x12);
  page[0] = names.length;
  names.forEach((n, i) => page.set(record(n, '14500000'), 0x10 + i * 48));
  return dm32Capture({ blocks: new Map([[0x1000, page]]) });
}

function show(archive?: DebugArchive) {
  const ui = (a?: DebugArchive) => (
    <MantineProvider>
      <Dm32Memory archive={a} />
    </MantineProvider>
  );
  const view = render(ui(archive));
  return { ...view, replace: (a?: DebugArchive) => view.rerender(ui(a)) };
}

describe('Dm32Memory', () => {
  it('has no Settings tab: settings live on the page-level Settings tab', async () => {
    show(await archiveDm32Capture(channelCapture(['A'])));
    expect(screen.queryByRole('tab', { name: 'Settings' })).toBeNull();
  });

  it('asks for a capture when there is none', () => {
    show();
    expect(screen.getByText('No capture')).toBeInTheDocument();
  });

  it('lists channels with the single name field and says callsign data is unavailable', async () => {
    show(await archiveDm32Capture(channelCapture(['MM9PDY Hub', 'GB3XX'])));
    expect(screen.getByText('MM9PDY Hub')).toBeInTheDocument();
    expect(screen.getByText('GB3XX')).toBeInTheDocument();
    expect(screen.getAllByText('145.00000').length).toBeGreaterThan(0);
    expect(screen.getByText(/separate callsign and name data is unavailable/i)).toBeInTheDocument();
  });

  it('searches the label and sorts temporarily by identity', async () => {
    show(await archiveDm32Capture(channelCapture(['BRAVO', 'ALPHA', 'CHARLIE'])));
    fireEvent.change(screen.getByPlaceholderText('Search channels'), { target: { value: 'alp' } });
    expect(screen.getByText('ALPHA')).toBeInTheDocument();
    expect(screen.queryByText('BRAVO')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Search channels'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Identity/ }));
    const names = screen
      .getAllByRole('row')
      .map((r) => r.textContent ?? '')
      .filter((t) => /ALPHA|BRAVO|CHARLIE/.test(t))
      .map((t) => /ALPHA|BRAVO|CHARLIE/.exec(t)![0]);
    expect(names).toEqual(['ALPHA', 'BRAVO', 'CHARLIE']);
  });

  it('resets search when the archive is replaced', async () => {
    const view = show(await archiveDm32Capture(channelCapture(['ONE', 'TWO'])));
    fireEvent.change(screen.getByPlaceholderText('Search channels'), { target: { value: 'two' } });
    view.replace(await archiveDm32Capture(channelCapture(['ONE', 'TWO'])));
    expect(screen.getByPlaceholderText('Search channels')).toHaveValue('');
  });

  it('shows Not captured and page-order caveats, never zero channels', async () => {
    // No channel page captured.
    show(
      await archiveDm32Capture(
        dm32Capture({
          blocks: new Map([[0x2000, dm32Page(0x03)]]),
          discovered: [
            { address: 0x1000, metadata: 0x12, type: 'channel' },
            { address: 0x2000, metadata: 0x03, type: 'unknown' },
          ],
        }),
      ),
    );
    expect(screen.getByText('Not captured')).toBeInTheDocument();
    expect(screen.getByText(/does not mean the radio has no channels/i)).toBeInTheDocument();
  });

  it('refuses a wrong-model archive', async () => {
    const archive = await archiveDm32Capture(channelCapture(['A']));
    const wrong = {
      ...archive,
      manifest: { ...archive.manifest, radioModelId: 'AT-D890UV' },
    } as DebugArchive;
    show(wrong);
    expect(screen.getByText('Not a DM-32UV capture')).toBeInTheDocument();
    expect(openDebugArchive).toBeDefined();
  });

  it('keeps every Memory category without a settings page', async () => {
    show(await archiveDm32Capture(channelCapture(['A'])));
    for (const name of [
      'Zones',
      'Scan lists',
      'Talk groups',
      'RX groups',
      'Radio IDs',
      'Contacts',
    ]) {
      chooseCategory(name);
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue(name);
    }
  });

  it('shows an item count for every captured category, equal to its rows', async () => {
    show(await archiveDm32Capture(listsCapture()));
    expect(expectPickerCountsMatchPanels()).toMatchObject({
      Channels: 2,
      Zones: 2,
      'Scan lists': 1,
      'Talk groups': null,
      Contacts: null,
    });
  });

  it('counts talk groups, radio IDs and contacts when they are captured', async () => {
    show(await archiveDm32Capture(contactsCapture()));
    expect(expectPickerCountsMatchPanels()).toMatchObject({
      'Talk groups': 2,
      'Radio IDs': 2,
      Contacts: 2,
    });
  });

  /** Channels ONE, TWO; zones Alpha [2, 1, 1, 9] and Beta []; scan list "Scan" [2]. */
  function listsCapture(): Dm32DebugCapture {
    const channels = dm32Page(0x12);
    channels[0] = 2;
    channels.set(record('ONE', '14500000'), 0x10);
    channels.set(record('TWO', '14600000'), 0x10 + 48);
    channels[0x10 + 0x19] = 0x01; // scan list 1
    const zones = dm32Page(0x5c);
    zones.fill(0xff, 16, 4095);
    zones[0] = 2;
    const put = (i: number, name: string, members: number[]) => {
      const off = 16 + i * 145;
      zones.fill(0xff, off, off + 145);
      zones.set(new TextEncoder().encode(name), off);
      zones[off + name.length] = 0;
      zones[off + 16] = members.length;
      members.forEach((m, k) => {
        zones[off + 17 + k * 2] = m;
        zones[off + 18 + k * 2] = 0;
      });
    };
    put(0, 'Alpha', [2, 1, 1, 9]);
    put(1, 'Beta', []);
    const scan = dm32Page(0x11);
    scan[0] = 1;
    scan.set(new TextEncoder().encode('Scan'), 1);
    scan[1 + 0x0b] = 2;
    scan.set([0x20, 7, 0, 2, 0, 1, 0], 1 + 0x0c);
    scan[1 + 0x1a] = 2;
    return dm32Capture({
      discovered: [
        { address: 0x1000, metadata: 0x12, type: 'channel' },
        { address: 0x2000, metadata: 0x5c, type: 'unknown' },
        { address: 0x3000, metadata: 0x11, type: 'unknown' },
      ],
      window: { start: 0x1000, end: 0x3000 },
      rawRange: { start: 0x1000, end: 0x3fff },
      blocks: new Map([
        [0x1000, channels],
        [0x2000, zones],
        [0x3000, scan],
      ]),
    });
  }

  it('lists zones, resolves members of the selected zone, searches and sorts', async () => {
    show(await archiveDm32Capture(listsCapture()));
    chooseCategory('Zones');
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Alpha'));
    const region = screen.getByRole('region', { name: 'Zone 1 members' });
    expect(region).toHaveTextContent('TWO');
    expect(region).toHaveTextContent('Not captured: that channel record was not read');
    fireEvent.change(screen.getByPlaceholderText('Search zones'), { target: { value: 'beta' } });
    expect(screen.queryByText('Alpha')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Search zones'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(screen.getByText('Alpha')).toBeInTheDocument();
  });

  it('lists scan lists and resolves the channel scan list id', async () => {
    show(await archiveDm32Capture(listsCapture()));
    expect(screen.getByText('1: Scan')).toBeInTheDocument();
    chooseCategory('Scan lists');
    fireEvent.click(screen.getByText('Scan'));
    const region = screen.getByRole('region', { name: 'Scan list 1 members' });
    expect(region).toHaveTextContent('TWO');
    expect(region).toHaveTextContent('PTT during a scan transmits on: Designated channel');
    expect(region).toHaveTextContent('Designated transmit channel: 2');
    expect(region).toHaveTextContent('Wait after a signal ends: 3.5 s');
    expect(region).toHaveTextContent('Priority channel 1: 1');
    expect(region).toHaveTextContent('(+0x0C to +0x15): 20 07 00 02 00 01 00 00 00 00');
  });

  it('says zones are not captured rather than empty, and resets selection on replace', async () => {
    const view = show(await archiveDm32Capture(listsCapture()));
    chooseCategory('Zones');
    fireEvent.click(screen.getByText('Alpha'));
    view.replace(
      await archiveDm32Capture(
        dm32Capture({
          discovered: [
            { address: 0x1000, metadata: 0x12, type: 'channel' },
            { address: 0x2000, metadata: 0x5c, type: 'unknown' },
          ],
        }),
      ),
    );
    chooseCategory('Zones');
    expect(screen.getByText(/does not mean the radio has no zones/i)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Zone 1 members' })).toBeNull();
  });

  const tg = (name: string, id: number, type: number) => {
    const e = new Array<number>(24).fill(0);
    new TextEncoder().encode(name).forEach((b, i) => (e[1 + i] = b));
    e[18] = id & 0xff;
    e[19] = (id >> 8) & 0xff;
    e[20] = (id >> 16) & 0xff;
    e[21] = type;
    return e;
  };

  /** Talk groups Zeta/Alpha, quick-access count 5, radio IDs Zulu/Echo, two analogue records. */
  function contactsCapture(): Dm32DebugCapture {
    const talk = dm32Page(0x44);
    talk.set(tg('Zeta', 9, 4), 1);
    talk.set(tg('Alpha', 235, 3), 25);
    const quick = dm32Page(0x0b);
    quick[0] = 5;
    const ids = dm32Page(0x67);
    ids[0] = 2;
    ids.set([1, 0, 0, ...new TextEncoder().encode('Zulu')], 0x10);
    ids.set([2, 0, 0, ...new TextEncoder().encode('Echo')], 0x20);
    const analog = dm32Page(0x06);
    analog[0x1ff] = 2;
    analog.fill(0xab, 0x200, 0x220);
    return dm32Capture({
      discovered: [
        { address: 0x1000, metadata: 0x12, type: 'channel' },
        { address: 0x2000, metadata: 0x44, type: 'unknown' },
        { address: 0x3000, metadata: 0x0b, type: 'unknown' },
        { address: 0x4000, metadata: 0x67, type: 'unknown' },
        { address: 0x5000, metadata: 0x06, type: 'unknown' },
      ],
      window: { start: 0x1000, end: 0x5000 },
      rawRange: { start: 0x1000, end: 0x5fff },
      blocks: new Map([
        [0x1000, dm32Page(0x12)],
        [0x2000, talk],
        [0x3000, quick],
        [0x4000, ids],
        [0x5000, analog],
      ]),
    });
  }

  const rowNames = (names: string[]) =>
    screen
      .getAllByRole('row')
      .map((r) => names.find((n) => (r.textContent ?? '').includes(n)))
      .filter(Boolean);

  it('lists talk groups, flags the count mismatch, searches by name and ID, sorts, resets', async () => {
    const view = show(await archiveDm32Capture(contactsCapture()));
    chooseCategory('Talk groups');
    expect(screen.getByText('Zeta')).toBeInTheDocument();
    expect(screen.getByText(/Stored count differs/)).toBeInTheDocument();
    expect(screen.getByText(/layout not established/)).toBeInTheDocument();
    expect(screen.getByText(/callsign data is unavailable/i)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search talk groups'), {
      target: { value: '235' },
    });
    expect(screen.queryByText('Zeta')).toBeNull();
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search talk groups'), { target: { value: '' } });
    expect(rowNames(['Zeta', 'Alpha'])).toEqual(['Zeta', 'Alpha']);
    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(rowNames(['Zeta', 'Alpha'])).toEqual(['Alpha', 'Zeta']);
    fireEvent.change(screen.getByPlaceholderText('Search talk groups'), {
      target: { value: 'zz' },
    });
    view.replace(await archiveDm32Capture(contactsCapture()));
    chooseCategory('Talk groups');
    expect(screen.getByPlaceholderText('Search talk groups')).toHaveValue('');
    expect(rowNames(['Zeta', 'Alpha'])).toEqual(['Zeta', 'Alpha']);
  });

  it('lists radio IDs with search and sort', async () => {
    show(await archiveDm32Capture(contactsCapture()));
    chooseCategory('Radio IDs');
    expect(rowNames(['Zulu', 'Echo'])).toEqual(['Zulu', 'Echo']);
    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(rowNames(['Zulu', 'Echo'])).toEqual(['Echo', 'Zulu']);
    fireEvent.change(screen.getByPlaceholderText('Search radio IDs'), { target: { value: 'zul' } });
    expect(screen.queryByText('Echo')).toBeNull();
  });

  it('says the address book is not captured and shows analogue records raw', async () => {
    show(await archiveDm32Capture(contactsCapture()));
    chooseCategory('Contacts');
    expect(
      screen.getByText('Digital address book (V-frame 0x0F bank): not captured'),
    ).toBeInTheDocument();
    expect(screen.getByText(/the radio states 2/)).toBeInTheDocument();
    expect(screen.getAllByText(/AB AB AB/)).toHaveLength(1); // record 2 is all zeros
  });

  it('says Not captured for talk groups, radio IDs and contacts, never none', async () => {
    show(await archiveDm32Capture(channelCapture(['A'])));
    for (const [tab, noun] of [
      ['Talk groups', 'talk groups'],
      ['Radio IDs', 'radio IDs'],
      ['Contacts', 'analogue contacts'],
    ]) {
      chooseCategory(tab!);
      expect(
        screen.getByText(new RegExp(`does not mean the radio has no ${noun}`)),
      ).toBeInTheDocument();
    }
  });

  /** Digital channel ONE (RX group 2, radio ID 0, TX contact 1); RX groups Zulu (slot 2) and Alpha (slot 5). */
  function referencesCapture(): Dm32DebugCapture {
    const base = contactsCapture();
    const channels = dm32Page(0x12);
    channels[0] = 1;
    const rec = record('ONE', '14500000');
    rec[0x18] = 0x10;
    rec[0x1f] = 2;
    rec[0x2b] = 0;
    channels.set(rec, 0x10);
    const tx = dm32Page(0x42);
    tx[0] = 0x01;
    tx[1] = 1;
    const rx = dm32Page(0x0f);
    const put = (slot: number, name: string, ids: number[]) => {
      rx[0] |= 1 << (slot - 1);
      const off = 0x11 + (slot - 1) * 109;
      rx.set(new TextEncoder().encode(name), off);
      ids.forEach((id, i) => (rx[off + 0x0b + i * 3] = id));
    };
    put(2, 'Zulu', [9, 9, 77]);
    put(5, 'Alpha', [235]);
    return {
      ...base,
      discovered: [
        ...base.discovered,
        { address: 0x6000, metadata: 0x42, type: 'unknown' },
        { address: 0x7000, metadata: 0x0f, type: 'unknown' },
      ],
      window: { start: 0x1000, end: 0x7000 },
      rawRange: { start: 0x1000, end: 0x7fff },
      blocks: new Map([...base.blocks, [0x1000, channels], [0x6000, tx], [0x7000, rx]]),
    };
  }

  it('lists RX groups with holes, members, matches, search, sort and reset', async () => {
    const view = show(await archiveDm32Capture(referencesCapture()));
    chooseCategory('RX groups');
    expect(screen.getByText(/occupied slots: 2, 5/)).toBeInTheDocument();
    expect(rowNames(['Zulu', 'Alpha'])).toEqual(['Zulu', 'Alpha']);
    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(rowNames(['Zulu', 'Alpha'])).toEqual(['Alpha', 'Zulu']);
    fireEvent.click(screen.getByText('Zulu'));
    const region = screen.getByRole('region', { name: 'RX group 2 members' });
    expect(region).toHaveTextContent('Zeta (talk group 1, matched by DMR ID)');
    expect(region).toHaveTextContent('No decoded talk group has this DMR ID');
    expect(region).toHaveTextContent('Empty');
    expect(region).toHaveTextContent('No time-slot store');
    fireEvent.change(screen.getByPlaceholderText('Search RX groups'), { target: { value: '235' } });
    expect(screen.queryByText('Zulu')).toBeNull();
    view.replace(await archiveDm32Capture(referencesCapture()));
    chooseCategory('RX groups');
    expect(screen.getByPlaceholderText('Search RX groups')).toHaveValue('');
    expect(screen.queryByRole('region', { name: 'RX group 2 members' })).toBeNull();
  });

  it('resolves channel references and lists what refers to a talk group', async () => {
    show(await archiveDm32Capture(referencesCapture()));
    expect(screen.getByText('1: Zeta')).toBeInTheDocument();
    expect(
      screen.getByText(/2: Zulu \(assumed 1-based; not verified on hardware\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('0: Zulu (1)')).toBeInTheDocument();
    chooseCategory('Talk groups');
    fireEvent.click(screen.getByText('Zeta'));
    const region = screen.getByRole('region', { name: 'Talk group 1 referenced by' });
    expect(region).toHaveTextContent('Channel 1 · ONE (TX contact)');
    expect(region).toHaveTextContent('RX group 2 · Zulu (member by DMR ID)');
    expect(screen.getByText(/Referenced by counts only captured/)).toBeInTheDocument();
  });

  it('draws talk groups, RX groups and radio IDs in the shared panel shape', async () => {
    show(await archiveDm32Capture(referencesCapture()));
    for (const [tab, placeholder] of [
      ['Talk groups', 'Search talk groups'],
      ['RX groups', 'Search RX groups'],
      ['Radio IDs', 'Search radio IDs'],
    ] as const) {
      chooseCategory(tab);
      expect(screen.getByPlaceholderText(placeholder)).toBeInTheDocument();
    }
  });

  it('says RX groups are not captured, never none, and marks Referenced by partial', async () => {
    show(await archiveDm32Capture(contactsCapture()));
    chooseCategory('RX groups');
    expect(screen.getByText(/does not mean the radio has no RX groups/)).toBeInTheDocument();
    chooseCategory('Talk groups');
    expect(screen.getByText(/Partial: .*RX groups were not captured/)).toBeInTheDocument();
  });
});
