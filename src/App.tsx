import { useState, useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { KeyboardGrid } from './components/KeyboardGrid';
import { KeyRemapPanel } from './components/KeyRemapPanel';
import { BackupPanel } from './components/BackupPanel';
import { LogViewer } from './components/LogViewer';
import { Overview } from './components/Overview';
import { LiveInputWidget } from './components/LiveInputWidget';
import { FnWinRepairWidget } from './components/FnWinRepairWidget';
import { RgbControlPanel } from './components/RgbControlPanel';
import { ShortcutsPanel } from './components/ShortcutsPanel';
import { webhid, PRISTINE_STAGE5_MATRIX, type WebHIDState } from './services/webhid';
import { encodeKeyRecordBytes, parseKeyRecordUsage, type KeyRecord } from './types/hid';
import { inputManager } from './services/inputManager';
import { rgbService } from './services/rgbService';
import { DebugCapturePanel } from './debug/DebugCapturePanel';
import {
  stopDebugRecording,
  subscribeDebugRecording,
} from './debug/debugLog';

const isRecordModified = (record: KeyRecord): boolean =>
  record.bytes.some((byte, index) => byte !== record.originalBytes[index]);

const countModifiedRecords = (records: Map<number, KeyRecord>): number => {
  let count = 0;
  records.forEach((record) => {
    if (isRecordModified(record)) count++;
  });
  return count;
};

export function App() {
  const [activeTab, setActiveTab] = useState<string>('overview');
  const [selectedMatrixIdx, setSelectedMatrixIdx] = useState<number | null>(9); // Default select 'A' (matrix 9)
  const [selectedLayer, setSelectedLayer] = useState<0 | 1>(0);
  
  // State from webhid service
  const [hidState, setHidState] = useState<WebHIDState>({
    isConnected: false,
    isConnecting: false,
    deviceName: 'AULA F75',
    detectedModel: 'AULA F75',
    vendorId: '0x258A',
    productId: '0x010C',
    linkKind: null,
    battery: null,
    batteryCharging: false,
    knobMode: 0,
    winLocked: false,
    sleepTimerUnits: 0,
    matrixData: new Uint8Array([...PRISTINE_STAGE5_MATRIX[0], ...PRISTINE_STAGE5_MATRIX[1]]),
    table1Available: false,
    records: new Map<number, KeyRecord>(),
    modifiedCount: 0,
    fnRecords: new Map<number, KeyRecord>(),
    fnModifiedCount: 0,
    logs: ['[Init] AULA F75 WebHID Configurator ready.'],
  });

  const [diagnosticsRecording, setDiagnosticsRecording] = useState(false);

  useEffect(() => subscribeDebugRecording(setDiagnosticsRecording), []);

  useEffect(() => {
    if (hidState.linkKind !== 'wireless' || !hidState.table1Available) {
      setSelectedLayer(0);
    }
  }, [hidState.linkKind, hidState.table1Available]);

  // Initialize base and Fn-layer records from the pristine matrix initially
  useEffect(() => {
    const buildRecords = (table: number[]) => {
      const records = new Map<number, KeyRecord>();
      for (let idx = 0; idx < 128; idx++) {
        const offset = idx * 4;
        const bytes: [number, number, number, number] = [
          table[offset],
          table[offset + 1],
          table[offset + 2],
          table[offset + 3],
        ];
        const parsedUsage = parseKeyRecordUsage(bytes);
        records.set(idx, {
          matrixIdx: idx,
          hidUsage: parsedUsage,
          originalUsage: parsedUsage,
          bytes,
          originalBytes: bytes,
        });
      }
      return records;
    };

    setHidState((prev) => ({
      ...prev,
      records: buildRecords(PRISTINE_STAGE5_MATRIX[0]),
      fnRecords: buildRecords(PRISTINE_STAGE5_MATRIX[1]),
      modifiedCount: 0,
      fnModifiedCount: 0,
    }));
  }, []);

  // Subscribe to webhid controller updates
  useEffect(() => {
    const unsubscribe = webhid.subscribe((update) => {
      setHidState((prev) => ({
        ...prev,
        ...update,
      }));

      if (update.isConnected === false) {
        inputManager.detachWebHIDDevice();
        stopDebugRecording();
      }
      if (update.linkKind && update.linkKind !== 'wired') {
        stopDebugRecording();
      }
    });
    return unsubscribe;
  }, []);

  const handleDisconnect = async () => {
    await webhid.disconnect();
    inputManager.detachWebHIDDevice();
  };

  const handleConnect = async () => {
    const success = await webhid.connect();
    const device = webhid.getDevice();
    if (success && device) {
      // HID telemetry is only meaningful on the wired control interface; the
      // receiver's input reports are protocol acks and would flood the log.
      if (webhid.linkKind === 'wired') {
        inputManager.attachWebHIDDevice(device);
      }
      // Lighting now goes through the shared transport, so both links attach.
      rgbService.attachDevice(device);
      if (webhid.linkKind === 'wireless') {
        webhid.log(
          '[RGB] 2.4 GHz lighting enabled: hardware effects and static per-key colors; streaming stays wired-only.',
        );
      }
    }
  };

  const recordsForLayer =
    selectedLayer === 1 ? hidState.fnRecords : hidState.records;
  const layerLabel = selectedLayer === 1 ? 'Fn layer' : 'base layer';

  const updateRecordLocally = (
    layer: 0 | 1,
    matrixIdx: number,
    rawBytes: [number, number, number, number],
  ) => {
    setHidState((prev) => {
      const source = layer === 1 ? prev.fnRecords : prev.records;
      const newRecords = new Map(source);
      const existing = newRecords.get(matrixIdx);
      if (existing) {
        newRecords.set(matrixIdx, {
          ...existing,
          bytes: rawBytes,
          hidUsage: parseKeyRecordUsage(rawBytes),
        });
      }
      const modifiedCount = countModifiedRecords(newRecords);
      return layer === 1
        ? { ...prev, fnRecords: newRecords, fnModifiedCount: modifiedCount }
        : { ...prev, records: newRecords, modifiedCount };
    });
  };

  const handleApplyRemap = async (matrixIdx: number, newUsage: number) => {
    const success = await webhid.writeKeyRemap(
      matrixIdx,
      newUsage,
      selectedLayer,
    );
    if (success) {
      updateRecordLocally(selectedLayer, matrixIdx, encodeKeyRecordBytes(newUsage));
    }
  };

  const handleApplyComboRemap = async (
    matrixIdx: number,
    rawBytes: [number, number, number, number],
  ) => {
    const success = await webhid.writeKeyRemapRaw(
      matrixIdx,
      rawBytes,
      selectedLayer,
    );
    if (success) {
      updateRecordLocally(selectedLayer, matrixIdx, rawBytes);
    }
  };

  const handleSwapWinAlt = async () => {
    // Win/Alt swapping is a base-layer operation.
    const currentWin = hidState.records.get(11)?.hidUsage || 0xE3;
    const currentAlt = hidState.records.get(17)?.hidUsage || 0xE2;

    if (await webhid.writeKeyRemap(11, currentAlt, 0)) {
      updateRecordLocally(0, 11, encodeKeyRecordBytes(currentAlt));
    }
    if (await webhid.writeKeyRemap(17, currentWin, 0)) {
      updateRecordLocally(0, 17, encodeKeyRecordBytes(currentWin));
    }
    webhid.log('Swapped Windows (Matrix 11) and Left Alt (Matrix 17)');
  };

  const handleResetKey = async (matrixIdx: number) => {
    const rec = recordsForLayer.get(matrixIdx);
    if (rec) {
      // Restore the exact baseline record, including combo modifiers.
      await handleApplyComboRemap(matrixIdx, rec.originalBytes);
    }
  };

  const handleResetAll = async () => {
    if (!confirm(`Reset all ${layerLabel} keys to the session baseline?`)) return;

    // Build the complete baseline table and write it once instead of doing a
    // read/write/verify cycle for every modified key.
    const tableLength = selectedLayer === 1 ? 504 : 512;
    const table = new Uint8Array(tableLength);
    for (const [idx, rec] of recordsForLayer.entries()) {
      const offset = idx * 4;
      if (offset + 4 <= tableLength) {
        table.set(rec.originalBytes, offset);
      }
    }

    if (!hidState.isConnected) {
      setHidState((prev) => {
        const source = selectedLayer === 1 ? prev.fnRecords : prev.records;
        const records = new Map<number, KeyRecord>();
        source.forEach((record, idx) => {
          records.set(idx, {
            ...record,
            bytes: record.originalBytes,
            hidUsage: record.originalUsage,
          });
        });
        return selectedLayer === 1
          ? { ...prev, fnRecords: records, fnModifiedCount: 0 }
          : { ...prev, records, modifiedCount: 0 };
      });
      webhid.log(`[Offline Mode] Reset all ${layerLabel} keys to the session baseline.`);
      return;
    }

    const ok = await webhid.writeTableVerified(selectedLayer, table);
    if (!ok) {
      webhid.log('Reset all failed. Check the Diagnostics log for details.');
    }
  };

  const webHidSupported = typeof navigator !== 'undefined' && 'hid' in navigator;

  const keyboardGridComponent = (
    <KeyboardGrid
      selectedMatrixIdx={selectedMatrixIdx}
      onSelectKey={(idx) => setSelectedMatrixIdx(idx)}
      records={recordsForLayer}
      layer={selectedLayer}
    />
  );

  return (
    <div className="flex bg-app min-h-screen text-ink antialiased selection:bg-primary selection:text-primary-ink">
      {/* OpenMouse Left Sidebar */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isConnected={hidState.isConnected}
        isConnecting={hidState.isConnecting}
        detectedModel={hidState.detectedModel}
        linkKind={hidState.linkKind}
        battery={hidState.battery}
        batteryCharging={hidState.batteryCharging}
        diagnosticsRecording={diagnosticsRecording}
        onConnect={handleConnect}
      />

      {/* Main Right Content Panel */}
      <div className="flex-1 flex flex-col min-w-0">
        <Header
          isConnected={hidState.isConnected}
          modifiedCount={hidState.modifiedCount}
          linkKind={hidState.linkKind}
          diagnosticsRecording={diagnosticsRecording}
        />

        <main className="flex-1 px-10 pb-10 space-y-6 overflow-y-auto">
          {!webHidSupported && (
            <div className="mt-6 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-danger">
              <strong className="font-semibold">WebHID is not available in this browser.</strong>{' '}
              Use Google Chrome, Microsoft Edge, or Brave over HTTPS or{' '}
              <span className="font-mono">localhost</span>. Firefox and Safari do not support WebHID.
            </div>
          )}

          {activeTab === 'overview' && (
            <div className="space-y-6">
              <Overview
                isConnected={hidState.isConnected}
                isConnecting={hidState.isConnecting}
                modifiedCount={hidState.modifiedCount}
                detectedModel={hidState.detectedModel}
                vendorId={hidState.vendorId}
                productId={hidState.productId}
                linkKind={hidState.linkKind}
                battery={hidState.battery}
                batteryCharging={hidState.batteryCharging}
                knobMode={hidState.knobMode}
                winLocked={hidState.winLocked}
                sleepTimerUnits={hidState.sleepTimerUnits}
                onSetKnobMode={(mode) => void webhid.setKnobMode(mode)}
                onSetWindowsKeyLock={(locked) => void webhid.setWindowsKeyLock(locked)}
                onSetSleepTimer={(seconds) => void webhid.setSleepTimer(seconds)}
                onRefreshSettings={() => void webhid.refreshDeviceSettings()}
                onDisconnect={handleDisconnect}
                onConnect={handleConnect}
                keyboardElement={keyboardGridComponent}
              />

              <LiveInputWidget records={hidState.records} />

              <KeyRemapPanel
                selectedMatrixIdx={selectedMatrixIdx}
                records={recordsForLayer}
                layer={selectedLayer}
                onSelectLayer={setSelectedLayer}
                canEditFnLayer={
                  hidState.linkKind === 'wireless' && hidState.table1Available
                }
                onApplyRemap={handleApplyRemap}
                onApplyComboRemap={handleApplyComboRemap}
                onSwapWinAlt={handleSwapWinAlt}
                onResetKey={handleResetKey}
                onResetAll={handleResetAll}
              />
            </div>
          )}

          {activeTab === 'rgb' && (
            <RgbControlPanel isConnected={hidState.isConnected} linkKind={hidState.linkKind} />
          )}

          {activeTab === 'shortcuts' && <ShortcutsPanel />}

          {activeTab === 'backup' && (
            <div className="space-y-6">
              <FnWinRepairWidget onRefresh={() => webhid.readMatrixData()} />
              <BackupPanel
                matrixData={hidState.matrixData}
                vendorId={hidState.vendorId}
                productId={hidState.productId}
                onRefresh={() => webhid.readMatrixData()}
              />
            </div>
          )}

          {activeTab === 'logs' && (
            <div className="space-y-6">
              <LogViewer
                logs={hidState.logs}
                onClear={() => setHidState((p) => ({ ...p, logs: [] }))}
              />
              <DebugCapturePanel
                isConnected={hidState.isConnected}
                linkKind={hidState.linkKind}
              />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
