// Keyboard transport abstraction.
//
// The AULA F75 exposes two completely different control interfaces:
//
//  1. Wired USB  (VID 0x258A, PID 0x010C)
//     - 519-byte Feature Reports on Report ID 6.
//     - Synchronous request/response, lossless link.
//
//  2. 2.4 GHz receiver (VID 0x3554, PID 0xFA09)
//     - Vendor collection usagePage 0xFF02 / usage 0x02, Output Report ID 0x13.
//     - 20-byte packets, 14-byte payload chunks, per-packet ack, async Input Reports.
//     - Lossy RF link: requires retries, timeouts and a sleep/online probe.
//
// Protocol reference for the wireless side: TrueIG/AULA-F75-configurator
// (src/protocol.js and src/transport.js).

import { bytesToHex, debugLog, isDebugRecording } from '../debug/debugLog';

export type LinkKind = 'wired' | 'wireless';

export interface HidFilter {
  vendorId: number;
  productId: number;
}

export const WIRED_FILTER: HidFilter = { vendorId: 0x258a, productId: 0x010c };
export const WIRELESS_FILTER: HidFilter = { vendorId: 0x3554, productId: 0xfa09 };
export const HID_FILTERS: HidFilter[] = [WIRED_FILTER, WIRELESS_FILTER];

export type ProgressFn = (packet: number, total: number) => void;

export interface BatteryStatus {
  /** Percentage when the firmware reports a real level, otherwise null. */
  level: number | null;
  /** True when USB power is present. The keyboard reports 100% in this state. */
  charging: boolean;
}

export interface KeyboardTransport {
  readonly kind: LinkKind;
  readonly vendorId: number;
  readonly productId: number;
  open(): Promise<void>;
  close(): Promise<void>;
  isOnline(): Promise<boolean>;
  waitOnline(timeoutMs: number, onWait?: (elapsedMs: number) => void): Promise<boolean>;
  readBlock(layer: 0 | 1): Promise<Uint8Array>;
  writeBlock(layer: 0 | 1, data: Uint8Array, onProgress?: ProgressFn): Promise<void>;
  readBattery(): Promise<BatteryStatus | null>;
  /** 128-byte LED/settings block. Byte 26 is the knob mode on the F75. */
  readLightingBlock(): Promise<Uint8Array>;
  writeLightingBlock(data: Uint8Array): Promise<void>;
  /** 378-byte planar per-key table: R[126], G[126], B[126]. */
  readPerKeyColors(): Promise<Uint8Array>;
  writePerKeyColors(data: Uint8Array): Promise<void>;
  /** 490-byte effect palette table: 23 palettes x 7 colors x RGB + 7 tail bytes. */
  readPalettes(): Promise<Uint8Array>;
  writePalettes(data: Uint8Array): Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// Wired USB transport (existing SinoWealth feature-report protocol)
// ---------------------------------------------------------------------------

class WiredTransport implements KeyboardTransport {
  readonly kind: LinkKind = 'wired';
  readonly vendorId = WIRED_FILTER.vendorId;
  readonly productId = WIRED_FILTER.productId;

  private device: any;

  constructor(device: any) {
    this.device = device;
  }

  async open() {
    if (!this.device.opened) {
      await this.device.open();
    }
  }

  async close() {
    try {
      if (this.device?.opened) await this.device.close();
    } catch {
      /* ignore */
    }
  }

  async isOnline() {
    return true;
  }

  async waitOnline() {
    return true;
  }

  async readBlock(layer: 0 | 1): Promise<Uint8Array> {
    if (layer !== 0) {
      throw new Error('Wired link only exposes Table 0 through this interface.');
    }

    const query = new Uint8Array(519);
    query[0] = 0x83; // READ / GET FEATURE
    query[1] = 0;
    query[2] = 0;
    query[3] = 1; // 1 packet (Table 0 Base Table)
    query[4] = 0; // Packet Index 0
    query[5] = 0;
    query[6] = 2; // 512 bytes

    if (isDebugRecording()) {
      debugLog('hid-tx', 'wired-read-request', { reportId: 6, hex: bytesToHex(query) });
    }
    await this.device.sendFeatureReport(6, query);
    await sleep(20);

    const res = await this.device.receiveFeatureReport(6);
    const data = new Uint8Array(res.buffer, res.byteOffset, res.byteLength);
    if (isDebugRecording()) {
      debugLog('hid-rx', 'wired-read-response', { reportId: 6, hex: bytesToHex(data) });
    }
    const base = data[0] === 6 && data[1] === 0x83 ? 1 : 0;
    return data.slice(base + 7, base + 519);
  }

  async writeBlock(layer: 0 | 1, tableData: Uint8Array, onProgress?: ProgressFn): Promise<void> {
    if (layer !== 0) {
      throw new Error('Wired link only exposes Table 0 through this interface.');
    }
    if (tableData.length !== 512) {
      throw new Error('Table data must be exactly 512 bytes');
    }

    const query = new Uint8Array(519);
    query[0] = 0x03; // WRITE / SET FEATURE
    query[1] = 0;
    query[2] = 0;
    query[3] = 1;
    query[4] = 0;
    query[5] = 0;
    query[6] = 2;
    query.set(tableData, 7);

    if (isDebugRecording()) {
      debugLog('hid-tx', 'wired-write-request', { reportId: 6, hex: bytesToHex(query) });
    }
    await this.device.sendFeatureReport(6, query);
    onProgress?.(1, 1);
    await sleep(30);
  }

  async readBattery(): Promise<BatteryStatus | null> {
    // The wired feature-report interface exposes no battery query. USB power
    // is present, so the UI can show a charging indicator but not a percentage.
    return { level: null, charging: true };
  }

  private async readFeatureBlock(
    command: number,
    length: number,
    label: string,
  ): Promise<Uint8Array> {
    const query = new Uint8Array(519);
    query[0] = command;
    query[3] = 0x01;
    query[5] = length & 0xff;
    query[6] = (length >> 8) & 0xff;

    if (isDebugRecording()) {
      debugLog('hid-tx', `wired-${label}-read`, { command, length, reportId: 6 });
    }
    await this.device.sendFeatureReport(6, query);
    await sleep(20);

    const res = await this.device.receiveFeatureReport(6);
    const data = new Uint8Array(res.buffer, res.byteOffset, res.byteLength);
    const base = data[0] === 6 ? 1 : 0;
    const block = data.slice(base + 7, base + 7 + length);
    if (block.length !== length) {
      throw new Error(
        `Wired ${label} read returned ${block.length} bytes (expected ${length})`,
      );
    }
    if (isDebugRecording()) {
      debugLog('hid-rx', `wired-${label}-read-response`, { hex: bytesToHex(block) });
    }
    return block;
  }

  private async writeFeatureBlock(
    command: number,
    data: Uint8Array,
    label: string,
  ): Promise<void> {
    const query = new Uint8Array(519);
    query[0] = command;
    query[3] = 0x01;
    query[5] = data.length & 0xff;
    query[6] = (data.length >> 8) & 0xff;
    query.set(data, 7);

    if (isDebugRecording()) {
      debugLog('hid-tx', `wired-${label}-write`, {
        command,
        bytes: data.length,
        hex: bytesToHex(data),
      });
    }
    await this.device.sendFeatureReport(6, query);
    await sleep(30);
  }

  async readLightingBlock(): Promise<Uint8Array> {
    return this.readFeatureBlock(0x84, 128, 'lighting');
  }

  async writeLightingBlock(block: Uint8Array): Promise<void> {
    if (block.length !== 128) {
      throw new Error('Lighting block must be exactly 128 bytes');
    }
    await this.writeFeatureBlock(0x04, block, 'lighting');
  }

  async readPerKeyColors(): Promise<Uint8Array> {
    return this.readFeatureBlock(0x86, 378, 'per-key');
  }

  async writePerKeyColors(data: Uint8Array): Promise<void> {
    if (data.length !== 378) {
      throw new Error('Per-key table must be exactly 378 bytes');
    }
    await this.writeFeatureBlock(0x06, data, 'per-key');
  }

  async readPalettes(): Promise<Uint8Array> {
    return this.readFeatureBlock(0x8a, 490, 'palettes');
  }

  async writePalettes(data: Uint8Array): Promise<void> {
    if (data.length !== 490) {
      throw new Error('Palette table must be exactly 490 bytes');
    }
    await this.writeFeatureBlock(0x0a, data, 'palettes');
  }
}

// ---------------------------------------------------------------------------
// 2.4 GHz receiver transport
// ---------------------------------------------------------------------------

const DONGLE_RID = 0x13;
const CHUNK = 14;
const PACKET_SIZE = 20;

const CMD = {
  SET_MATRIX: 0x01,
  GET_MATRIX: 0x41,
  GET_ONLINE: 0x07,
  GET_STATUS: 0x4a,
  EVENT: 0x0a,
  REALTIME: 0x88,
} as const;

class DongleTransport implements KeyboardTransport {
  readonly kind: LinkKind = 'wireless';
  readonly vendorId = WIRELESS_FILTER.vendorId;
  readonly productId = WIRELESS_FILTER.productId;

  private queue: Uint8Array[] = [];
  private wake: (() => void) | null = null;
  private readonly onInputBound: (e: any) => void;
  private device: any;
  private tail: Promise<void> = Promise.resolve();

  constructor(device: any) {
    this.device = device;
    this.onInputBound = (e: any) => this.onInput(e);
  }

  // Serialize wireless operations: the transport keeps a single wake slot and a
  // single response queue, so overlapping transfers would lose packets.
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async open(): Promise<void> {
    if (!this.device.opened) {
      await this.device.open();
    }
    // Guard against duplicate listeners if connect() is invoked twice.
    this.device.removeEventListener('inputreport', this.onInputBound);
    this.device.addEventListener('inputreport', this.onInputBound);
  }

  async close(): Promise<void> {
    try {
      this.device?.removeEventListener('inputreport', this.onInputBound);
    } catch {
      /* ignore */
    }
    try {
      if (this.device?.opened) await this.device.close();
    } catch {
      /* ignore */
    }
  }

  async isOnline(): Promise<boolean> {
    return this.exclusive(async () => {
      try {
        const res = await this.readAll(CMD.GET_ONLINE, 0, 2);
        return !!res.length && res[0] === 1;
      } catch {
        return false;
      }
    });
  }

  async waitOnline(timeoutMs: number, onWait?: (elapsedMs: number) => void): Promise<boolean> {
    const start = performance.now();
    let lastNotify = 0;
    while (performance.now() - start < timeoutMs) {
      if (await this.isOnline()) return true;
      const elapsed = performance.now() - start;
      if (onWait && elapsed - lastNotify >= 1000) {
        lastNotify = elapsed;
        onWait(elapsed);
      }
      await sleep(300);
    }
    return await this.isOnline();
  }

  async readBlock(layer: 0 | 1): Promise<Uint8Array> {
    return this.exclusive(async () => {
      const data = await this.readAll(CMD.GET_MATRIX, layer, 3);
      if (data.length !== 512) {
        throw new Error(`Wireless matrix read returned ${data.length} bytes (expected 512)`);
      }
      return data;
    });
  }

  async writeBlock(layer: 0 | 1, data: Uint8Array, onProgress?: ProgressFn): Promise<void> {
    if (layer === 0 && data.length !== 512) {
      throw new Error('Table 0 data must be exactly 512 bytes');
    }
    if (layer === 1 && data.length !== 504 && data.length !== 512) {
      throw new Error('Table 1 data must be 504 or 512 bytes');
    }
    await this.exclusive(async () => {
      await this.writeCmd(CMD.SET_MATRIX, data, layer, onProgress, 5);
      // Let the MCU commit the block to EEPROM before any read-back verification,
      // matching the upstream configurator's 60 ms settle delay.
      await sleep(60);
    });
  }

  async readBattery(): Promise<BatteryStatus | null> {
    return this.exclusive(async () => {
      try {
        const res = await this.readAll(CMD.GET_STATUS, 0, 1);
        if (!res.length) return null;

        const rawLevel = res[0];
        const state = res.length > 1 ? res[1] : 0x01;
        const charging = state === 0x10;
        const level =
          !charging && rawLevel >= 1 && rawLevel <= 100 ? rawLevel : null;

        if (isDebugRecording()) {
          debugLog('hid-rx', 'battery-status', {
            rawLevel,
            state,
            level,
            charging,
          });
        }

        return { level, charging };
      } catch {
        /* battery is optional */
        return null;
      }
    });
  }

  async readLightingBlock(): Promise<Uint8Array> {
    return this.exclusive(async () => {
      const data = await this.readAll(0x44, 0, 3); // GET lighting settings block
      if (data.length < 128) {
        throw new Error(`Wireless lighting read returned ${data.length} bytes (expected 128)`);
      }
      if (isDebugRecording()) {
        debugLog('hid-rx', 'dongle-lighting-read', { hex: bytesToHex(data.slice(0, 128)) });
      }
      return data.slice(0, 128);
    });
  }

  async writeLightingBlock(data: Uint8Array): Promise<void> {
    if (data.length !== 128) {
      throw new Error('Lighting block must be exactly 128 bytes');
    }
    await this.exclusive(async () => {
      if (isDebugRecording()) {
        debugLog('hid-tx', 'dongle-lighting-write', { hex: bytesToHex(data) });
      }
      await this.writeCmd(0x04, data, 0, undefined, 5); // SET lighting settings block
      // The keyboard is busy saving to flash after a write; reads immediately
      // afterwards are commonly lost over the RF link.
      await sleep(500);
    });
  }

  async readPerKeyColors(): Promise<Uint8Array> {
    return this.exclusive(async () => {
      const data = await this.readAll(0x42, 0, 3); // GET per-key colors
      if (data.length < 378) {
        throw new Error(
          `Wireless per-key read returned ${data.length} bytes (expected 378)`,
        );
      }
      if (isDebugRecording()) {
        debugLog('hid-rx', 'dongle-per-key-read', {
          bytes: 378,
          hex: bytesToHex(data.slice(0, 378)),
        });
      }
      return data.slice(0, 378);
    });
  }

  async writePerKeyColors(data: Uint8Array): Promise<void> {
    if (data.length !== 378) {
      throw new Error('Per-key table must be exactly 378 bytes');
    }
    await this.exclusive(async () => {
      if (isDebugRecording()) {
        debugLog('hid-tx', 'dongle-per-key-write', { bytes: 378 });
      }
      await this.writeCmd(0x02, data, 0, undefined, 5); // SET per-key colors
      await sleep(500);
    });
  }

  async readPalettes(): Promise<Uint8Array> {
    return this.exclusive(async () => {
      const data = await this.readAll(0x49, 0, 3); // GET effect palettes
      if (data.length < 490) {
        throw new Error(
          `Wireless palette read returned ${data.length} bytes (expected 490)`,
        );
      }
      if (isDebugRecording()) {
        debugLog('hid-rx', 'dongle-palettes-read', { bytes: 490 });
      }
      return data.slice(0, 490);
    });
  }

  async writePalettes(data: Uint8Array): Promise<void> {
    if (data.length !== 490) {
      throw new Error('Palette table must be exactly 490 bytes');
    }
    await this.exclusive(async () => {
      if (isDebugRecording()) {
        debugLog('hid-tx', 'dongle-palettes-write', { bytes: 490 });
      }
      await this.writeCmd(0x09, data, 0, undefined, 5); // SET effect palettes
      await sleep(500);
    });
  }

  // --- packet layer --------------------------------------------------------

  private build(cmd: number, total: number, idx: number, subLen: number, data?: Uint8Array): Uint8Array {
    const p = new Uint8Array(PACKET_SIZE);
    p[0] = DONGLE_RID;
    p[1] = cmd;
    p[2] = total;
    p[3] = idx;
    p[4] = subLen;
    if (data) p.set(data.subarray(0, CHUNK), 5);

    let sum = 0;
    for (let i = 0; i < 19; i++) sum += p[i];
    p[19] = sum & 0xff;
    return p;
  }

  private send(p: Uint8Array): Promise<void> {
    // HID prepends the Report ID, so the report payload excludes byte 0.
    return this.device.sendReport(DONGLE_RID, p.slice(1));
  }

  private onInput(e: any): void {
    if (e.reportId !== DONGLE_RID) return;

    const data = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    const r = new Uint8Array(PACKET_SIZE);
    r[0] = DONGLE_RID;
    r.set(data.subarray(0, 19), 1);

    if (r[1] === CMD.EVENT) {
      // Unsolicited online/asleep notification from the keyboard. It is not part
      // of any command/ack exchange, so it must never enter the response queue.
      return;
    }

    // Realtime animation echoes are fire-and-forget and must not pollute the queue.
    if ((r[1] & 0x7f) === (CMD.REALTIME & 0x7f)) return;

    // Bound stray/unsolicited reports so a noisy RF link cannot grow the queue
    // without limit between operations.
    if (this.queue.length >= 256) {
      this.queue.splice(0, this.queue.length - 255);
    }
    this.queue.push(r);
    if (this.wake) {
      const wake = this.wake;
      this.wake = null;
      wake();
    }
  }

  private async recv(cmd: number, timeout = 1000): Promise<Uint8Array | null> {
    const end = performance.now() + timeout;
    for (;;) {
      const i = this.queue.findIndex((r) => (r[1] & 0x7f) === cmd);
      if (i >= 0) return this.queue.splice(i, 1)[0];

      const left = end - performance.now();
      if (left <= 0) return null;

      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.wake = null;
          resolve();
        }, left);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  private async readAll(cmd: number, sub = 0, tries = 3): Promise<Uint8Array> {
    for (let attempt = 1; attempt <= tries; attempt++) {
      this.queue = [];
      if (isDebugRecording()) {
        debugLog('hid-tx', 'dongle-read-request', { cmd, sub, attempt });
      }
      await this.send(this.build(cmd, 1, 0, sub << 4));

      const parts = new Map<number, Uint8Array>();
      for (;;) {
        const r = await this.recv(cmd);
        if (!r || (r[1] & 0x80) || (r[2] & 0x80)) break;

        const total = r[2] & 0x7f;
        const idx = r[3];
        const len = Math.min(r[4] & 0x0f, CHUNK);
        parts.set(idx, r.slice(5, 5 + len));

        if (idx + 1 >= total) {
          if (parts.size === total) {
            let size = 0;
            for (let k = 0; k < total; k++) size += parts.get(k)?.length ?? 0;

            const out = new Uint8Array(size);
            let offset = 0;
            for (let k = 0; k < total; k++) {
              const part = parts.get(k);
              if (!part) break;
              out.set(part, offset);
              offset += part.length;
            }
            if (isDebugRecording()) {
              debugLog('hid-rx', 'dongle-read-response', {
                cmd,
                bytes: out.length,
                hex: bytesToHex(out),
              });
            }
            return out;
          }
          break;
        }
      }

      if (attempt < tries) await sleep(100);
    }
    throw new Error('Wireless read failed after retries (keyboard may be asleep or out of range)');
  }

  private async writeCmd(
    cmd: number,
    data: Uint8Array,
    sub = 0,
    onProgress?: ProgressFn,
    tries = 5,
  ): Promise<void> {
    const total = Math.ceil(data.length / CHUNK);
    this.queue = [];
    if (isDebugRecording()) {
      debugLog('hid-tx', 'dongle-write-start', {
        cmd,
        sub,
        bytes: data.length,
        packets: total,
        hex: bytesToHex(data),
      });
    }

    for (let idx = 0; idx < total; idx++) {
      const chunk = data.subarray(idx * CHUNK, (idx + 1) * CHUNK);
      const packet = this.build(cmd, total, idx, (sub << 4) | chunk.length, chunk);

      let acked = false;
      for (let attempt = 1; attempt <= tries && !acked; attempt++) {
        await this.send(packet);
        const r = await this.recv(cmd);
        acked = !!r && !(r[2] & 0x80) && r[3] === idx;
        if (!acked && attempt < tries) {
          await sleep(100);
        }
      }

      if (!acked) {
        throw new Error(`Wireless write failed at packet ${idx + 1}/${total}`);
      }

      onProgress?.(idx + 1, total);
    }

    if (isDebugRecording()) {
      debugLog('hid-rx', 'dongle-write-complete', { cmd, sub, packets: total });
    }
  }
}

// ---------------------------------------------------------------------------
// Detection helpers
// ---------------------------------------------------------------------------

export function isWiredInterface(device: any): boolean {
  if (device?.vendorId !== WIRED_FILTER.vendorId || device?.productId !== WIRED_FILTER.productId) {
    return false;
  }
  return (device.collections || []).some((collection: any) =>
    (collection.featureReports || []).some((report: any) => report.reportId === 6),
  );
}

export function isWirelessInterface(device: any): boolean {
  if (device?.vendorId !== WIRELESS_FILTER.vendorId || device?.productId !== WIRELESS_FILTER.productId) {
    return false;
  }
  return (device.collections || []).some(
    (collection: any) =>
      collection.usagePage === 0xff02 &&
      (collection.outputReports || []).some((report: any) => report.reportId === DONGLE_RID),
  );
}

export function createTransport(device: any): KeyboardTransport | null {
  if (isWirelessInterface(device)) return new DongleTransport(device);
  if (isWiredInterface(device)) return new WiredTransport(device);
  return null;
}

export function pickControlDevice(devices: any[]): any | null {
  // Prefer the wired interface when both links are present: it is lossless and
  // exposes the full feature set (including RGB). Fall back to the 2.4 GHz
  // receiver, which only exposes the chunked vendor protocol.
  return devices.find(isWiredInterface) ?? devices.find(isWirelessInterface) ?? null;
}

export function formatUsbId(value: number): string {
  return `0x${value.toString(16).toUpperCase().padStart(4, '0')}`;
}
