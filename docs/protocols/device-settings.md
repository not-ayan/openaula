# Device settings and the lighting block

Several F75 settings live in the **128-byte lighting/settings block**. The app
reads and writes it over both links:

| Link | Read | Write |
| :--- | :---: | :---: |
| Wired USB | `0x84` | `0x04` |
| 2.4 GHz receiver | `0x44` | `0x04` |

The block is transferred as 128 payload bytes. On wired, the app wraps it in a
519-byte feature report; on the receiver it is chunked into 20-byte packets on
Report ID `0x13`.

## Known block offsets

| Offset | Meaning | Notes |
| :---: | :--- | :--- |
| `9` | Custom-mode flag | `1` for per-key custom table |
| `10` | Active effect ID | Firmware effect number, not necessarily UI number |
| `15` | Windows key lock | `0` off, `1` locked |
| `18` | Side-light mode | The F75 has a white accent bar; UI not exposed |
| `24` | Sleep timer | Units of 30 s; `0` disables sleep |
| `26` | Knob mode | `0` volume/media, `1` lighting/RGB |
| `27` | OS mode | `0` Windows, `1` Android, `2` Mac |
| `28` | Unknown / ghost channel | App writes `0` on effect changes |
| `56 + 2 * effectId` | Brightness | Per-effect `1–4` in the app |
| `57 + 2 * effectId` | Speed / color | High nibble speed (`0–4`), low nibble color slot |
| `126–127` | Signature | `5A A5` |

The offsets above are relative to the 128-byte block. The app historically
carried a 136-byte “config” buffer with a fake command byte at 0 and the block
at offset 7; the current service normalizes to the 128-byte block internally.

## Implemented controls

- **Windows key lock** (`offset 15`) — the same hardware state as `Fn + Win`.
  Read by `refreshDeviceSettings()`, written by `setWindowsKeyLock()`.
- **Sleep timer** (`offset 24`) — options Off, 1, 2, 5, 10 and 20 minutes. The
  app converts seconds to 30-second units and writes `0` for Off. Wired mode
  may stay awake while USB power is present; the setting is intended for the
  wireless link.
- **Rotary knob mode** (`offset 26`) — Volume/Media or Lighting/RGB. The
  physical long-press (~3 s) still toggles the mode independently.
- **Knob mode and sleep timer refresh** — `Fetch` in the Overview Device
  Settings card re-reads the block. It does not stop diagnostics capture.
  Changing a control writes it immediately.

## Settings read but not exposed

- **OS mode** (`offset 27`) — the F75 has physical `Fn + Q/W/E` shortcuts and a
  hardware mode switch, so the app deliberately does not change this. Changing
  it in software can conflict with the expected physical-key behavior.
- **Side-light mode** (`offset 18`) — the standard F75's white accent bar is not
  a user-facing RGB strip. The app does not expose a side-light editor.
- **Fn lock** — no confirmed byte in the standard F75 lighting block. A
  “Fn switch” setting is present in F75 Max/HE software, but this is not
  confirmed for the 0x258A:0x010C standard model. Do not send guessed values.
  Capture the official software traffic first.

## Sleep-time bug and data preservation

The app previously had paths that copied a cached lighting block back to the
keyboard. A stale cached block could contain an old sleep value and overwrite
the setting chosen on the keyboard. The effect write path now:

1. Reads a fresh 128-byte block.
2. Patches only the effect fields.
3. Writes the block and verifies the result.

This preserves sleep timer, Windows lock, knob mode and OS mode. The new sleep
timer control also lets users restore the value directly.

## References

- [bakiakyol/aula-f75-hub — protocol.md](https://github.com/bakiakyol/aula-f75-hub/blob/main/docs/protocol.md)
- [TrueIG/AULA-F75-configurator](https://github.com/TrueIG/AULA-F75-configurator)
- [OpenAula README](https://github.com/fried0onion/openaula#readme)
