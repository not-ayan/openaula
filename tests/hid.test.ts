import { describe, expect, it } from 'vitest';
import {
  AULA_F75_LAYOUT,
  SLEEP_TIMER_OPTIONS,
  encodeComboBytes,
  encodeKeyRecordBytes,
  formatComboLabel,
  getModifierLabels,
  parseComboRecord,
  parseKeyRecordUsage,
  sleepSecondsToUnits,
  sleepUnitsToSeconds,
} from '../src/types/hid';

describe('parseKeyRecordUsage', () => {
  it('recognizes the physical Fn key', () => {
    expect(parseKeyRecordUsage([13, 0, 0, 0])).toBe(0xff);
  });

  it('decodes modifier-only records', () => {
    expect(parseKeyRecordUsage([0, 0x01, 0, 0])).toBe(0xe0);
    expect(parseKeyRecordUsage([0, 0x02, 0, 0])).toBe(0xe1);
    expect(parseKeyRecordUsage([0, 0x04, 0, 0])).toBe(0xe2);
    expect(parseKeyRecordUsage([0, 0x08, 0, 0])).toBe(0xe3);
    expect(parseKeyRecordUsage([0, 0x20, 0, 0])).toBe(0xe5);
  });

  it('decodes a modifier + key combo to the key usage', () => {
    expect(parseKeyRecordUsage([0, 0x03, 0, 0x06])).toBe(0x06);
  });

  it('decodes a standard key record', () => {
    expect(parseKeyRecordUsage([0, 0, 0, 0x04])).toBe(0x04);
  });

  it('treats missing data as disabled', () => {
    expect(parseKeyRecordUsage(null)).toBe(0);
    expect(parseKeyRecordUsage(undefined)).toBe(0);
  });
});

describe('parseComboRecord', () => {
  it('detects a combo', () => {
    expect(parseComboRecord([0, 0x03, 0, 0x06])).toEqual({
      modifiers: 0x03,
      keyUsage: 0x06,
      isFnKey: false,
      isCombo: true,
      isModifierOnly: false,
    });
  });

  it('detects a modifier-only record', () => {
    const combo = parseComboRecord([0, 0x08, 0, 0]);
    expect(combo.isCombo).toBe(false);
    expect(combo.isModifierOnly).toBe(true);
  });

  it('detects the Fn record', () => {
    expect(parseComboRecord([13, 0, 0, 0]).isFnKey).toBe(true);
  });
});

describe('formatComboLabel', () => {
  it('formats modifiers and a key', () => {
    expect(formatComboLabel([0, 0x03, 0, 0x06])).toBe('Ctrl + Shift + C');
  });

  it('formats the Fn key', () => {
    expect(formatComboLabel([13, 0, 0, 0])).toBe('Fn Key');
  });

  it('formats an empty record as disabled', () => {
    expect(formatComboLabel([0, 0, 0, 0])).toBe('Disabled');
  });
});

describe('modifier labels', () => {
  it('lists all set modifiers in order', () => {
    expect(getModifierLabels(0x01 | 0x08 | 0x40)).toEqual([
      'Ctrl',
      'Win',
      'RAlt',
    ]);
  });
});

describe('record encoding', () => {
  it('encodes modifier-only usages', () => {
    expect(encodeKeyRecordBytes(0xe0)).toEqual([0, 0x01, 0, 0]);
    expect(encodeKeyRecordBytes(0xe1)).toEqual([0, 0x02, 0, 0]);
    expect(encodeKeyRecordBytes(0xe2)).toEqual([0, 0x04, 0, 0]);
    expect(encodeKeyRecordBytes(0xe3)).toEqual([0, 0x08, 0, 0]);
    expect(encodeKeyRecordBytes(0xe4)).toEqual([0, 0x10, 0, 0]);
    expect(encodeKeyRecordBytes(0xe5)).toEqual([0, 0x20, 0, 0]);
    expect(encodeKeyRecordBytes(0xe6)).toEqual([0, 0x40, 0, 0]);
    expect(encodeKeyRecordBytes(0xe7)).toEqual([0, 0x80, 0, 0]);
  });

  it('encodes the Fn key', () => {
    expect(encodeKeyRecordBytes(0xff)).toEqual([13, 0, 0, 0]);
  });

  it('encodes a standard key', () => {
    expect(encodeKeyRecordBytes(0x04)).toEqual([0, 0, 0, 0x04]);
  });

  it('encodes a combo', () => {
    expect(encodeComboBytes(0x03, 0x06)).toEqual([0, 0x03, 0, 0x06]);
  });
});

describe('layout', () => {
  it('has unique matrix indices', () => {
    const indices = AULA_F75_LAYOUT.map((key) => key.matrixIdx);
    expect(new Set(indices).size).toBe(indices.length);
  });

  it('contains the special keys the UI relies on', () => {
    const indices = new Set(AULA_F75_LAYOUT.map((key) => key.matrixIdx));
    expect(indices.has(53)).toBe(true); // Fn
    expect(indices.has(35)).toBe(true); // Space
    expect(indices.has(81)).toBe(true); // Enter
    expect(indices.has(99)).toBe(true); // Knob
  });

});

describe('sleep timer helpers', () => {
  it('converts seconds to 30-second units', () => {
    expect(sleepSecondsToUnits(0)).toBe(0);
    expect(sleepSecondsToUnits(30)).toBe(1);
    expect(sleepSecondsToUnits(60)).toBe(2);
    expect(sleepSecondsToUnits(90)).toBe(3);
    expect(sleepSecondsToUnits(1200)).toBe(40);
  });

  it('caps and normalizes invalid values', () => {
    expect(sleepSecondsToUnits(1800)).toBe(40);
    expect(sleepSecondsToUnits(-5)).toBe(0);
    expect(sleepSecondsToUnits(Number.NaN)).toBe(0);
  });

  it('converts units back to seconds', () => {
    expect(sleepUnitsToSeconds(0)).toBe(0);
    expect(sleepUnitsToSeconds(2)).toBe(60);
    expect(sleepUnitsToSeconds(40)).toBe(1200);
    expect(sleepUnitsToSeconds(50)).toBe(1200);
    expect(sleepUnitsToSeconds(-1)).toBe(0);
  });

  it('exposes the expected presets', () => {
    expect(SLEEP_TIMER_OPTIONS.map((option) => option.seconds)).toEqual([
      0, 60, 120, 300, 600, 1200,
    ]);
  });
});
