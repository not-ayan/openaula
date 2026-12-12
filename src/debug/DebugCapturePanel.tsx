import React, { useEffect, useState } from 'react';
import {
  Bug,
  Download,
  Radio,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import { webhid } from '../services/webhid';
import type { LinkKind } from '../services/transport';
import {
  clearDebugLog,
  debugLog,
  downloadDebugLog,
  isDebugRecording,
  startDebugRecording,
  stopDebugRecording,
  subscribeDebugLog,
  subscribeDebugRecording,
  type DebugEntry,
} from './debugLog';

interface DebugCapturePanelProps {
  isConnected: boolean;
  linkKind: LinkKind | null;
}

export const DebugCapturePanel: React.FC<DebugCapturePanelProps> = ({
  isConnected,
  linkKind,
}) => {
  const [entries, setEntries] = useState<DebugEntry[]>([]);
  const [recording, setRecording] = useState(isDebugRecording());
  const [status, setStatus] = useState('');
  const wired = isConnected && linkKind === 'wired';

  useEffect(() => subscribeDebugLog(setEntries), []);
  useEffect(() => subscribeDebugRecording(setRecording), []);

  useEffect(() => {
    if (!wired && recording) {
      stopDebugRecording();
      setStatus('Capture stopped because the wired connection was lost.');
    }
  }, [wired, recording]);

  const handleStart = () => {
    startDebugRecording();
    setRecording(true);
    setStatus(
      'Capture started. Reproduce the issue, then click Download JSON to save the log.',
    );
    debugLog('session', 'capture-context', { isConnected, linkKind });
    // Pull a fresh matrix, battery and knob state into the log.
    void webhid.readMatrixData();
    void webhid.refreshBattery();
    void webhid.refreshDeviceSettings();
  };

  const handleStop = () => {
    stopDebugRecording();
    setRecording(false);
    setStatus('Capture stopped. You can still download or clear the collected log.');
  };

  const handleDownload = () => {
    if (entries.length === 0) {
      setStatus('There are no log entries to download yet.');
      return;
    }
    downloadDebugLog();
    setStatus('Diagnostics JSON downloaded. Attach it to your issue or ticket.');
  };

  const handleClear = () => {
    clearDebugLog();
    setStatus('Diagnostics log cleared.');
  };

  const recentEntries = entries.slice(-150).reverse();

  return (
    <div className="bg-panel border border-line rounded-2xl p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bug className="w-4 h-4 text-cyan-400" />
            <h3 className="text-base font-bold text-ink">Diagnostics Capture</h3>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300">
              Local only
            </span>
          </div>
          <p className="text-xs text-ink-soft max-w-2xl">
            Record HID traffic, keycodes, matrix reads, battery status and device settings
            while you reproduce a problem. Nothing is uploaded: the log stays in this
            browser tab until you download it and attach it to a ticket.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={recording ? handleStop : handleStart}
            disabled={!wired}
            className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
              recording
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                : 'bg-primary hover:bg-primary/90 text-primary-ink'
            }`}
          >
            {recording ? (
              <Square className="w-3.5 h-3.5" />
            ) : (
              <Radio className="w-3.5 h-3.5" />
            )}
            {recording ? 'Stop capture' : 'Start capture'}
          </button>

          <button
            onClick={handleDownload}
            disabled={entries.length === 0}
            className="px-3 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold flex items-center gap-1.5 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
          >
            <Download className="w-3.5 h-3.5" />
            Download JSON
          </button>

          <button
            onClick={handleClear}
            disabled={entries.length === 0}
            className="px-3 py-2 rounded-lg bg-raised hover:bg-chip border border-line-strong text-xs font-semibold text-rose-300 flex items-center gap-1.5 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>
      </div>

      {!wired && (
        <div className="rounded-xl border border-line-strong bg-panel-2 px-4 py-3 text-xs text-ink-mute flex items-start gap-2 opacity-80">
          <ShieldCheck className="w-4 h-4 text-ink-mute shrink-0 mt-0.5" />
          <span>
            Diagnostics capture is available over the <strong className="text-ink">wired
            USB</strong> connection. Connect the keyboard with the USB cable to enable
            recording.
          </span>
        </div>
      )}

      {status && (
        <div className="rounded-lg border border-line bg-raised px-3 py-2 text-xs font-mono text-emerald-400">
          {status}
        </div>
      )}

      <div className="flex items-center justify-between text-[11px] font-mono text-ink-mute">
        <span>
          {entries.length} entr{entries.length === 1 ? 'y' : 'ies'} ·{' '}
          {recording ? 'recording' : 'idle'}
        </span>
        <span className="text-ink-mute">
          May include raw HID bytes and keycodes. Review before sharing.
        </span>
      </div>

      <div className="bg-panel-2 border border-line-soft rounded-xl p-3 h-80 overflow-y-auto font-mono text-[11px] space-y-1">
        {recentEntries.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-ink-mute space-y-2">
            <Bug className="w-7 h-7 text-ink-mute stroke-1" />
            <p className="text-xs text-ink-mute">No diagnostics captured yet</p>
            <p className="text-[11px] text-ink-mute max-w-sm">
              Connect over USB, click <span className="text-ink-soft">Start capture</span>,
              reproduce the issue, then download the JSON file.
            </p>
          </div>
        ) : (
          recentEntries.map((entry, index) => {
            const dataText =
              entry.data === undefined ? '' : JSON.stringify(entry.data);
            const shortData =
              dataText.length > 320 ? `${dataText.slice(0, 320)}…` : dataText;
            return (
              <div key={`${entry.t}-${index}`} className="flex gap-2 leading-relaxed">
                <span className="text-ink-mute shrink-0">{entry.t.slice(11, 23)}</span>
                <span className="text-cyan-400 shrink-0 w-16">{entry.cat}</span>
                <span className="text-ink shrink-0">{entry.msg}</span>
                {shortData && <span className="text-ink-mute break-all">{shortData}</span>}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
