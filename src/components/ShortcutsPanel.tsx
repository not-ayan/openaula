import React, { useMemo, useState } from 'react';
import {
  Bluetooth,
  Command,
  Info,
  Keyboard,
  Lightbulb,
  Monitor,
  Radio,
  Search,
  SlidersHorizontal,
  Smartphone,
  Volume2,
} from 'lucide-react';

type ModeId = 'windows' | 'macos' | 'android';
type IconComponent = React.ComponentType<{ className?: string }>;

interface Shortcut {
  keys: string[];
  action: string;
  note?: string;
}

interface ShortcutGroup {
  id: string;
  title: string;
  description: string;
  icon: IconComponent;
  items: Shortcut[];
}

const OS_MODES: Array<{ id: ModeId; label: string; icon: IconComponent }> = [
  { id: 'windows', label: 'Windows', icon: Monitor },
  { id: 'macos', label: 'macOS', icon: Command },
  { id: 'android', label: 'Android', icon: Smartphone },
];

const SYSTEM_SHORTCUTS: Shortcut[] = [
  { keys: ['Fn', 'W'], action: 'Windows mode' },
  { keys: ['Fn', 'E'], action: 'macOS mode' },
  { keys: ['Fn', 'Q'], action: 'Android mode' },
  { keys: ['Fn', 'Win'], action: 'Lock or unlock the Windows key' },
  {
    keys: ['Fn', '1 / 2 / 3'],
    action: 'Switch Bluetooth host',
    note: 'Short press to switch; hold 3–5 s to pair.',
  },
  {
    keys: ['Fn', '~'],
    action: 'Re-pair the 2.4 GHz receiver',
    note: 'Hold for about 3 s.',
  },
  { keys: ['Fn', 'B'], action: 'Show battery level on the number row' },
  {
    keys: ['Fn', 'Esc'],
    action: 'Factory reset keyboard and lighting',
    note: 'Hold 3 s. Saved Bluetooth pairings are kept.',
  },
  {
    keys: ['Fn'],
    action: 'Check connection and OS mode',
    note: 'Hold Fn: Q / W / E show the OS mode, 1–3 / ~ / 4 show the link.',
  },
];

const WINDOWS_F_ROW: Shortcut[] = [
  { keys: ['Fn', 'F1'], action: 'Screen brightness down' },
  { keys: ['Fn', 'F2'], action: 'Screen brightness up' },
  { keys: ['Fn', 'F3'], action: 'Switch window' },
  { keys: ['Fn', 'F4'], action: 'Open File Explorer' },
  { keys: ['Fn', 'F5'], action: 'Backlight brightness down' },
  { keys: ['Fn', 'F6'], action: 'Backlight brightness up' },
  { keys: ['Fn', 'F7'], action: 'Previous track' },
  { keys: ['Fn', 'F8'], action: 'Play / pause' },
  { keys: ['Fn', 'F9'], action: 'Next track' },
  { keys: ['Fn', 'F10'], action: 'Mute' },
  { keys: ['Fn', 'F11'], action: 'Volume down' },
  { keys: ['Fn', 'F12'], action: 'Volume up' },
];

const MAC_F_ROW: Shortcut[] = [
  { keys: ['F1'], action: 'Screen brightness down' },
  { keys: ['F2'], action: 'Screen brightness up' },
  { keys: ['F3'], action: 'Mission Control' },
  { keys: ['F4'], action: 'Launchpad' },
  { keys: ['F5'], action: 'Backlight brightness down' },
  { keys: ['F6'], action: 'Backlight brightness up' },
  { keys: ['F7'], action: 'Previous track' },
  { keys: ['F8'], action: 'Play / pause' },
  { keys: ['F9'], action: 'Next track' },
  { keys: ['F10'], action: 'Mute' },
  { keys: ['F11'], action: 'Volume down' },
  { keys: ['F12'], action: 'Volume up' },
];

const ANDROID_F_ROW: Shortcut[] = [
  { keys: ['F1'], action: 'Screen brightness down' },
  { keys: ['F2'], action: 'Screen brightness up' },
  { keys: ['F3'], action: 'Switch window' },
  { keys: ['F4'], action: 'Home' },
  { keys: ['F5'], action: 'Backlight brightness down' },
  { keys: ['F6'], action: 'Backlight brightness up' },
  { keys: ['F7'], action: 'Back' },
  { keys: ['F8'], action: 'Play / pause' },
  { keys: ['F9'], action: 'Forward' },
  { keys: ['F10'], action: 'Mute' },
  { keys: ['F11'], action: 'Volume down' },
  { keys: ['F12'], action: 'Volume up' },
];

const F_ROW: Record<ModeId, Shortcut[]> = {
  windows: WINDOWS_F_ROW,
  macos: MAC_F_ROW,
  android: ANDROID_F_ROW,
};

const LIGHTING_SHORTCUTS: Shortcut[] = [
  { keys: ['Fn', 'Tab'], action: 'Cycle lighting colour' },
  { keys: ['Fn', '|'], action: 'Cycle lighting effect' },
  { keys: ['Fn', '↑ / ↓'], action: 'Backlight brightness up / down' },
  { keys: ['Fn', '← / →'], action: 'Lighting speed down / up' },
  { keys: ['Fn', '8'], action: 'Charging indicator light effect' },
];

const NAVIGATION_SHORTCUTS: Shortcut[] = [
  { keys: ['Fn', 'U'], action: 'Print Screen' },
  { keys: ['Fn', 'I'], action: 'Scroll Lock' },
  { keys: ['Fn', 'O'], action: 'Pause / Break' },
  { keys: ['Fn', 'Del'], action: 'Insert' },
  { keys: ['Fn', 'End'], action: 'Home' },
];

const KNOB_SHORTCUTS: Shortcut[] = [
  {
    keys: ['Rotate'],
    action: 'Adjust volume or backlight brightness',
    note: 'Depends on the active knob mode.',
  },
  {
    keys: ['Press'],
    action: 'Mute or jump to the next lighting effect',
    note: 'Depends on the active knob mode.',
  },
  {
    keys: ['Hold'],
    action: 'Switch the knob between volume and lighting',
    note: 'Hold for 3–5 s.',
  },
];

const modeDescription: Record<ModeId, string> = {
  windows: 'F1–F12 stay as standard function keys. Hold Fn for these media actions.',
  macos: 'Media actions work on a single press. Hold Fn for standard F1–F12.',
  android: 'Media actions work on a single press. Hold Fn for standard F1–F12.',
};

const KeyCap: React.FC<{ children: React.ReactNode; wide?: boolean }> = ({
  children,
  wide,
}) => (
  <kbd className={`shortcut-key ${wide ? 'shortcut-key-wide' : ''}`}>{children}</kbd>
);

const ShortcutRow: React.FC<{ shortcut: Shortcut }> = ({ shortcut }) => (
  <li className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 hover:bg-raised/60 transition-colors">
    <div className="flex flex-wrap items-center gap-1">
      {shortcut.keys.map((key, index) => (
        <React.Fragment key={`${key}-${index}`}>
          {index > 0 && <span className="text-[10px] text-ink-mute px-0.5">+</span>}
          <KeyCap wide={key.length > 2}>{key}</KeyCap>
        </React.Fragment>
      ))}
    </div>
    <div className="sm:text-right pl-0.5">
      <p className="text-xs font-medium text-ink">{shortcut.action}</p>
      {shortcut.note && (
        <p className="text-[10px] text-ink-mute mt-0.5 leading-relaxed">{shortcut.note}</p>
      )}
    </div>
  </li>
);

const GroupCard: React.FC<{ group: ShortcutGroup; count: number }> = ({
  group,
  count,
}) => {
  const Icon = group.icon;
  return (
    <section className="bg-panel border border-line rounded-2xl overflow-hidden shadow-sm">
      <header className="px-5 py-4 border-b border-line-soft flex items-start gap-3">
        <div className="w-8 h-8 rounded-lg bg-accent-soft border border-accent-line/40 text-accent flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-ink">{group.title}</h2>
            <span className="text-[10px] font-mono text-ink-mute bg-raised border border-line-soft rounded-full px-2 py-0.5">
              {count}
            </span>
          </div>
          <p className="text-[11px] text-ink-soft mt-0.5 leading-relaxed">
            {group.description}
          </p>
        </div>
      </header>
      <ul className="divide-y divide-line-soft">
        {group.items.map((shortcut, index) => (
          <ShortcutRow key={`${group.id}-${index}`} shortcut={shortcut} />
        ))}
      </ul>
    </section>
  );
};

export const ShortcutsPanel: React.FC = () => {
  const [mode, setMode] = useState<ModeId>('windows');
  const [query, setQuery] = useState('');

  const groups = useMemo<ShortcutGroup[]>(
    () => [
      {
        id: 'system',
        title: 'System & connection',
        description: 'Switch operating-system modes, hosts and wireless links.',
        icon: Radio,
        items: SYSTEM_SHORTCUTS,
      },
      {
        id: 'f-row',
        title: `F-row · ${OS_MODES.find((item) => item.id === mode)?.label ?? 'Windows'}`,
        description: modeDescription[mode],
        icon: mode === 'windows' ? Monitor : mode === 'macos' ? Command : Smartphone,
        items: F_ROW[mode],
      },
      {
        id: 'lighting',
        title: 'Lighting',
        description: 'Effects, colour, brightness and speed are adjusted on the keyboard.',
        icon: Lightbulb,
        items: LIGHTING_SHORTCUTS,
      },
      {
        id: 'navigation',
        title: 'Navigation keys',
        description: 'The compact layout moves these keys onto the Fn layer.',
        icon: Keyboard,
        items: NAVIGATION_SHORTCUTS,
      },
      {
        id: 'knob',
        title: 'Multifunction knob',
        description: 'The knob works in volume or lighting mode.',
        icon: SlidersHorizontal,
        items: KNOB_SHORTCUTS,
      },
    ],
    [mode],
  );

  const normalizedQuery = query.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return groups;
    return groups
      .map((group) => ({
        ...group,
        items: group.items.filter((shortcut) =>
          [shortcut.action, shortcut.note ?? '', ...shortcut.keys]
            .join(' ')
            .toLowerCase()
            .includes(normalizedQuery),
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [groups, normalizedQuery]);

  const visibleCount = filteredGroups.reduce(
    (sum, group) => sum + group.items.length,
    0,
  );
  const totalCount = groups.reduce((sum, group) => sum + group.items.length, 0);

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden bg-panel border border-line rounded-2xl p-6 sm:p-7">
        <div className="shortcuts-hero-glow pointer-events-none absolute inset-0" />
        <div className="relative flex flex-col lg:flex-row lg:items-center gap-6 lg:justify-between">
          <div className="flex items-start gap-4 min-w-0">
            <div className="hidden sm:flex w-14 h-14 rounded-2xl bg-raised border border-line-strong items-center justify-center shrink-0 shadow-sm">
              <span className="font-mono text-sm font-bold text-ink">Fn</span>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-mono tracking-[0.25em] text-ink-mute uppercase font-semibold">
                On-keyboard reference
              </p>
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-ink mt-1">
                AULA F75 shortcuts
              </h2>
              <p className="text-xs text-ink-soft mt-2 max-w-2xl leading-relaxed">
                Every firmware shortcut in one place. These work directly on the
                keyboard — no OpenAula connection needed. F-row behaviour follows
                the OS mode selected with Fn + Q / W / E.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-mono px-2.5 py-1.5 rounded-full bg-raised border border-line-soft text-ink-soft">
              <Keyboard className="w-3 h-3" />
              {normalizedQuery ? `${visibleCount} / ${totalCount}` : totalCount} shortcuts
            </span>
            <span className="inline-flex items-center gap-1.5 text-[10px] font-mono px-2.5 py-1.5 rounded-full bg-raised border border-line-soft text-ink-soft">
              <Bluetooth className="w-3 h-3" />
              BT · 2.4G · USB
            </span>
            <span className="inline-flex items-center gap-1.5 text-[10px] font-mono px-2.5 py-1.5 rounded-full bg-raised border border-line-soft text-ink-soft">
              <Volume2 className="w-3 h-3" />
              Knob
            </span>
          </div>
        </div>

        <div className="relative mt-6 flex flex-col xl:flex-row xl:items-center gap-3 xl:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-mono uppercase tracking-widest text-ink-mute mr-1">
              F-row mode
            </span>
            {OS_MODES.map((option) => {
              const Icon = option.icon;
              const active = mode === option.id;
              return (
                <button
                  key={option.id}
                  onClick={() => setMode(option.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                    active
                      ? 'bg-primary text-primary-ink border-primary shadow-sm'
                      : 'bg-raised text-ink-soft border-line-strong hover:text-ink hover:bg-chip'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {option.label}
                </button>
              );
            })}
          </div>

          <label className="relative block w-full xl:w-72">
            <Search className="w-3.5 h-3.5 text-ink-mute absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search shortcuts…"
              aria-label="Search shortcuts"
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-input border border-line-strong text-xs text-ink placeholder-ink-mute focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 transition-all"
            />
          </label>
        </div>
      </section>

      {filteredGroups.length > 0 ? (
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4 items-start">
          {filteredGroups.map((group) => (
            <GroupCard key={group.id} group={group} count={group.items.length} />
          ))}
        </div>
      ) : (
        <div className="bg-panel border border-line rounded-2xl px-6 py-12 text-center">
          <Search className="w-6 h-6 text-ink-mute mx-auto" />
          <p className="text-sm font-semibold text-ink mt-3">No shortcuts found</p>
          <p className="text-xs text-ink-soft mt-1">
            Nothing matches “{query.trim()}”. Try “volume”, “Bluetooth” or “brightness”.
          </p>
        </div>
      )}

      <div className="flex items-start gap-2.5 rounded-xl border border-line-soft bg-raised/60 px-4 py-3">
        <Info className="w-4 h-4 text-accent shrink-0 mt-0.5" />
        <p className="text-[11px] text-ink-soft leading-relaxed">
          <span className="font-semibold text-ink">Tip:</span> the Fn layer itself
          is remappable. Open <span className="font-semibold text-ink">Overview</span>{' '}
          and switch the key panel to <span className="font-semibold text-ink">Fn layer</span>{' '}
          over the 2.4 GHz receiver. A few shortcuts depend on the keyboard
          revision; if one does not respond, check the printed legends on your
          keycaps.
        </p>
      </div>
    </div>
  );
};
