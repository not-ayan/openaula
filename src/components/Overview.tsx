import React from 'react';
import { Battery, BatteryCharging, RefreshCw } from 'lucide-react';
import { SLEEP_TIMER_OPTIONS, sleepUnitsToSeconds } from '../types/hid';
import type { LinkKind } from '../services/transport';

interface OverviewProps {
  isConnected: boolean;
  isConnecting: boolean;
  modifiedCount: number;
  detectedModel: string;
  vendorId: string;
  productId: string;
  linkKind: LinkKind | null;
  battery: number | null;
  batteryCharging: boolean;
  knobMode: number;
  winLocked: boolean;
  sleepTimerUnits: number;
  onSetKnobMode: (mode: 0 | 1) => void;
  onSetWindowsKeyLock: (locked: boolean) => void;
  onSetSleepTimer: (seconds: number) => void;
  onRefreshSettings: () => void;
  onDisconnect: () => void;
  onConnect: () => void;
  keyboardElement: React.ReactNode;
}

export const Overview: React.FC<OverviewProps> = ({
  isConnected,
  isConnecting,
  modifiedCount,
  detectedModel,
  vendorId,
  productId,
  linkKind,
  battery,
  batteryCharging,
  knobMode,
  winLocked,
  sleepTimerUnits,
  onSetKnobMode,
  onSetWindowsKeyLock,
  onSetSleepTimer,
  onRefreshSettings,
  onDisconnect,
  onConnect,
  keyboardElement,
}) => {
  const sleepTimerSeconds = sleepUnitsToSeconds(sleepTimerUnits);
  const hasSleepTimerOption = SLEEP_TIMER_OPTIONS.some(
    (option) => option.seconds === sleepTimerSeconds,
  );

  return (
    <div className="space-y-6">
      {/* Top Hero Layout - Split (Left Hero Canvas / Right Stat Stack) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Hero Canvas (66% Width) */}
        <div className="lg:col-span-2 bg-[#111111] border border-[#222222] rounded-2xl p-6 relative overflow-hidden flex flex-col justify-between min-h-[420px]">
          {/* Orbital Grid Rings Background */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="orbit-ring-1 flex items-center justify-center">
              <div className="orbit-ring-2" />
            </div>
          </div>

          <div className="relative z-10 flex items-center justify-between">
            <span className="text-[10px] font-mono tracking-widest text-zinc-500 uppercase font-medium">
              HARDWARE MATRIX VIEW
            </span>

            {!isConnected && (
              <button
                onClick={onConnect}
                disabled={isConnecting}
                className="px-3.5 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-black font-bold text-xs transition-all shadow-md disabled:opacity-60 disabled:cursor-wait"
              >
                {isConnecting ? 'Opening picker…' : 'Connect HID'}
              </button>
            )}
          </div>

          {/* Centered Keyboard View */}
          <div className="relative z-10 my-auto py-4">
            {keyboardElement}
          </div>

          <div className="relative z-10 text-right">
            <span className="text-[10px] font-mono text-zinc-600 uppercase tracking-widest">
              AULA F75
            </span>
          </div>
        </div>

        {/* Right Stat Cards Stack (33% Width) */}
        <div className="bg-[#111111] border border-[#222222] rounded-2xl p-6 flex flex-col justify-between space-y-6">
          {/* Card 1: KEYBOARD LAYOUT */}
          <div className="space-y-1 border-b border-[#1f1f1f] pb-5">
            <div className="text-[10px] font-mono tracking-widest text-zinc-500 uppercase font-medium">
              KEYBOARD LAYOUT
            </div>
            <div className="text-3xl font-extrabold text-white">75% ANSI</div>
            <div className="text-[11px] text-zinc-500 mt-1">
              80 Physical Key Caps + Rotary Volume Knob
            </div>
          </div>

          {/* Card 2: DETECTED MODEL / MODIFIED COUNT */}
          <div className="space-y-1 border-b border-[#1f1f1f] pb-5">
            <div className="text-[10px] font-mono tracking-widest text-zinc-500 uppercase font-medium">
              MODEL
            </div>
            <div className="text-xl font-extrabold text-white">{detectedModel}</div>
            <div className="text-[11px] text-zinc-500">
              {modifiedCount > 0 ? `${modifiedCount} remapped keys active` : 'Stock factory state (0 custom keys)'}
            </div>
          </div>

          {/* Card 3: BATTERY */}
          <div className="space-y-1 border-b border-[#1f1f1f] pb-5">
            <div className="text-[10px] font-mono tracking-widest text-zinc-500 uppercase font-medium">
              BATTERY
            </div>
            <div className="flex items-center gap-2 text-xl font-extrabold text-white">
              {batteryCharging ? (
                <BatteryCharging className="w-6 h-6 text-emerald-400" />
              ) : (
                <Battery className="w-6 h-6 text-zinc-400" />
              )}
              {battery !== null && !batteryCharging
                ? `${battery}%`
                : batteryCharging
                ? 'Charging'
                : '—'}
            </div>
            {battery !== null && !batteryCharging && (
              <div className="w-full h-1.5 rounded-full bg-[#222222] overflow-hidden mt-2">
                <div
                  className={`h-full transition-all ${
                    battery > 50
                      ? 'bg-emerald-400'
                      : battery > 20
                      ? 'bg-amber-400'
                      : 'bg-rose-500'
                  }`}
                  style={{ width: `${battery}%` }}
                />
              </div>
            )}
            <div className="text-[11px] text-zinc-500 mt-1">
              {batteryCharging ? (
                linkKind === 'wired' ? (
                  <>
                    USB power · percentage not reported in wired mode.
                    <br />
                    Connect wirelessly to see the battery level.
                  </>
                ) : (
                  <>
                    Cable connected · charging.
                    <br />
                    Percentage is not reported while charging.
                  </>
                )
              ) : battery !== null ? (
                'Wireless battery level'
              ) : isConnected ? (
                'Battery level unavailable'
              ) : (
                'Connect to read battery'
              )}
            </div>
          </div>

          {/* Card 4: ROTARY KNOB */}
          <div className="space-y-2 border-b border-[#1f1f1f] pb-5">
            <div className="text-[10px] font-mono tracking-widest text-zinc-500 uppercase font-medium">
              ROTARY KNOB
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => onSetKnobMode(0)}
                disabled={!isConnected}
                className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-all ${
                  knobMode === 0
                    ? 'bg-white text-black border-white'
                    : 'bg-[#181818] text-zinc-400 border-[#2a2a2a] hover:text-white'
                } disabled:opacity-30`}
              >
                Volume
              </button>
              <button
                onClick={() => onSetKnobMode(1)}
                disabled={!isConnected}
                className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-all ${
                  knobMode === 1
                    ? 'bg-white text-black border-white'
                    : 'bg-[#181818] text-zinc-400 border-[#2a2a2a] hover:text-white'
                } disabled:opacity-30`}
              >
                Lighting
              </button>
            </div>
            <div className="text-[11px] text-zinc-500">
              {knobMode === 0
                ? 'Rotate = volume · click = mute'
                : 'Rotate = brightness · click = effect'}
            </div>
            <div className="text-[10px] text-zinc-600">
              Long-press the knob ~3s on the keyboard also toggles.
            </div>
          </div>

          {/* Card 5: CONNECTION */}
          <div className="space-y-1">
            <div className="text-[10px] font-mono tracking-widest text-zinc-500 uppercase font-medium">
              CONNECTION
            </div>
            <div className="text-xl font-extrabold text-white">
              {isConnected
                ? linkKind === 'wireless'
                  ? '2.4 GHz Receiver'
                  : 'Wired USB'
                : 'Disconnected'}
            </div>
            <div className="text-[11px] text-zinc-500 font-mono">
              {isConnected
                ? `VID ${vendorId} : PID ${productId}`
                : 'Click Connect to attach WebHID'}
            </div>
            {isConnected && (
              <button
                onClick={onDisconnect}
                className="mt-2 px-2.5 py-1 rounded-lg bg-[#181818] hover:bg-[#222222] border border-[#2a2a2a] text-[10px] font-mono text-rose-300 transition-all"
              >
                Disconnect
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Device settings */}
      <div className="bg-[#111111] border border-[#222222] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-[10px] font-mono tracking-widest text-zinc-500 uppercase font-medium">
              DEVICE SETTINGS
            </div>
            <h3 className="text-base font-bold text-white mt-1">Device Settings</h3>
            <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
              Windows key lock and wireless sleep timer. <strong className="text-zinc-300">Fetch</strong>{' '}
              reads the current values from the keyboard; changing a control below applies it
              immediately.
            </p>
          </div>
          <button
            onClick={onRefreshSettings}
            disabled={!isConnected}
            title="Fetch current settings from the keyboard"
            className="px-3 py-2 rounded-lg bg-[#181818] hover:bg-[#222222] border border-[#2a2a2a] text-xs font-semibold text-zinc-300 flex items-center gap-1.5 disabled:opacity-30 transition-all"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Fetch
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#222222] bg-[#0d0d0d] px-4 py-3">
          <div>
            <div className="text-xs font-semibold text-white">Windows key lock</div>
            <p className="text-[11px] text-zinc-500">
              Same as the physical Fn + Win shortcut. Prevents accidental Start-menu presses.
            </p>
          </div>
          <button
            onClick={() => onSetWindowsKeyLock(!winLocked)}
            disabled={!isConnected}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all disabled:opacity-30 ${
              winLocked
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                : 'bg-[#181818] text-zinc-300 border-[#2a2a2a] hover:text-white'
            }`}
          >
            {winLocked ? 'Locked' : 'Unlocked'}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#222222] bg-[#0d0d0d] px-4 py-3">
          <div>
            <div className="text-xs font-semibold text-white">Sleep timer</div>
            <p className="text-[11px] text-zinc-500">
              Turns the keyboard off after inactivity. Stored in 30-second units; 0 disables
              sleep. Enforced on wireless links.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={String(sleepTimerSeconds)}
              onChange={(event) => onSetSleepTimer(Number(event.target.value))}
              disabled={!isConnected}
              className="bg-[#161616] border border-[#2c2c2c] rounded-xl px-3 py-2 text-xs text-zinc-200 focus:border-cyan-500 outline-none disabled:opacity-40"
            >
              {!hasSleepTimerOption && sleepTimerSeconds > 0 && (
                <option value={sleepTimerSeconds}>{sleepTimerSeconds} seconds</option>
              )}
              {SLEEP_TIMER_OPTIONS.map((option) => (
                <option key={option.seconds} value={option.seconds}>
                  {option.label}
                </option>
              ))}
            </select>
            <span className="text-[11px] font-mono text-zinc-500">
              {sleepTimerSeconds === 0 ? 'Off' : `${sleepTimerSeconds}s`}
            </span>
          </div>
        </div>

        <p className="text-[11px] text-zinc-500">
          If a lighting or per-key change resets the sleep behavior, set it back here. With USB
          power connected the keyboard may stay awake regardless of this timer.
        </p>
      </div>
    </div>
  );
};
