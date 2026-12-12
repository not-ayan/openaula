import {
  encodeKeyRecordBytes,
  parseKeyRecordUsage,
  sleepSecondsToUnits,
  type KeyRecord,
} from '../types/hid';
import { bytesToHex, debugLog, isDebugRecording } from '../debug/debugLog';
import {
  HID_FILTERS,
  createTransport,
  pickControlDevice,
  formatUsbId,
  type KeyboardTransport,
  type LinkKind,
} from './transport';

export interface WebHIDState {
  isConnected: boolean;
  isConnecting: boolean;
  deviceName: string;
  detectedModel: string;
  vendorId: string;
  productId: string;
  linkKind: LinkKind | null;
  battery: number | null;
  batteryCharging: boolean;
  knobMode: number;
  winLocked: boolean;
  sleepTimerUnits: number;
  matrixData: Uint8Array | null;
  /** True when the upper 512-byte table (Table 1) was actually read. */
  table1Available: boolean;
  records: Map<number, KeyRecord>;
  modifiedCount: number;
  fnRecords: Map<number, KeyRecord>;
  fnModifiedCount: number;
  logs: string[];
}

export const PRISTINE_STAGE5_MATRIX: [number[], number[]] = [
  [0, 0, 0, 41, 0, 0, 0, 53, 0, 0, 0, 43, 0, 0, 0, 57, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 30, 0, 0, 0, 20, 0, 0, 0, 4, 0, 0, 0, 29, 0, 8, 0, 0, 0, 0, 0, 58, 0, 0, 0, 31, 0, 0, 0, 26, 0, 0, 0, 22, 0, 0, 0, 27, 0, 4, 0, 0, 0, 0, 0, 59, 0, 0, 0, 32, 0, 0, 0, 8, 0, 0, 0, 7, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0, 60, 0, 0, 0, 33, 0, 0, 0, 21, 0, 0, 0, 9, 0, 0, 0, 25, 0, 0, 0, 0, 0, 0, 0, 61, 0, 0, 0, 34, 0, 0, 0, 23, 0, 0, 0, 10, 0, 0, 0, 5, 0, 0, 0, 44, 0, 0, 0, 62, 0, 0, 0, 35, 0, 0, 0, 28, 0, 0, 0, 11, 0, 0, 0, 17, 0, 0, 0, 0, 0, 0, 0, 63, 0, 0, 0, 36, 0, 0, 0, 24, 0, 0, 0, 13, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0, 64, 0, 0, 0, 37, 0, 0, 0, 12, 0, 0, 0, 14, 0, 0, 0, 54, 13, 0, 0, 0, 0, 0, 0, 65, 0, 0, 0, 38, 0, 0, 0, 18, 0, 0, 0, 15, 0, 0, 0, 55, 0, 16, 0, 0, 0, 0, 0, 66, 0, 0, 0, 39, 0, 0, 0, 19, 0, 0, 0, 51, 0, 0, 0, 56, 0, 0, 0, 0, 0, 0, 0, 67, 0, 0, 0, 45, 0, 0, 0, 47, 0, 0, 0, 52, 0, 32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 68, 0, 0, 0, 46, 0, 0, 0, 48, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 80, 0, 0, 0, 70, 0, 0, 0, 42, 0, 0, 0, 49, 0, 0, 0, 40, 0, 0, 0, 82, 0, 0, 0, 81, 7, 0, 0, 29, 0, 0, 0, 76, 0, 0, 0, 75, 0, 0, 0, 78, 0, 0, 0, 77, 0, 0, 0, 79, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 90, 165],
  [0, 0, 0, 41, 0, 0, 0, 53, 0, 0, 0, 43, 0, 0, 0, 57, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 30, 0, 0, 0, 20, 0, 0, 0, 4, 0, 0, 0, 29, 0, 4, 0, 0, 2, 0, 0, 112, 0, 0, 0, 31, 0, 0, 0, 26, 0, 0, 0, 22, 0, 0, 0, 27, 0, 8, 0, 0, 2, 0, 0, 111, 0, 0, 0, 32, 0, 0, 0, 8, 0, 0, 0, 7, 0, 0, 0, 6, 0, 0, 0, 0, 0, 8, 0, 43, 0, 0, 0, 33, 0, 0, 0, 21, 0, 0, 0, 9, 0, 0, 0, 25, 0, 0, 0, 0, 0, 8, 0, 11, 0, 0, 0, 34, 0, 0, 0, 23, 0, 0, 0, 10, 0, 0, 0, 5, 0, 0, 0, 44, 8, 3, 2, 0, 0, 0, 0, 35, 0, 0, 0, 28, 0, 0, 0, 11, 0, 0, 0, 17, 0, 0, 0, 0, 8, 3, 1, 0, 0, 0, 0, 36, 0, 0, 0, 24, 0, 0, 0, 13, 0, 0, 0, 16, 0, 0, 0, 0, 2, 0, 0, 182, 0, 0, 0, 37, 0, 0, 0, 12, 0, 0, 0, 14, 0, 0, 0, 54, 13, 0, 0, 0, 2, 0, 0, 205, 0, 0, 0, 38, 0, 0, 0, 18, 0, 0, 0, 15, 0, 0, 0, 55, 0, 16, 0, 0, 2, 0, 0, 181, 0, 0, 0, 39, 0, 0, 0, 19, 0, 0, 0, 51, 0, 0, 0, 56, 0, 0, 0, 0, 2, 0, 0, 226, 0, 0, 0, 45, 0, 0, 0, 47, 0, 0, 0, 52, 0, 32, 0, 0, 0, 0, 0, 0, 2, 0, 0, 234, 0, 0, 0, 46, 0, 0, 0, 48, 0, 0, 0, 50, 0, 0, 0, 100, 0, 0, 0, 80, 2, 0, 0, 233, 0, 0, 0, 42, 0, 0, 0, 49, 0, 0, 0, 40, 0, 0, 0, 82, 0, 0, 0, 81, 7, 0, 0, 29, 0, 0, 0, 76, 0, 0, 0, 75, 0, 0, 0, 78, 0, 0, 0, 77, 0, 0, 0, 79, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 90, 165]
];

export interface DiffEntry {
  offsetHex: string;
  offsetDec: number;
  valA: string;
  valB: string;
  notes: string;
}

const MAX_CONTROLLER_LOGS = 1000;

class WebHIDController {
  private device: any = null;
  private transport: KeyboardTransport | null = null;
  private listeners: ((state: Partial<WebHIDState>) => void)[] = [];
  private logs: string[] = [];
  private connectedBaseline: Uint8Array | null = null; // First read = baseline (no false positives)
  private connectedFnBaseline: Uint8Array | null = null;
  private table1Available = false;
  private hidNav: any = null;
  private disconnectBound: ((e: any) => void) | null = null;
  private connecting = false;
  private batteryTimer: number | null = null;

  public get linkKind(): LinkKind | null {
    return this.transport?.kind ?? null;
  }

  public get hasTable1(): boolean {
    return this.table1Available;
  }

  public getDevice(): any {
    return this.device;
  }

  public log(msg: string) {
    const timestamp = new Date().toLocaleTimeString();
    const logLine = `[${timestamp}] ${msg}`;
    this.logs.push(logLine);
    if (this.logs.length > MAX_CONTROLLER_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_CONTROLLER_LOGS);
    }
    console.log(logLine);
    if (isDebugRecording()) {
      debugLog('controller', msg);
    }
    this.notify({ logs: [...this.logs] });
  }

  public subscribe(fn: (state: Partial<WebHIDState>) => void) {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter(l => l !== fn);
    };
  }

  private notify(state: Partial<WebHIDState>) {
    this.listeners.forEach(fn => fn(state));
  }

  private attachDisconnectListener(hidNav: any) {
    if (this.hidNav === hidNav && this.disconnectBound) return;
    this.detachDisconnectListener();
    this.hidNav = hidNav;
    this.disconnectBound = (event: any) => {
      if (!this.device || event.device !== this.device) return;
      this.log('Keyboard disconnected. Reconnect to resume configuration.');
      void this.closeTransport().then(() => {
        this.notify({
          isConnected: false,
          linkKind: null,
          battery: null,
          batteryCharging: false,
          table1Available: false,
        });
      });
    };
    hidNav.addEventListener('disconnect', this.disconnectBound);
  }

  private detachDisconnectListener() {
    try {
      if (this.hidNav && this.disconnectBound) {
        this.hidNav.removeEventListener('disconnect', this.disconnectBound);
      }
    } catch {
      /* ignore */
    }
    this.hidNav = null;
    this.disconnectBound = null;
  }

  private async closeTransport(): Promise<void> {
    this.stopBatteryPolling();
    const transport = this.transport;
    this.transport = null;
    this.device = null;
    this.table1Available = false;
    this.connectedBaseline = null;
    this.connectedFnBaseline = null;
    if (transport) {
      try {
        await transport.close();
      } catch {
        /* ignore */
      }
    }
  }

  public async disconnect(): Promise<void> {
    await this.closeTransport();
    this.notify({
      isConnected: false,
      linkKind: null,
      battery: null,
      batteryCharging: false,
      table1Available: false,
    });
  }

  public async refreshBattery(): Promise<void> {
    if (!this.transport) return;

    try {
      const status = await this.transport.readBattery();
      if (!status) return;
      this.notify({
        battery: status.level,
        batteryCharging: status.charging,
      });
      debugLog('controller', 'battery-status', status);
    } catch (err: any) {
      this.log(`Battery read failed: ${err.message}`);
    }
  }

  private startBatteryPolling() {
    this.stopBatteryPolling();
    // Wired mode has no battery query and always reports USB power.
    if (this.transport?.kind !== 'wireless') return;

    this.batteryTimer = window.setInterval(() => {
      void this.refreshBattery();
    }, 60000);
  }

  private stopBatteryPolling() {
    if (this.batteryTimer !== null) {
      window.clearInterval(this.batteryTimer);
      this.batteryTimer = null;
    }
  }

  public async refreshDeviceSettings(): Promise<void> {
    const transport = this.transport;
    if (!transport) return;

    try {
      const block = await transport.readLightingBlock();
      if (block.length < 27) return;
      this.notify({
        knobMode: block[26] === 1 ? 1 : 0,
        winLocked: block[15] === 1,
        sleepTimerUnits: block[24] ?? 0,
      });
      debugLog('rgb', 'device-settings-read', {
        knobMode: block[26],
        winLocked: block[15],
        sleepTimerUnits: block[24],
      });
    } catch (err: any) {
      this.log(`Device settings read failed: ${err.message}`);
    }
  }

  // Backwards-compatible alias used by the diagnostics capture panel.
  public async refreshKnobMode(): Promise<void> {
    await this.refreshDeviceSettings();
  }

  public setDeviceModel(model: string) {
    if (model) this.notify({ detectedModel: model });
  }

  private async updateLightingBlockByte(
    offset: number,
    value: number,
    label: string,
  ): Promise<boolean> {
    const transport = this.transport;
    if (!transport) {
      this.log(`Cannot change ${label.toLowerCase()}: device not connected.`);
      return false;
    }

    try {
      await this.requireOnline();

      for (let attempt = 1; attempt <= 2; attempt++) {
        const block = await transport.readLightingBlock();
        if (block.length <= offset) {
          throw new Error(`Lighting block too short (${block.length} bytes)`);
        }

        block[offset] = value;
        await transport.writeLightingBlock(block);
        await new Promise((resolve) => setTimeout(resolve, 60));

        const verified = await transport.readLightingBlock();
        if (verified[offset] === value) {
          debugLog('rgb', 'lighting-byte-set', { offset, value, label });
          return true;
        }

        if (attempt < 2) {
          this.log(`${label} read-back mismatch. Retrying...`);
        }
      }

      throw new Error(`${label} read-back verification failed`);
    } catch (err: any) {
      this.log(`${label} change failed: ${err.message}`);
      return false;
    }
  }

  public async setKnobMode(mode: 0 | 1): Promise<boolean> {
    const normalized = mode === 1 ? 1 : 0;
    const updated = await this.updateLightingBlockByte(26, normalized, 'Knob mode');
    if (!updated) return false;

    this.notify({ knobMode: normalized });
    this.log(
      `Knob mode set to ${normalized === 0 ? 'Volume / Media' : 'Lighting / RGB'}.`,
    );
    return true;
  }

  public async setSleepTimer(seconds: number): Promise<boolean> {
    const units = sleepSecondsToUnits(seconds);
    const updated = await this.updateLightingBlockByte(24, units, 'Sleep timer');
    if (!updated) return false;

    this.notify({ sleepTimerUnits: units });
    this.log(
      units === 0
        ? 'Sleep timer disabled.'
        : `Sleep timer set to ${units * 30} seconds (${units} × 30s).`,
    );
    return true;
  }

  public async setWindowsKeyLock(locked: boolean): Promise<boolean> {
    const value = locked ? 1 : 0;
    const updated = await this.updateLightingBlockByte(
      15,
      value,
      'Windows key lock',
    );
    if (!updated) return false;

    this.notify({ winLocked: locked });
    this.log(`Windows key lock ${locked ? 'enabled' : 'disabled'}.`);
    return true;
  }

  public async connect(): Promise<boolean> {
    this.log('Connect requested by user.');
    if (this.connecting) {
      this.log('Connection already in progress. Finish the device picker first.');
      return false;
    }

    this.connecting = true;
    this.notify({ isConnecting: true });
    let resetConnection = false;

    try {
      const hidNav = (navigator as any).hid;
      if (!hidNav) {
        throw new Error('WebHID is not supported in this browser. Use Chrome, Edge, or Brave.');
      }

      this.attachDisconnectListener(hidNav);

      this.log('Checking existing authorized HID devices (USB 0x258A:0x010C / 2.4 GHz 0x3554:0xFA09)...');
      const existing = await hidNav.getDevices();
      let matched = pickControlDevice(existing);

      if (!matched) {
        this.log('Requesting HID device picker (AULA F75 USB or 2.4 GHz receiver)...');
        const devices = await hidNav.requestDevice({ filters: HID_FILTERS });

        if (!devices || devices.length === 0) {
          this.log('No device selected in the picker. Existing connection, if any, was left untouched.');
          return false;
        }

        // Granting one interface usually authorizes the whole physical device.
        // Re-scan the authorized list so the vendor control collection is found
        // even if the user picked the keyboard interface in the chooser.
        const granted = await hidNav.getDevices();
        matched = pickControlDevice([...devices, ...granted]);
      }

      if (!matched) {
        throw new Error('The selected device is not a supported AULA F75 control interface (USB 0x258A:0x010C or 2.4 GHz 0x3554:0xFA09).');
      }

      // Close the previous link only after the picker has completed. Closing
      // before `requestDevice()` can consume time/activation and make the
      // Connect button appear unresponsive.
      await this.closeTransport();
      resetConnection = true;

      const transport = createTransport(matched);
      if (!transport) {
        throw new Error('No compatible transport found for the selected interface.');
      }

      this.device = matched;
      this.transport = transport;
      this.connectedBaseline = null;
      this.connectedFnBaseline = null;
      this.table1Available = false;

      if (isDebugRecording()) {
        debugLog('session', 'connect', {
          productName: matched.productName,
          vendorId: formatUsbId(transport.vendorId),
          productId: formatUsbId(transport.productId),
          linkKind: transport.kind,
        });
      }

      const usagePages = [
        ...new Set(
          (matched.collections || []).map((c: any) => `0x${(c.usagePage ?? 0).toString(16)}`),
        ),
      ].join(', ');
      this.log(
        `Control interface: ${(matched.collections || []).length} collection(s), usage pages [${usagePages || 'unknown'}].`,
      );

      this.log(
        transport.kind === 'wireless'
          ? 'Opening 2.4 GHz receiver control interface...'
          : 'Opening USB WebHID interface...',
      );
      await transport.open();

      const linkLabel = transport.kind === 'wireless' ? '2.4 GHz receiver' : 'USB cable';
      this.log(`Successfully opened ${matched.productName || 'AULA F75'} over ${linkLabel}.`);

      if (transport.kind === 'wireless') {
        const online = await transport.isOnline();
        if (!online) {
          this.log('Keyboard is asleep. Press any key on the keyboard to wake it...');
          const woke = await transport.waitOnline(6000, (elapsed) =>
            this.log(`Still waiting for the keyboard to wake (${Math.round(elapsed / 1000)}s)...`),
          );
          if (!woke) {
            this.log('Keyboard did not respond to the wake probe. You can press a key and refresh.');
          }
        }
      }

      const battery = await transport.readBattery();

      this.notify({
        isConnected: true,
        deviceName: matched.productName || (transport.kind === 'wireless' ? 'AULA F75 (2.4 GHz)' : 'AULA F75'),
        detectedModel:
          transport.kind === 'wireless'
            ? 'AULA F75'
            : matched.productName || 'AULA F75',
        vendorId: formatUsbId(transport.vendorId),
        productId: formatUsbId(transport.productId),
        linkKind: transport.kind,
        battery: battery?.level ?? null,
        batteryCharging: battery?.charging ?? false,
      });

      await this.readMatrixData();
      await this.refreshDeviceSettings();
      this.startBatteryPolling();
      return true;
    } catch (err: any) {
      if (resetConnection) {
        await this.closeTransport();
        this.notify({
          isConnected: false,
          linkKind: null,
          battery: null,
          batteryCharging: false,
          table1Available: false,
        });
      }
      this.log(`Connection error: ${err.message}`);
      alert(
        `Connection failed: ${err.message}\n\nTips:\n1. Close official AULA software if running.\n2. Connect via USB cable, or plug in the 2.4 GHz receiver and wake the keyboard with a keypress.\n3. Re-plug the device and try again.`,
      );
      return false;
    } finally {
      this.connecting = false;
      this.notify({ isConnecting: false });
    }
  }

  private assertLayerEditable(layer: 0 | 1) {
    if (layer === 1 && this.transport?.kind !== 'wireless') {
      throw new Error('Fn-layer editing requires the 2.4 GHz receiver link.');
    }
  }

  public async readTable(layer: 0 | 1): Promise<Uint8Array> {
    if (!this.transport) {
      throw new Error('Device not connected');
    }
    this.assertLayerEditable(layer);

    const data = await this.transport.readBlock(layer);
    if (layer === 0 && data.length !== 512) {
      throw new Error(`Table 0 read returned ${data.length} bytes (expected 512)`);
    }
    if (layer === 1 && data.length < 504) {
      throw new Error(`Table 1 read returned ${data.length} bytes (expected at least 504)`);
    }

    if (layer === 0 && !this.connectedBaseline) {
      this.connectedBaseline = new Uint8Array(data);
    }
    if (layer === 1 && !this.connectedFnBaseline) {
      this.connectedFnBaseline = new Uint8Array(data);
    }
    return data;
  }

  // Read Table 0 (512 bytes) through the active transport.
  public async readBaseTable(): Promise<Uint8Array> {
    return this.readTable(0);
  }

  public async writeTableVerified(layer: 0 | 1, data: Uint8Array): Promise<boolean> {
    if (!this.transport) {
      throw new Error('Device not connected');
    }
    this.assertLayerEditable(layer);

    if (layer === 0 && data.length !== 512) {
      throw new Error('Table 0 data must be exactly 512 bytes');
    }
    if (layer === 1 && data.length !== 504) {
      throw new Error('Table 1 data must be exactly 504 bytes');
    }

    try {
      await this.requireOnline();
      await this.transport.writeBlock(layer, data);
      const readBack = await this.transport.readBlock(layer);
      if (!this.bytesEqual(readBack.slice(0, data.length), data)) {
        throw new Error(`Table ${layer} read-back verification failed`);
      }
      await this.readMatrixData();
      this.log(`Table ${layer} written and verified in one transaction.`);
      return true;
    } catch (err: any) {
      this.log(`Table ${layer} write failed: ${err.message}`);
      return false;
    }
  }

  public get isWired(): boolean {
    return this.transport?.kind === 'wired';
  }

  public async readLightingBlock(): Promise<Uint8Array> {
    if (!this.transport) throw new Error('Device not connected');
    return this.transport.readLightingBlock();
  }

  public async writeLightingBlock(data: Uint8Array): Promise<void> {
    if (!this.transport) throw new Error('Device not connected');
    await this.transport.writeLightingBlock(data);
  }

  public async readPerKeyColors(): Promise<Uint8Array> {
    if (!this.transport) throw new Error('Device not connected');
    return this.transport.readPerKeyColors();
  }

  public async writePerKeyColors(data: Uint8Array): Promise<void> {
    if (!this.transport) throw new Error('Device not connected');
    await this.transport.writePerKeyColors(data);
  }

  public async readPalettes(): Promise<Uint8Array> {
    if (!this.transport) throw new Error('Device not connected');
    return this.transport.readPalettes();
  }

  public async writePalettes(data: Uint8Array): Promise<void> {
    if (!this.transport) throw new Error('Device not connected');
    await this.transport.writePalettes(data);
  }

  // Restore a full 1024-byte dump. Table 0 is always written. Table 1 is only
  // writable over the 2.4 GHz link; the wired feature-report interface exposes
  // Table 0, so upper-half data is reported as skipped rather than silently lost.
  public async writeMatrixData(matrix1024: Uint8Array): Promise<boolean> {
    const transport = this.transport;
    if (!transport) {
      throw new Error('Device not connected');
    }
    if (matrix1024.length !== 1024) {
      throw new Error('Matrix data must be exactly 1024 bytes');
    }

    try {
      await this.requireOnline();

      const table0 = matrix1024.slice(0, 512);
      const table1 = matrix1024.slice(512, 1024);

      if (isDebugRecording()) {
        debugLog('matrix', 'restore', {
          linkKind: transport.kind,
          table0Hex: bytesToHex(table0),
          table1Hex: bytesToHex(table1),
        });
      }

      this.log('Restoring Table 0 (512 bytes)...');
      await transport.writeBlock(0, table0);
      const readBack0 = await transport.readBlock(0);
      if (!this.bytesEqual(readBack0, table0)) {
        throw new Error('Table 0 read-back verification failed');
      }

      if (transport.kind === 'wireless') {
        this.log('Restoring Table 1 (512 bytes)...');
        await transport.writeBlock(1, table1);
        const readBack1 = await transport.readBlock(1);
        if (!this.bytesEqual(readBack1, table1)) {
          throw new Error('Table 1 read-back verification failed');
        }
      } else if (table1.some((byte) => byte !== 0)) {
        this.log(
          'Wired link: Table 1 is not exposed by the feature-report interface. Only Table 0 was restored; non-zero Table 1 data in the backup was skipped.',
        );
      } else {
        this.log('Wired link: Table 1 is not exposed. Only Table 0 was restored.');
      }

      await this.readMatrixData();
      this.log('Raw matrix restore completed and verified.');
      return true;
    } catch (err: any) {
      this.log(`RESTORE ERROR: ${err.message}`);
      return false;
    }
  }

  private bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  private async requireOnline(): Promise<void> {
    if (this.transport?.kind === 'wireless') {
      const online = await this.transport.isOnline();
      if (!online) {
        throw new Error('Keyboard is asleep over 2.4 GHz. Press any key on the keyboard and retry.');
      }
    }
  }

  public async readMatrixData(): Promise<Uint8Array | null> {
    if (!this.transport) {
      this.log('Cannot read matrix: Device not connected');
      return null;
    }

    try {
      if (this.transport.kind === 'wireless') {
        const online = await this.transport.isOnline();
        if (!online) {
          this.log('Keyboard is asleep over 2.4 GHz. Press any key on the keyboard, then refresh.');
          return null;
        }
      }

      this.log('Reading base 512-byte matrix table...');
      const baseTable = await this.readBaseTable();

      if (isDebugRecording()) {
        debugLog('matrix', 'table0-read', { hex: bytesToHex(baseTable) });
      }

      // First read after connect = save as baseline (no false positives)
      if (!this.connectedBaseline) {
        this.connectedBaseline = new Uint8Array(baseTable);
        this.log('Baseline captured: first read saved as stock reference.');
      }

      const records = new Map<number, KeyRecord>();
      let modifiedCount = 0;

      for (let idx = 0; idx < 128; idx++) {
        const offset = idx * 4;
        const bytes: [number, number, number, number] = [
          baseTable[offset],
          baseTable[offset + 1],
          baseTable[offset + 2],
          baseTable[offset + 3]
        ];

        const baselineBytes: [number, number, number, number] = [
          this.connectedBaseline[offset],
          this.connectedBaseline[offset + 1],
          this.connectedBaseline[offset + 2],
          this.connectedBaseline[offset + 3]
        ];

        const hidUsage = parseKeyRecordUsage(bytes);
        const originalUsage = parseKeyRecordUsage(baselineBytes);

        // Only flag as modified if bytes differ from the connected baseline
        if (bytes[0] !== baselineBytes[0] || bytes[1] !== baselineBytes[1] ||
            bytes[2] !== baselineBytes[2] || bytes[3] !== baselineBytes[3]) {
          modifiedCount++;
        }

        records.set(idx, {
          matrixIdx: idx,
          hidUsage,
          originalUsage,
          bytes,
          originalBytes: baselineBytes,
        });
      }

      const full1024 = new Uint8Array(1024);
      full1024.set(baseTable, 0);

      // The wireless receiver exposes Table 1 (Fn / secondary layer) directly.
      // The wired feature-report interface used by this app only returns Table 0.
      this.table1Available = false;
      let layer1Data: Uint8Array | null = null;
      if (this.transport.kind === 'wireless') {
        try {
          layer1Data = await this.transport.readBlock(1);
          full1024.set(layer1Data, 512);
          this.table1Available = true;
          this.log('Secondary 512-byte table (Table 1) loaded over 2.4 GHz.');
        } catch (err: any) {
          this.log(`Table 1 read skipped: ${err.message}`);
        }
      }

      const fnRecords = new Map<number, KeyRecord>();
      let fnModifiedCount = 0;

      if (layer1Data) {
        if (!this.connectedFnBaseline) {
          this.connectedFnBaseline = new Uint8Array(layer1Data);
          this.log('Fn-layer baseline captured from the first Table 1 read.');
        }

        for (let idx = 0; idx < 128; idx++) {
          const offset = idx * 4;
          const bytes: [number, number, number, number] = [
            layer1Data[offset] ?? 0,
            layer1Data[offset + 1] ?? 0,
            layer1Data[offset + 2] ?? 0,
            layer1Data[offset + 3] ?? 0,
          ];
          const baselineBytes: [number, number, number, number] = [
            this.connectedFnBaseline[offset] ?? 0,
            this.connectedFnBaseline[offset + 1] ?? 0,
            this.connectedFnBaseline[offset + 2] ?? 0,
            this.connectedFnBaseline[offset + 3] ?? 0,
          ];

          const changed =
            bytes[0] !== baselineBytes[0] ||
            bytes[1] !== baselineBytes[1] ||
            bytes[2] !== baselineBytes[2] ||
            bytes[3] !== baselineBytes[3];
          if (changed) fnModifiedCount++;

          fnRecords.set(idx, {
            matrixIdx: idx,
            hidUsage: parseKeyRecordUsage(bytes),
            originalUsage: parseKeyRecordUsage(baselineBytes),
            bytes,
            originalBytes: baselineBytes,
          });
        }
      }

      this.notify({
        matrixData: full1024,
        table1Available: this.table1Available,
        records,
        modifiedCount,
        fnRecords,
        fnModifiedCount,
      });

      this.log(
        this.transport.kind === 'wireless'
          ? `Matrix loaded over 2.4 GHz (${
              this.table1Available ? 'Table 0 + Table 1' : 'Table 0 only, Table 1 unavailable'
            }). ${modifiedCount} base / ${fnModifiedCount} Fn-layer modified keys.`
          : `Base table loaded: 512 bytes parsed. ${modifiedCount} modified key mappings.`,
      );
      return full1024;
    } catch (err: any) {
      this.log(`Read base matrix failed: ${err.message}`);
      return null;
    }
  }

  public async writeKeyRemap(
    matrixIdx: number,
    newUsage: number,
    layer: 0 | 1 = 0,
  ): Promise<boolean> {
    const newBytes = encodeKeyRecordBytes(newUsage);
    if (!this.device || !this.device.opened) {
      this.log(
        `[Offline Mode] Simulated key remap for matrix ${matrixIdx} on layer ${layer} -> HID 0x${newUsage.toString(16)}`,
      );
      return true;
    }
    return this.writeKeyRecord(
      layer,
      matrixIdx,
      newBytes,
      `HID 0x${newUsage.toString(16)}`,
    );
  }

  public async writeKeyRemapRaw(
    matrixIdx: number,
    rawBytes: [number, number, number, number],
    layer: 0 | 1 = 0,
  ): Promise<boolean> {
    if (!this.device || !this.device.opened) {
      this.log(
        `[Offline Mode] Simulated combo remap for matrix ${matrixIdx} on layer ${layer} -> [${rawBytes.join(', ')}]`,
      );
      return true;
    }
    return this.writeKeyRecord(layer, matrixIdx, rawBytes, `[${rawBytes.join(', ')}]`);
  }

  private async writeKeyRecord(
    layer: 0 | 1,
    matrixIdx: number,
    rawBytes: [number, number, number, number],
    label: string,
  ): Promise<boolean> {
    try {
      await this.requireOnline();
      this.assertLayerEditable(layer);

      this.log(`Reading current Table ${layer}...`);
      const base = await this.readTable(layer);
      const working = new Uint8Array(base);
      const offset = matrixIdx * 4;
      if (offset + 3 >= working.length) {
        throw new Error(
          `Matrix ${matrixIdx} is outside Table ${layer} (${working.length} bytes)`,
        );
      }

      if (isDebugRecording()) {
        debugLog('matrix', layer === 1 ? 'fn-key-remap' : 'key-remap', {
          layer,
          matrixIdx,
          bytes: rawBytes,
        });
      }
      this.log(
        `Staging matrix #${matrixIdx} on Table ${layer} (offset ${offset}) to ${label}...`,
      );

      working[offset] = rawBytes[0];
      working[offset + 1] = rawBytes[1];
      working[offset + 2] = rawBytes[2];
      working[offset + 3] = rawBytes[3];

      if (!this.transport) throw new Error('Device not connected');
      await this.transport.writeBlock(layer, working);

      const got = await this.readTable(layer);
      const verifiedBytes = [
        got[offset],
        got[offset + 1],
        got[offset + 2],
        got[offset + 3],
      ];
      this.log(
        `Read-back check for Table ${layer} Matrix #${matrixIdx}: [${verifiedBytes.join(', ')}]`,
      );
      if (verifiedBytes.join(',') !== rawBytes.join(',')) {
        throw new Error(
          `Verification failed at Table ${layer} matrix ${matrixIdx}: expected [${rawBytes.join(', ')}], got [${verifiedBytes.join(', ')}]`,
        );
      }

      await this.readMatrixData();
      this.log(
        `APPLY VERIFIED: Table ${layer} matrix #${matrixIdx} successfully remapped.`,
      );
      return true;
    } catch (err: any) {
      this.log(`APPLY ERROR: ${err.message}`);
      return false;
    }
  }

  // --- SURGICAL RECOVERY: Restores ONLY Fn record (matrix 53 = [13, 0, 0, 0]) while keeping OS mode untouched ---
  public async surgicalFnRecovery(): Promise<boolean> {
    this.log('=== SURGICAL FN RECOVERY START ===');
    this.log('Restoring Fn record (Matrix 53 -> [13, 0, 0, 0])...');
    return await this.writeKeyRemap(53, 0xFF, 0);
  }

  // BYTE-BY-BYTE DIFF UTILITY (Calculates A ↔ B differences)
  public compareDumps(dumpA: Uint8Array, dumpB: Uint8Array): DiffEntry[] {
    const diffs: DiffEntry[] = [];
    const len = Math.min(dumpA.length, dumpB.length);

    for (let i = 0; i < len; i++) {
      if (dumpA[i] !== dumpB[i]) {
        const offsetHex = `0x${i.toString(16).toUpperCase().padStart(3, '0')}`;
        const valA = `0x${dumpA[i].toString(16).toUpperCase().padStart(2, '0')} (${dumpA[i]})`;
        const valB = `0x${dumpB[i].toString(16).toUpperCase().padStart(2, '0')} (${dumpB[i]})`;
        
        let notes = 'Configuration byte';
        if (i < 512) {
          const matrixIdx = Math.floor(i / 4);
          const byteIdx = i % 4;
          notes = `Table 0 Matrix #${matrixIdx} [Byte ${byteIdx}]`;
        } else {
          const matrixIdx = Math.floor((i - 512) / 4);
          const byteIdx = i % 4;
          notes = `Table 1 Secondary #${matrixIdx} [Byte ${byteIdx}]`;
        }

        diffs.push({
          offsetHex,
          offsetDec: i,
          valA,
          valB,
          notes
        });
      }
    }
    return diffs;
  }

  public calculateChecksum(data: Uint8Array): number {
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      sum = (sum + data[i]) >>> 0;
    }
    return sum;
  }
}

export const webhid = new WebHIDController();
