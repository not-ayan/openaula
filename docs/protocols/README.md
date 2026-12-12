# Protocol investigations

These notes collect reverse-engineering findings for the AULA F75 and the
OpenAula implementation. They are written for future contributors and for
anyone building another tool against the same protocol.

## Implemented / current behavior

- [Fn-layer keymap](fn-layer.md) — Table 1, 2.4 GHz-only Fn-layer remapping.
- [Device settings](device-settings.md) — lighting block offsets, Windows key
  lock, sleep timer, knob mode, and settings that are known but not exposed.
- [Battery and device status](battery-and-device-status.md) — receiver
  `GET_STATUS`, charging state, and the wired battery limitation.

## Deferred investigations

- [Profiles and macros](profiles-and-macros.md) — onboard profiles and macro
  storage/activation. Implementation deferred.
- [Bluetooth](bluetooth.md) — BLE/Classic HID feasibility with WebHID.
  Implementation deferred.
- [2.4 GHz realtime RGB](realtime-rgb-rf.md) — command `0x88` streaming,
  timing, and RF limitations. Implementation deferred.

## Primary sources

- [OpenAula README](../../README.md)
- [bakiakyol/aula-f75-hub](https://github.com/bakiakyol/aula-f75-hub) —
  wired/dongle command tables, lighting block offsets, effect numbering.
- [TrueIG/AULA-F75-configurator](https://github.com/TrueIG/AULA-F75-configurator) —
  2.4 GHz chunked transport.
- [ushineko/sanshoku](https://github.com/ushineko/sanshoku) — battery/status
  frame details and hardware captures.
- [deepan-alve/womier-l65-linux](https://github.com/deepan-alve/womier-l65-linux) —
  additional SinoWealth/L65 reverse engineering.
- [OpenRGB](https://openrgb.org/) / Sinowealth controller work.

Where a fact comes from a hardware capture or upstream document, mark it in the
individual document. Do not invent commands or byte offsets.
