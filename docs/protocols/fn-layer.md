# Fn-layer keymap (Table 1)

OpenAula supports remapping keys on the Fn layer over the **2.4 GHz receiver**
only. Wired mode exposes Table 0, so Fn-layer editing is intentionally disabled
on that link.

## Protocol

The receiver keymap commands are:

| Action | Command | Sub-command | Length |
| :--- | :---: | :---: | :---: |
| Read keymap layer | `0x41` | layer (`0` base, `1` Fn) | 504 bytes |
| Write keymap layer | `0x01` | layer (`0` base, `1` Fn) | 504 bytes |

`docs/protocol.md` in [bakiakyol/aula-f75-hub](https://github.com/bakiakyol/aula-f75-hub)
describes 504 bytes of a 512-byte page. Layers 2 and 3 are reported empty on
the F75. The app currently writes exactly 504 bytes for Table 1 and 512 bytes
for Table 0.

Each key is a 4-byte record:

```
[type, modifier_bits, reserved, HID_usage]
```

- `type: 0x00` — plain key
- `type: 0x07` — special function / Fn-function code
- `type: 0x08` — Fn-layer action (brightness, effect, speed, etc.)
- `type: 0x0D` — the physical Fn key
- `modifier_bits` uses the usual LCtrl/LShift/LAlt/LWin/RCtrl/RShift/RAlt/RWin
  bitmask
- `HID_usage` is the standard HID keyboard usage

The app stores 126 usable records in a 504-byte Table 1 page. Physical keys in
this layout are well below record 126.

## App implementation

- `webhid.readTable(1)` reads Table 1 and captures the first read as the
  Fn-layer baseline.
- `readMatrixData()` parses both Table 0 and Table 1, producing `records` and
  `fnRecords`, plus `modifiedCount` and `fnModifiedCount`.
- `writeKeyRemap(..., layer)` and `writeKeyRemapRaw(..., layer)` read the chosen
  table, patch four bytes, write it, read it back, and refresh both layers.
- `writeTableVerified(1, data)` is the batched `Reset All` path and requires a
  504-byte Table 1 buffer.
- `webhid.assertLayerEditable(1)` rejects Fn-layer operations on the wired
  transport with: *“Fn-layer editing requires the 2.4 GHz receiver link.”*

## UI

The key remap panel has a **Base / Fn layer** switch. The Fn-layer option is
disabled unless the active link is `wireless`. The keyboard grid shows an
`FN LAYER` badge and displays the Fn-layer records for the selected physical
keys. The Fn layer is also included in the remap validation/read-back flow and
in `Reset All`.

## Known limitations / open questions

- **Wired Table 1 is not exposed by the feature-report interface.** A wired
  command for the secondary table has not been found; the app does not attempt
  one.
- **RF write time.** Table 1 is 504 bytes = 36 packets; expect roughly half a
  second or more per write over the receiver.
- **Record count.** The page is 504 bytes (126 records); the app exposes 128
  logical records in state for UI symmetry, with the last two reading as
  zero/padding.
- **No Fn-lock setting.** The standard F75 lighting block does not expose an
  “Fn lock” byte in the documentation gathered so far. The F75 Max/HE official
  software has an “Fn switch” setting, but it is not confirmed for the standard
  0x258A:0x010C firmware. Do not guess a byte; capture the official software
  first.
- **Write verification** checks four bytes at the target matrix index. It does
  not compare the entire 504-byte table after every write.

## References

- [bakiakyol/aula-f75-hub — protocol.md](https://github.com/bakiakyol/aula-f75-hub/blob/main/docs/protocol.md)
- [TrueIG/AULA-F75-configurator](https://github.com/TrueIG/AULA-F75-configurator)
- [OpenAula README](https://github.com/fried0onion/openaula#readme)
