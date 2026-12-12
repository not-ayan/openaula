import React, { useRef, useEffect, useState } from 'react';
import { Terminal, Trash2, Copy, Check, Activity } from 'lucide-react';

interface LogViewerProps {
  logs: string[];
  onClear: () => void;
}

export const LogViewer: React.FC<LogViewerProps> = ({ logs, onClear }) => {
  const logContainerRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  // Auto-scroll to bottom when new log entries arrive
  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs]);

  const handleCopy = () => {
    if (logs.length === 0) return;
    navigator.clipboard.writeText(logs.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="bg-panel border border-line rounded-2xl p-6 space-y-5">
      {/* Header with Eyebrow and Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1 border-b border-line-soft">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono tracking-widest text-emerald-400 uppercase font-medium">
              REAL-TIME TELEMETRY
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              LIVE STREAM
            </span>
          </div>
          <h3 className="text-base font-bold text-ink flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-400" />
            Diagnostics & WebHID Packet Log
          </h3>
          <p className="text-xs text-ink-soft">
            Real-time monitoring of raw WebHID packets, key remapping payloads, and matrix state operations.
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleCopy}
            disabled={logs.length === 0}
            className="px-3 py-1.5 rounded-lg bg-raised hover:bg-chip border border-line-strong hover:border-line-strong text-xs font-semibold text-ink hover:text-ink disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 transition-all shadow-sm"
            title="Copy logs to clipboard"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-ink-soft" />
                Copy Logs
              </>
            )}
          </button>

          <button
            onClick={onClear}
            disabled={logs.length === 0}
            className="px-3 py-1.5 rounded-lg bg-raised hover:bg-chip border border-line-strong hover:border-line-strong text-xs font-semibold text-ink hover:text-rose-300 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 transition-all shadow-sm group"
            title="Clear all recorded logs"
          >
            <Trash2 className="w-3.5 h-3.5 text-ink-soft group-hover:text-rose-400 transition-colors" />
            Clear Logs
          </button>
        </div>
      </div>

      {/* Terminal View Container */}
      <div
        ref={logContainerRef}
        className="bg-panel-2 border border-line-soft rounded-xl p-4 h-[380px] overflow-y-auto space-y-1.5 font-mono text-xs text-ink shadow-inner"
      >
        {logs.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-ink-mute space-y-2 py-12">
            <Activity className="w-8 h-8 text-ink-mute stroke-1" />
            <p className="text-xs font-medium text-ink-mute">No telemetry packets recorded yet</p>
            <p className="text-[11px] text-ink-mute max-w-xs">
              Actions taken across the app (remapping, connecting, or reading dumps) will output real-time event packet logs here.
            </p>
          </div>
        ) : (
          logs.map((log, i) => {
            const isError = log.includes('ERROR') || log.includes('Failed') || log.includes('❌');
            const isSuccess = log.includes('SUCCESS') || log.includes('VERIFIED') || log.includes('RESTORED') || log.includes('✓');
            const isTx = log.includes('TX') || log.includes('Writing') || log.includes('Write') || log.includes('Sent');

            return (
              <div
                key={i}
                className={`py-0.5 px-1.5 rounded flex items-start gap-2 leading-relaxed transition-colors ${
                  isError
                    ? 'bg-rose-500/10 text-rose-300 border-l-2 border-rose-500 font-semibold'
                    : isSuccess
                    ? 'text-emerald-400 font-medium'
                    : isTx
                    ? 'text-cyan-300 font-medium'
                    : 'text-ink-soft hover:bg-panel'
                }`}
              >
                <span className="text-[10px] text-ink-mute shrink-0 select-none pt-0.5">
                  {(i + 1).toString().padStart(3, '0')}
                </span>
                <span className="break-all">{log}</span>
              </div>
            );
          })
        )}
      </div>

      {/* Footer Info Bar */}
      <div className="flex items-center justify-between text-[11px] font-mono text-ink-mute px-1 pt-1">
        <span>Total Log Entries: <strong className="text-ink font-normal">{logs.length}</strong></span>
        <span>AULA F75 WebHID Driver Telemetry v1.0</span>
      </div>
    </div>
  );
};

