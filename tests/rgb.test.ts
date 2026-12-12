import { describe, expect, it } from 'vitest';
import { hexToRgb, rgbToHex } from '../src/services/rgbService';

describe('hexToRgb', () => {
  it('parses six-digit hex colors', () => {
    expect(hexToRgb('#00e5ff')).toEqual({ r: 0, g: 229, b: 255 });
    expect(hexToRgb('ff007f')).toEqual({ r: 255, g: 0, b: 127 });
  });

  it('parses three-digit shorthand', () => {
    expect(hexToRgb('#abc')).toEqual({ r: 170, g: 187, b: 204 });
  });

  it('falls back for invalid input', () => {
    expect(hexToRgb('not-a-color')).toEqual({ r: 0, g: 229, b: 255 });
  });
});

describe('rgbToHex', () => {
  it('formats and pads channels', () => {
    expect(rgbToHex(255, 0, 128)).toBe('#ff0080');
    expect(rgbToHex(0, 0, 0)).toBe('#000000');
  });

  it('clamps and rounds channels', () => {
    expect(rgbToHex(300, -5, 1.6)).toBe('#ff0002');
  });
});
