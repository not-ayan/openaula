import React, { useEffect, useState } from 'react';
import {
  inputManager,
  PHYSICAL_CODE_TO_MATRIX,
  type KeyHistoryItem,
  type DebugLogEntry,
} from '../services/inputManager';
import { formatComboLabel, type KeyRecord } from '../types/hid';
import { Terminal, Trash2, Zap } from 'lucide-react';

interface LiveInputWidgetProps {
  records: Map<number, KeyRecord>;
}

export const LiveInputWidget: React.FC<LiveInputWidgetProps> = ({ records }) => {
  const [pressedCodes, setPressedCodes] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<KeyHistoryItem[]>([]);
  const [debugLogs, setDebugLogs] = useState<DebugLogEntry[]>([]);
  const [showDebugger, setShowDebugger] = useState<boolean>(false);

  useEffect(() => {
    const unsubInput = inputManager.subscribe((_, codes) => {
      setPressedCodes(new Set(codes));
    });

    const unsubHistory = inputManager.subscribeHistory((items) => {
      setHistory(items);
    });

    const unsubDebug = inputManager.subscribeDebug((logs) => {
      setDebugLogs(logs);
    });

    return () => {
      unsubInput();
      unsubHistory();
      unsubDebug();
    };
  }, []);

  const formattedCombo = inputManager.getFormattedCombination(pressedCodes);

  // Derive mapped outputs for currently pressed physical keys
  const getMappedCombination = () => {
    if (pressedCodes.size === 0) return '';
    const items: string[] = [];

    pressedCodes.forEach((code) => {
      const physicalLabel = inputManager.getFormattedCombination(new Set([code]));
      const matrixIdx = PHYSICAL_CODE_TO_MATRIX[code];
      if (matrixIdx === undefined) {
        items.push(physicalLabel);
        return;
      }

      const record = records.get(matrixIdx);
      const isModified =
        record && record.bytes.some((byte, index) => byte !== record.originalBytes[index]);
      items.push(record && isModified ? formatComboLabel(record.bytes) : physicalLabel);
    });

    return items.join(' + ');
  };

  const mappedCombo = getMappedCombination();

  return (
    <div className="space-y-4">
      {/* Live Input Panel */}
      <div className="bg-panel border border-line rounded-2xl p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
            <span className="text-[10px] font-mono tracking-widest text-ink-soft uppercase font-medium">
              LIVE INPUT VISUALIZER
            </span>
          </div>

          <div className="flex items-center gap-4">
            {/* Debugger Toggle */}
            <button
              onClick={() => setShowDebugger(!showDebugger)}
              className="px-2.5 py-1 rounded bg-raised border border-line-strong text-[11px] font-mono text-ink-soft hover:text-ink flex items-center gap-1.5 transition-all"
            >
              <Terminal className="w-3 h-3 text-cyan-400" />
              HID Debugger
            </button>
          </div>
        </div>

        {/* Floating Live Input Display Box */}
        <div className="bg-app border border-line-soft rounded-xl p-6 text-center space-y-2 relative overflow-hidden min-h-[96px] flex flex-col items-center justify-center">
          {formattedCombo ? (
            <div className="space-y-1">
              <div className="text-2xl font-extrabold text-ink tracking-tight font-mono animate-pulse">
                {formattedCombo}
              </div>

              {mappedCombo && mappedCombo !== formattedCombo && (
                <div className="text-xs font-mono text-amber-400 flex items-center justify-center gap-1.5">
                  <span>Physical {formattedCombo}</span>
                  <span>&rarr;</span>
                  <span className="font-bold text-cyan-400">Mapped {mappedCombo}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs font-mono text-ink-mute italic">
              Press any key on physical AULA F75 keyboard...
            </div>
          )}
        </div>

        {/* History Row */}
        <div className="flex items-center justify-between pt-2 border-t border-line-soft">
          <div className="flex items-center gap-2 overflow-x-auto pr-2">
            <span className="text-[11px] font-mono text-ink-mute shrink-0">Recent keys:</span>
            {history.length === 0 ? (
              <span className="text-[11px] text-ink-mute italic">No keypress history yet</span>
            ) : (
              history.map((item) => (
                <span
                  key={item.id}
                  className="text-xs font-mono px-2.5 py-1 rounded-md bg-raised border border-line-strong text-ink shrink-0 animate-fade-in"
                >
                  [ {item.combination} ]
                </span>
              ))
            )}
          </div>

          {history.length > 0 && (
            <button
              onClick={() => inputManager.clearHistory()}
              className="text-[11px] font-mono text-ink-mute hover:text-ink flex items-center gap-1 shrink-0 ml-2"
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* HID Input Debugger Log Stream */}
      {showDebugger && (
        <div className="bg-app border border-line-soft rounded-2xl p-5 space-y-3 font-mono">
          <div className="flex items-center justify-between border-b border-line-soft pb-3">
            <span className="text-xs font-bold text-ink flex items-center gap-2">
              <Zap className="w-4 h-4 text-cyan-400" />
              HID Input Packet Debugger (DOM / WebHID)
            </span>
            <span className="text-[10px] text-ink-mute">Read-Only Observer</span>
          </div>

          <div className="bg-panel-2 border border-line-soft rounded-xl p-3 h-48 overflow-y-auto space-y-1 text-xs">
            {debugLogs.length === 0 ? (
              <div className="text-ink-mute italic">No input packets captured...</div>
            ) : (
              debugLogs.map((log, i) => (
                <div key={i} className="flex items-center justify-between text-[11px] hover:bg-panel p-1 rounded">
                  <span className="text-ink-mute">{log.timestamp}</span>
                  <span className={log.source === 'DOM' ? 'text-cyan-400' : 'text-emerald-400'}>
                    [{log.source}]
                  </span>
                  <span className="text-ink font-bold">{log.code}</span>
                  <span className="text-ink-soft">key: "{log.key}"</span>
                  <span className="text-amber-300">
                    {log.matrixIdx !== null && log.matrixIdx !== undefined ? `Matrix #${log.matrixIdx}` : ''}
                  </span>
                  {log.rawHex && <span className="text-ink-mute text-[10px]">{log.rawHex}</span>}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
