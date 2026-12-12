import React from 'react';
import { ThemeToggle } from './ThemeToggle';
import type { LinkKind } from '../services/transport';

interface HeaderProps {
  isConnected: boolean;
  modifiedCount: number;
  linkKind: LinkKind | null;
  diagnosticsRecording: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  isConnected,
  linkKind,
  diagnosticsRecording,
}) => {
  const linkLabel = linkKind === 'wireless' ? '2.4 GHz' : linkKind === 'wired' ? 'USB' : null;

  return (
    <header className="px-10 pt-8 pb-6 flex items-start justify-between bg-app">
      <div className="space-y-1">
        <p className="text-[10px] font-mono tracking-[0.25em] text-ink-mute uppercase font-semibold">
          Mech
        </p>
        <h1 className="text-5xl font-extrabold tracking-tight text-ink">
          AULA F75
        </h1>
      </div>

      <div className="flex items-center gap-3 pt-2">
        <div
          className={`w-2 h-2 rounded-full ${isConnected
            ? 'bg-emerald-400 shadow-[0_0_8px_#22c55e]'
            : 'bg-ink-mute'
            }`}
        />
        <span className="text-xs font-semibold text-ink-soft">
          {isConnected ? `Connected${linkLabel ? ` · ${linkLabel}` : ''}` : 'Disconnected'}
        </span>
        {diagnosticsRecording && (
          <div
            className="w-2 h-2 rounded-full bg-orange-400 shadow-[0_0_8px_#fb923c] animate-pulse ml-1"
            title="Diagnostics capture active"
          />
        )}
        <div className="ml-2">
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
};
