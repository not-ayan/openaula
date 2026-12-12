// Client-side diagnostic log for the Diagnostics tab.
//
// Records live only in this browser tab's memory. Nothing is uploaded. The user
// explicitly downloads a JSON file when they want to attach it to a ticket.
//
// Recording is off by default. Call sites that format large payloads should
// check `isDebugRecording()` first so normal use does not pay the formatting
// cost.

export type DebugCategory =
  | 'session'
  | 'controller'
  | 'dom'
  | 'hid'
  | 'hid-tx'
  | 'hid-rx'
  | 'matrix'
  | 'rgb';

export interface DebugEntry {
  t: string;
  cat: DebugCategory;
  msg: string;
  data?: unknown;
}

const MAX_ENTRIES = 1000;
const sessionStartedAt = new Date().toISOString();

let recording = false;
let entries: DebugEntry[] = [];
let listeners: Array<(entries: DebugEntry[]) => void> = [];
let recordingListeners: Array<(recording: boolean) => void> = [];
let notifyScheduled = false;

export function isDebugRecording(): boolean {
  return recording;
}

export function subscribeDebugRecording(
  listener: (recording: boolean) => void,
): () => void {
  recordingListeners.push(listener);
  listener(recording);
  return () => {
    recordingListeners = recordingListeners.filter((item) => item !== listener);
  };
}

function notifyRecording() {
  recordingListeners.forEach((listener) => {
    try {
      listener(recording);
    } catch (error) {
      console.error('[DebugLog] Recording listener error:', error);
    }
  });
}

export function bytesToHex(bytes: ArrayLike<number>): string {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join(' ');
}

function notifyListeners() {
  if (!listeners.length || notifyScheduled) return;
  notifyScheduled = true;
  window.setTimeout(() => {
    notifyScheduled = false;
    const snapshot = entries.slice();
    listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch (error) {
        console.error('[DebugLog] Listener error:', error);
      }
    });
  }, 50);
}

export function debugLog(cat: DebugCategory, msg: string, data?: unknown) {
  if (!recording) return;

  entries.push({
    t: new Date().toISOString(),
    cat,
    msg,
    data,
  });

  if (entries.length > MAX_ENTRIES) {
    entries.splice(0, entries.length - MAX_ENTRIES);
  }

  notifyListeners();
}

export function startDebugRecording() {
  if (recording) return;
  recording = true;
  debugLog('session', 'recording-started', {
    userAgent: navigator.userAgent,
    location: window.location.href,
    language: navigator.language,
  });
  notifyRecording();
}

export function stopDebugRecording() {
  if (!recording) return;
  debugLog('session', 'recording-stopped');
  recording = false;
  notifyRecording();
}

export function subscribeDebugLog(listener: (entries: DebugEntry[]) => void): () => void {
  listeners.push(listener);
  listener(entries.slice());

  return () => {
    listeners = listeners.filter((item) => item !== listener);
  };
}

export function clearDebugLog() {
  entries = [];
  notifyListeners();
}

export function getDebugLogSnapshot(): DebugEntry[] {
  return entries.slice();
}

export function downloadDebugLog() {
  const exportedAt = new Date().toISOString();
  const payload = {
    app: 'OpenAula',
    sessionStartedAt,
    exportedAt,
    recording,
    userAgent: navigator.userAgent,
    location: window.location.href,
    entries: entries.slice(),
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `openaula-diagnostics-${exportedAt.replace(/[:.]/g, '-')}.json`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
