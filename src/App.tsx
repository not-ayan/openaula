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
  
  // State from webhid service
  const [hidState, setHidState] = useState<WebHIDState>({
    isConnected: false,
    isConnecting: false,
    deviceName: 'AULA F75',
    vendorId: '0x258A',
    productId: '0x010C',
    linkKind: null,
    battery: null,
    batteryCharging: false,
    knobMode: 0,
    matrixData: new Uint8Array([...PRISTINE_STAGE5_MATRIX[0], ...PRISTINE_STAGE5_MATRIX[1]]),
    table1Available: false,
    records: new Map<number, KeyRecord>(),
    modifiedCount: 0,
    logs: ['[Init] AULA F75 WebHID Configurator ready.'],
  });

  const [diagnosticsRecording, setDiagnosticsRecording] = useState(false);

  useEffect(() => subscribeDebugRecording(setDiagnosticsRecording), []);

  // Initialize records from pristine matrix initially
  useEffect(() => {
    const initialRecords = new Map<number, KeyRecord>();
    for (let idx = 0; idx < 128; idx++) {
      const offset = idx * 4;
      const bytes: [number, number, number, number] = [
        PRISTINE_STAGE5_MATRIX[0][offset],
        PRISTINE_STAGE5_MATRIX[0][offset + 1],
        PRISTINE_STAGE5_MATRIX[0][offset + 2],
        PRISTINE_STAGE5_MATRIX[0][offset + 3],
      ];
      const parsedUsage = parseKeyRecordUsage(bytes);
      initialRecords.set(idx, {
        matrixIdx: idx,
        hidUsage: parsedUsage,
        originalUsage: parsedUsage,
        bytes,
        originalBytes: bytes,
      });
    }

    setHidState((prev) => ({
      ...prev,
      records: initialRecords,
      modifiedCount: 0,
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

  const updateRecordLocally = (
    matrixIdx: number,
    rawBytes: [number, number, number, number],
  ) => {
    setHidState((prev) => {
      const newRecords = new Map(prev.records);
      const existing = newRecords.get(matrixIdx);
      if (existing) {
        newRecords.set(matrixIdx, {
          ...existing,
          bytes: rawBytes,
          hidUsage: parseKeyRecordUsage(rawBytes),
        });
      }
      return {
        ...prev,
        records: newRecords,
        modifiedCount: countModifiedRecords(newRecords),
      };
    });
  };

  const handleApplyRemap = async (matrixIdx: number, newUsage: number) => {
    const success = await webhid.writeKeyRemap(matrixIdx, newUsage);
    if (success) {
      updateRecordLocally(matrixIdx, encodeKeyRecordBytes(newUsage));
    }
  };

  const handleApplyComboRemap = async (matrixIdx: number, rawBytes: [number, number, number, number]) => {
    const success = await webhid.writeKeyRemapRaw(matrixIdx, rawBytes);
    if (success) {
      updateRecordLocally(matrixIdx, rawBytes);
    }
  };

  const handleSwapWinAlt = async () => {
    const currentWin = hidState.records.get(11)?.hidUsage || 0xE3;
    const currentAlt = hidState.records.get(17)?.hidUsage || 0xE2;

    await handleApplyRemap(11, currentAlt);
    await handleApplyRemap(17, currentWin);
    webhid.log('Swapped Windows (Matrix 11) and Left Alt (Matrix 17)');
  };

  const handleResetKey = async (matrixIdx: number) => {
    const rec = hidState.records.get(matrixIdx);
    if (rec) {
      // Restore the exact baseline record, including combo modifiers.
      await handleApplyComboRemap(matrixIdx, rec.originalBytes);
    }
  };

  const handleResetAll = async () => {
    if (confirm('Reset all keys to factory stock mapping?')) {
      for (const [idx, rec] of hidState.records.entries()) {
        if (isRecordModified(rec)) {
          await handleApplyComboRemap(idx, rec.originalBytes);
        }
      }
    }
  };

  const webHidSupported = typeof navigator !== 'undefined' && 'hid' in navigator;

  const keyboardGridComponent = (
    <KeyboardGrid
      selectedMatrixIdx={selectedMatrixIdx}
      onSelectKey={(idx) => setSelectedMatrixIdx(idx)}
      records={hidState.records}
    />
  );

  return (
    <div className="flex bg-[#0a0a0a] min-h-screen text-slate-100 antialiased selection:bg-white selection:text-black">
      {/* OpenMouse Left Sidebar */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isConnected={hidState.isConnected}
        isConnecting={hidState.isConnecting}
        deviceName={hidState.deviceName}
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
            <div className="mt-6 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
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
                vendorId={hidState.vendorId}
                productId={hidState.productId}
                linkKind={hidState.linkKind}
                battery={hidState.battery}
                batteryCharging={hidState.batteryCharging}
                knobMode={hidState.knobMode}
                onSetKnobMode={(mode) => void webhid.setKnobMode(mode)}
                onConnect={handleConnect}
                keyboardElement={keyboardGridComponent}
              />

              <LiveInputWidget records={hidState.records} />

              <KeyRemapPanel
                selectedMatrixIdx={selectedMatrixIdx}
                records={hidState.records}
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
