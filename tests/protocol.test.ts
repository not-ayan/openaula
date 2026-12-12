import { describe, expect, it, vi } from 'vitest';
import {
  createTransport,
  formatUsbId,
  isWiredInterface,
  isWirelessInterface,
  pickControlDevice,
} from '../src/services/transport';
import { webhid } from '../src/services/webhid';

const wiredDevice = {
  vendorId: 0x258a,
  productId: 0x010c,
  productName: 'AULA F75',
  collections: [
    {
      usagePage: 0xff00,
      featureReports: [{ reportId: 6 }],
      inputReports: [],
      outputReports: [],
    },
  ],
};

const wirelessDevice = {
  vendorId: 0x3554,
  productId: 0xfa09,
  productName: 'Compx 2.4G Receiver',
  collections: [
    {
      usagePage: 0xff02,
      featureReports: [],
      inputReports: [{ reportId: 0x13 }],
      outputReports: [{ reportId: 0x13 }],
    },
  ],
};

describe('USB id formatting', () => {
  it('formats four-digit uppercase hex ids', () => {
    expect(formatUsbId(0x258a)).toBe('0x258A');
    expect(formatUsbId(0x010c)).toBe('0x010C');
    expect(formatUsbId(0xfa09)).toBe('0xFA09');
  });
});

describe('interface detection', () => {
  it('detects the wired control interface', () => {
    expect(isWiredInterface(wiredDevice)).toBe(true);
    expect(
      isWiredInterface({
        ...wiredDevice,
        collections: [{ featureReports: [{ reportId: 5 }] }],
      }),
    ).toBe(false);
    expect(isWiredInterface({ ...wiredDevice, vendorId: 0x1234 })).toBe(false);
  });

  it('detects the wireless control interface', () => {
    expect(isWirelessInterface(wirelessDevice)).toBe(true);
    expect(
      isWirelessInterface({
        ...wirelessDevice,
        collections: [{ usagePage: 0xff01, outputReports: [{ reportId: 0x13 }] }],
      }),
    ).toBe(false);
    expect(isWirelessInterface({ ...wirelessDevice, vendorId: 0x1234 })).toBe(
      false,
    );
  });

  it('prefers wired when both links are available', () => {
    expect(pickControlDevice([wirelessDevice, wiredDevice])).toBe(wiredDevice);
    expect(pickControlDevice([wirelessDevice])).toBe(wirelessDevice);
    expect(pickControlDevice([])).toBeNull();
  });

  it('creates the matching transport', () => {
    expect(createTransport(wiredDevice)?.kind).toBe('wired');
    expect(createTransport(wirelessDevice)?.kind).toBe('wireless');
    expect(createTransport({ vendorId: 1, productId: 2, collections: [] })).toBeNull();
  });
});

describe('matrix diff and checksum', () => {
  it('reports Table 0 and Table 1 offsets with labels', () => {
    const a = new Uint8Array(1024);
    const b = new Uint8Array(1024);
    b[0] = 1;
    b[512] = 2;

    const diffs = webhid.compareDumps(a, b);
    expect(diffs).toHaveLength(2);
    expect(diffs[0]).toMatchObject({
      offsetHex: '0x000',
      offsetDec: 0,
      notes: 'Table 0 Matrix #0 [Byte 0]',
    });
    expect(diffs[1]).toMatchObject({
      offsetHex: '0x200',
      offsetDec: 512,
      notes: 'Table 1 Secondary #0 [Byte 0]',
    });
  });

  it('ignores identical arrays', () => {
    const a = new Uint8Array(1024).fill(7);
    expect(webhid.compareDumps(a, a)).toEqual([]);
  });

  it('calculates an unsigned cumulative sum', () => {
    expect(webhid.calculateChecksum(new Uint8Array([255, 1, 1]))).toBe(257);
    expect(webhid.calculateChecksum(new Uint8Array([255, 255, 255, 255]))).toBe(
      1020,
    );
  });
});

describe('controller log buffer', () => {
  it('keeps only the latest 1000 entries', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    let latest: string[] = [];
    const unsubscribe = webhid.subscribe((state) => {
      if (state.logs) latest = state.logs;
    });

    for (let i = 0; i < 1100; i++) {
      webhid.log(`entry-${i}`);
    }

    expect(latest).toHaveLength(1000);
    expect(latest[latest.length - 1]).toContain('entry-1099');

    unsubscribe();
    consoleSpy.mockRestore();
  });
});
