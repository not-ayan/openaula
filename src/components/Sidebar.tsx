import React from 'react';
import { LayoutDashboard, ShieldAlert, Terminal, Palette, Keyboard } from 'lucide-react';
import type { LinkKind } from '../services/transport';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isConnected: boolean;
  isConnecting: boolean;
  detectedModel: string;
  linkKind: LinkKind | null;
  battery: number | null;
  batteryCharging: boolean;
  diagnosticsRecording: boolean;
  onConnect: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  isConnected,
  isConnecting,
  detectedModel,
  linkKind,
  battery,
  batteryCharging,
  diagnosticsRecording,
  onConnect,
}) => {
  const navItems = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'rgb', label: 'RGB Lighting', icon: Palette },
    { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
    { id: 'backup', label: 'Backup & Recovery', icon: ShieldAlert },
    { id: 'logs', label: 'Diagnostics', icon: Terminal },
  ];

  return (
    <aside className="w-60 bg-sidebar border-r border-line-soft flex flex-col justify-between p-6 shrink-0 min-h-screen">
      <div className="space-y-8">
        {/* Top Logo - OpenMouse Style */}
        <div className="px-1 pt-1">
          <h1 className="font-bold text-lg text-ink tracking-tight">
            Open <span className="text-[10px] text-ink-mute font-mono font-normal ml-1">/ AULA</span>
          </h1>
        </div>

        {/* CONNECTED DEVICE Card */}
        <div className="space-y-2.5">
          <div className="text-[10px] font-mono tracking-widest text-ink-mute uppercase px-1 font-medium">
            CONNECTED DEVICE
          </div>

          <div
            onClick={onConnect}
            className="bg-panel border border-line hover:border-line-strong rounded-xl p-3.5 cursor-pointer transition-all space-y-1 group"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <div
                  className={`w-2 h-2 rounded-full ${
                    isConnecting
                      ? 'bg-amber-400 shadow-[0_0_8px_#f59e0b] animate-pulse'
                      : isConnected
                      ? 'bg-emerald-400 shadow-[0_0_8px_#22c55e]'
                      : 'bg-ink-mute'
                  }`}
                />
                {diagnosticsRecording && (
                  <div
                    className="w-2 h-2 rounded-full bg-orange-400 shadow-[0_0_8px_#fb923c] animate-pulse"
                    title="Diagnostics capture active"
                  />
                )}
              </div>
              <span className="text-xs font-semibold text-ink group-hover:text-ink truncate">
                {isConnecting ? 'Opening device picker…' : isConnected ? detectedModel : 'AULA F75'}
              </span>
            </div>

            <p className="text-[11px] text-ink-soft pl-4 font-normal">
              {isConnecting
                ? 'Select the keyboard in the browser dialog'
                : isConnected
                ? `${linkKind === 'wireless' ? '2.4 GHz receiver' : 'USB wired'}${
                    batteryCharging
                      ? ' · Charging'
                      : battery !== null
                      ? ` · ${battery}%`
                      : ''
                  }`
                : 'Click to Connect'}
            </p>
          </div>
        </div>

        {/* Navigation List */}
        <nav className="space-y-1">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full text-left px-3.5 py-2.5 rounded-lg text-xs transition-all flex items-center gap-2.5 group ${
                  isActive
                    ? 'bg-raised text-ink font-semibold border border-line-strong shadow-sm'
                    : 'text-ink-soft hover:text-ink font-medium hover:bg-panel'
                }`}
              >
                <Icon
                  className={`w-4 h-4 transition-colors ${
                    isActive ? 'text-ink' : 'text-ink-mute group-hover:text-ink'
                  }`}
                />
                {item.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Footer Info */}
      <div className="space-y-1 pt-6 px-1 border-t border-line-soft">
        <p className="text-[10px] text-ink-mute font-mono">Interface concept</p>
        <p className="text-xs text-ink-soft hover:text-ink cursor-pointer transition-colors">
          Back to website
        </p>
      </div>
    </aside>
  );
};
