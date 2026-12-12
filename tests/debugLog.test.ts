import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDebugLog,
  debugLog,
  getDebugLogSnapshot,
  startDebugRecording,
  stopDebugRecording,
} from '../src/debug/debugLog';

beforeEach(() => {
  vi.stubGlobal('navigator', { userAgent: 'vitest', language: 'en' });
  vi.stubGlobal('window', {
    location: { href: 'http://localhost/' },
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
  });
  stopDebugRecording();
  clearDebugLog();
});

afterEach(() => {
  stopDebugRecording();
  clearDebugLog();
  vi.unstubAllGlobals();
});

describe('debug log', () => {
  it('does not record until recording is started', () => {
    debugLog('session', 'ignored');
    expect(getDebugLogSnapshot()).toHaveLength(0);
  });

  it('records after start and stops after stop', () => {
    startDebugRecording();
    debugLog('controller', 'one');
    stopDebugRecording();
    debugLog('controller', 'ignored');

    const entries = getDebugLogSnapshot();
    expect(entries.some((entry) => entry.msg === 'recording-started')).toBe(true);
    expect(entries.some((entry) => entry.msg === 'one')).toBe(true);
    expect(entries.some((entry) => entry.msg === 'ignored')).toBe(false);
  });

  it('caps the buffer at 1000 entries', () => {
    startDebugRecording();
    for (let i = 0; i < 1100; i++) {
      debugLog('controller', `entry-${i}`);
    }

    const entries = getDebugLogSnapshot();
    expect(entries).toHaveLength(1000);
    expect(entries[0].msg).toBe('entry-100');
    expect(entries[999].msg).toBe('entry-1099');
  });
});
