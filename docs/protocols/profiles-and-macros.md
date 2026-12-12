# AULA F75 — Profiles and Macros: Protocol Investigation and Design

> **Status:** investigation / design only. Profiles and macros are **not implemented**
> in OpenAula. This document records what is verified, what is inferred, and what a
> safe implementation would look like. It does not add or change source code.
>
> **Device:** AULA F75, SinoWealth controller.
> Wired `258A:010C`; 2.4 GHz receiver `3554:FA09`.
>
> **Evidence labels used throughout**
>
> | Label | Meaning |
> | :--- | :--- |
> | **[Verified upstream]** | Confirmed on real hardware or captured from a real keyboard by an upstream project. |
> | **[Inferred]** | Derived from decompiled vendor software, another project's source, or protocol notes, but not independently hardware-confirmed. |
> | **[Unknown]** | No reliable source; do not guess or ship bytes for it. |
> | **[Repo]** | Fact about the current OpenAula code or documentation in this repository. |

---

## 1. Executive summary

### 1.1 Profiles

**There is no verified, accessible multi-profile storage protocol for the F75.**

What _is_ verified is a **single live configuration** on the keyboard:

- base + Fn keymap layers (two 512-byte tables),
- one 128-byte LED/settings block,
- one 378-byte per-key colour table,
- one 490-byte effect-palette table,
- one 512-byte macro store.

Every open-source F75 configurator that offers “profiles” implements them **on the
host**, as JSON or `localStorage` snapshots, and then applies the snapshot to that one
live configuration. Examples: TrueIG, F75 Studio, AULA F75 Studio, AULA Studio.

Several marketing/review pages claim “3 onboard profiles” switched with
`Fn+1/2/3`. That claim conflicts with hardware-derived protocol work:

- `Fn+1/2/3` are **verified Bluetooth device slots**, not profile slots.
- The “three profiles” in the AULA manual are the **three OS modes**
  (Windows / Android / Mac), stored in LED-block byte 27 and switched with
  `Fn+W` / `Fn+Q` / `Fn+E`.
- Command `0x0A / 0x4A`, labelled “On-board profile” in one decompiled vtable, is
  used on hardware as the **battery / online status** read (`64 01` = 100 %, on
  battery). OpenAula already reads battery through this exact command.

There is one **possible** profile-switch mechanism in the keymap: a key record of
the form `[0x05, 0x05, 0x00, profileIndex]`, described by one upstream app as
“Profile 1–4”. This is **[Inferred]** from decompiled vendor strings and is **not**
confirmed on hardware. No command to read, write, enumerate, or persist those
profile slots has been found. **Do not implement onboard profiles on this basis.**

**Recommendation:** implement **host-side configuration profiles** first. Label them
“Profiles” or “Configuration profiles”, never “onboard profiles”. Revisit onboard
profiles only after an official-software capture proves the storage and switching
commands.

### 1.2 Macros

Macro storage is much better documented:

- **Macro store:** one 512-byte block.
- **Wireless commands (verified on hardware):** read `0x43`, write `0x03`,
  `sub = block number` (block 0 is the live store; blocks 1–2 read back as zero).
- **Wired commands (decompiled):** read `0x85`, write `0x05`, one 512-byte page.
- **Store layout:** a table of `{u16 address, u16 size}` entries (little-endian),
  followed by macro records.
- **Record layout:** `[nameLength][name bytes][4-byte events…]`.
- **Event layout:** 4 bytes carrying a 20-bit delay, a 3-bit event kind, a release
  flag, and a 1-byte code.
- **Activation:** the keymap record becomes `[0x03, mode, count, macroIndex]`.
  Mode `1` = play `count` times, `2` = repeat while held, `4` = repeat until
  another key is pressed / toggle (semantics disputed; see §4.6).

Macro writes were hardware-verified over 2.4 GHz by `bakiakyol/aula-f75-hub` in its
early releases. That project later **removed all radio writes for safety** after a
radio write reportedly left another F75 unable to type until reflashed. The wired
macro write path (`0x05`) is implemented by F75 Studio, but other projects still list
it as not independently verified. **Recommendation:** read-only macro support first;
macro writes wired-only behind an explicit warning and a verified read-back.

---

## 2. Transport and command-map recap

The two links use different command numbers for the same logical table. Do not
reuse a wireless command number on the wired link, or vice versa.

### 2.1 Wired USB (`258A:010C`)

- Interface: vendor collection usage page `0xFF00`, **feature report ID `0x06`**,
  520 bytes including the report ID (519 data bytes).
- Header, as seen _after_ WebHID strips the report ID:

```text
[0] command
[1] sub (layer / block number)
[2] reserved 0
[3] total pages
[4] page index
[5] payload length low
[6] payload length high
[7..] payload (up to 512 bytes)
```

- Reads are **SET-then-GET**: send the request with `sendFeatureReport(6, …)`, wait
  about 20 ms, then `receiveFeatureReport(6)`. The reply echoes the header and
  payload starts at wire offset 7 (offset 8 if the report ID is included).
- Writes are **unacknowledged**; verify by reading the block back after roughly
  0.4–0.5 s.

Relevant wired commands:

| Logical table | Read | Write | Sub | Payload |
| :--- | :---: | :---: | :--- | :--- |
| Keymap layer 0 / 1 | `0x83` | `0x03` | layer (`0` base, `1` Fn) | 512-byte page (Table 1: 504 meaningful bytes) |
| LED/settings block | `0x84` | `0x04` | `0` | 128 bytes |
| Macro store | `0x85` | `0x05` | `0` (or page) | used macro bytes, ≤ 512 |
| Per-key colour table | `0x86` | `0x06` | colour group | 378 bytes |
| Effect palettes | `0x8A` | `0x0A` | `0` | 490 of a 512-byte page |
| Real-time frame | — | `0x08` | `0` | transient RGB frame |

### 2.2 2.4 GHz receiver (`3554:FA09`)

- Vendor collection usage page `0xFF02`, usage `0x02`, output/input report
  **`0x13`**.
- 20-byte packet including report ID:

```text
[0] 0x13
[1] command (read = write | 0x40)
[2] total packets (bit 7 in a reply = error)
[3] packet index
[4] (sub << 4) | payload length (≤ 14)
[5..18] payload
[19] sum(bytes 0..18) & 0xFF
```

- Writes are acknowledged per packet; reads are reassembled by packet index and
  retried. The RF link is lossy; a sleeping keyboard returns no answer.

Relevant wireless commands:

| Logical table | Read | Write | Sub | Payload |
| :--- | :---: | :---: | :--- | :--- |
| Keymap layer 0 / 1 | `0x41` | `0x01` | layer | 512-byte page (Table 1: 504 meaningful bytes) |
| Macro store | `0x43` | `0x03` | block/page | 512 bytes |
| LED/settings block | `0x44` | `0x04` | `0` | 128 bytes |
| Per-key colour table | `0x42` | `0x02` | colour group | 378 bytes |
| Effect palettes | `0x49` | `0x09` | `0` | 490 bytes |
| Battery / status | `0x4A` | — | `0` | 1–2 bytes |
| Online flag | `0x07` | — | `0` | 1 byte |
| Real-time frame | — | `0x88` | group | ≤ 200 bytes |
| Factory reset | — | `0x06` | — | 1 byte |

> **Critical cross-transport warning**
>
> `0x03` means **keymap write over the cable** and **macro-store write over the
> dongle**. `0x06` means **per-key colour write over the cable** and **factory reset
> over the dongle**. Never route a command number through a shared helper without
> the transport kind.

### 2.3 Current OpenAula gaps

| Gap | Current state | Consequence |
| :--- | :--- | :--- |
| Wired keymap layer 1 | `WiredTransport.readBlock()` / `writeBlock()` reject `layer !== 0`, and `webhid.assertLayerEditable()` rejects Fn-layer edits on wired **[Repo]**. Upstream reports disagree: `bakiakyol` documents `0x83 sub = layer`; OpenAula's own `docs/protocols/fn-layer.md` says no wired secondary-table command was found. | Fn-layer macro bindings cannot be used over the cable until this is tested. Do not assume wired `sub = 1` works. |
| Macro commands | `KeyboardTransport` has no macro read/write methods **[Repo]** | Macro viewer/editor cannot be built without extending the contract. |
| Macro records in keymap | `parseKeyRecordUsage()` only understands type `0x00` and `0x0D`; type `0x03` is displayed as a raw usage/index **[Repo]** | Macro-bound keys would render incorrectly and could be “remapped” destructively. |
| Matrix index 127 | The 512-byte table is treated as 128 records **[Repo]** | The last four bytes are the layer trailer `00 00 5A A5` on many layers; index 127 must never be patched as a normal key. |
| Profile snapshot | Backup JSON stores only the 1024-byte matrix **[Repo]** | It cannot restore lighting, palettes, per-key colours, or macros. |

---

## 3. Profiles on the F75

### 3.1 What is actually stored

**[Verified upstream]** The F75 keeps one live configuration:

- **Keymap:** two meaningful layers, 128 four-byte records each. Layer 0 is base;
  layer 1 is the Fn layer. Layers 2–3 are empty/reserved.
- **LED block:** 128 bytes, ending in `5A A5`.
  - byte 9: custom/per-key mode flag
  - byte 10: active hardware effect ID
  - byte 15: Windows-key lock
  - byte 18: side-light mode
  - byte 24: sleep timer in 30-second units
  - byte 26: knob mode
  - byte 27: OS mode (`0` Windows, `1` Android, `2` Mac)
  - bytes 58 …: per-effect brightness/speed/colour slots
- **Per-key colours:** 378 bytes, planar `R[126] G[126] B[126]` (plus padding to
  the transport's 384-byte buffer).
- **Effect palettes:** 490 bytes, 23 palettes × 7 RGB colours plus a 7-byte tail.
- **Macro store:** 512 bytes, described in §4.

There is **no verified second copy** of this configuration, no verified profile
index byte, and no verified “load profile N” command.

### 3.2 Claims and counter-evidence

| Claim | Status | Evidence |
| :--- | :--- | :--- |
| “The keyboard supports three profiles.” | Ambiguous / likely OS modes | AULA manual language; the three modes are Windows / Android / Mac. LED byte 27 stores the OS mode. **[Verified upstream]** |
| “Save 3 profiles and switch with `Fn+1/2/3`.” | **Contradicted** | `Fn+1/2/3` are verified Bluetooth device slots 1/2/3 (`07 00 00 05/06/07` on the Fn layer). **[Verified upstream]** |
| “4 onboard profiles, switch with a key bound to profile 1–4.” | **Inferred only** | One upstream app emits key record `[0x05, 0x05, 0x00, index]` and calls it “Profile N”. No storage/read/switch command is documented. **[Inferred]** |
| Command `0x0A / 0x4A` is an “on-board profile” command. | **Misleading label** | Hardware replies `64 01` (100 %, on battery) and OpenAula + sanshoku use it as battery/status. **[Verified upstream]** |
| “Profiles are stored in the keyboard's onboard memory.” (AULA Hub FAQ, generic) | **Unconfirmed for the F75** | Generic vendor FAQ, not an F75-specific protocol capture. The official-feature inventory found macro commands but no profile command. **[Unknown for F75]** |
| Profiles in existing configurators are onboard. | **No** | TrueIG, F75 Studio, AULA F75 Studio and AULA Studio all store profiles on the host (JSON / localStorage / config directory). **[Verified upstream / source]** |

### 3.3 The `0x0A / 0x4A` command in detail

Sources disagree on the name, but not on the observed behaviour:

- `bakiakyol/aula-f75-hub`: command table calls `0x0A / 0x4A` “Profile per the app”,
  then notes the reply `64 01` is probably battery percentage.
- `trenbolone1122/aula-f75-linux`: vtable label “On-board profile”.
- `ushineko/sanshoku` and `deepan-alve/womier-l65-linux`: `0x4A` is the battery
  request; reply byte 5 = level 1–100, byte 6 = state (`0x01` battery,
  `0x10` cable).
- OpenAula: `CMD.GET_STATUS = 0x4A`, byte 0 = level, byte 1 = charging state.

**Conclusion:** `0x4A` is a device-status/battery read. It is not evidence of
profile switching. If the vendor vtable name is literal, the profile-related part
of the command is still **[Unknown]** (possibly a different `sub` or a write mode
that no open project has exercised).

### 3.4 The possible `0x05` profile-switch key action

One upstream app (`lalitmeena04/AULA-F75-Studio`) exposes “Switch to profile 1–4”
in its key remapper. Its encoder produces:

```text
[0x05, 0x05, 0x00, profileIndex]     profileIndex = 0..3
```

That is a **keymap record**, not a configuration-storage command. How it behaves on
hardware is **[Unknown]**:

- Does the keyboard actually have 3 or 4 profile slots?
- Does the action load a full configuration, only a keymap, or only a lighting
  group?
- Where are the slots stored, and how are they written?
- Is there an active-profile indicator/read command?
- What happens on a key bound to a non-existent profile index?

Until those questions are answered by a capture of the official Windows app (or a
careful hardware test), OpenAula must not emit this record.

### 3.5 Host-side profiles are the supported design

Every mature F75 tool treats a “profile” as a **snapshot that the host applies**:

- **TrueIG** stores profiles in `localStorage`, with JSON import/export. A profile
  contains the keymap layers, LED block, palette and per-key colour blocks.
- **F75 Studio (Rust)** stores `~/.config/f75-studio/profiles/*.txt` containing
  lighting, sleep, both keymaps, macro definitions and studio-effect settings.
- **AULA F75 Studio (Qt)** stores local JSON profiles and notes explicitly:
  “Profiles are stored locally as JSON. Switching the active profile loads it into
  the editor; Apply sends it to the keyboard.”
- **AULA Studio (Dahuum)** stores model-bound local profiles; onboard uploads are
  disabled.

This is the only approach that is safe with today's protocol knowledge. It also
works across firmware revisions and link types, and it can include data the keyboard
does not store as a unit (for example a browser-side macro library).

---

## 4. Macros

### 4.1 Storage commands

| Link | Read | Write | Sub | Capacity |
| :--- | :---: | :---: | :--- | :--- |
| 2.4 GHz | `0x43` | `0x03` | block number | 512 bytes per block; block 0 is the live store; blocks 1–2 read back zero |
| Wired | `0x85` | `0x05` | `0` (or page) | one 512-byte transfer; up to 512 payload bytes |

**[Verified upstream]** for the wireless store: `bakiakyol/aula-f75-hub` reads block
0, parses the factory macro `M1`, rebuilds the exact 512 bytes, and wrote macros on
hardware in its 0.3–0.4 releases.

**[Inferred]** for the wired side: `trenbolone1122/aula-f75-linux` recovered
`0x05 / 0x85` from `OemDrv.exe`; `cloudglides/aula-f75-linux-drivers` documents the
same; `lalitmeena04/AULA-F75-Studio` implements it but lists hardware writes as not
yet performed. `Dahuum/aula-studio`'s static inventory of the official package also
finds macro list/create/edit/import/export, repeat modes, and `0x05/0x85` transport,
but explicitly marks the transport as not yet safe for hardware. Treat wired macro
writes as a candidate that needs a deliberate hardware test.

> **Safety note.** `bakiakyol/aula-f75-hub` removed all radio writes after a radio
> write reportedly left another F75 unable to type until its firmware was reflashed.
> The same project now writes settings only over USB. OpenAula should follow that
> policy for macros: **wired-only writes**, with a full pre-write snapshot.

### 4.2 Store layout (512 bytes)

```text
offset 0                      table: N × 4 bytes
  entry i:  u16 address (LE)  u16 size (LE)
  N = first_address / 4       (the first entry begins at byte 4 × N)

offset header_size            macro record 0
                              macro record 1
                              …
                              zero padding to 512 bytes
```

- `address` is relative to the start of the 512-byte block.
- `size` includes the name length byte, the name, and all events.
- The first table entry's address equals `4 × N`, which is how the count is
  recovered. A first address of `0` or `0xFFFF` means “no macros” (blank/unwritten).
- Records do not have to be contiguous in a way the host controls; the table is
  authoritative. The vendor builder lays them out sequentially.

**Verified factory example** (from `backup/cmd_43.hex`, one macro `M1` = `Ctrl+``):

```text
04 00 13 00   table: record 0 at offset 4, size 0x13 = 19 bytes
02 4D 31      name length 2, ASCII "M1"
10 00 0A E0   modifier (kind 1) LCTRL, down, delay 10 ms
00 00 0A 35   key (kind 0) `, down, delay 10 ms
90 00 0A E0   modifier LCTRL, up (0x80), delay 10 ms
80 00 0A 35   key `, up (0x80), delay 10 ms
```

The rest of the block is zero. A parser/encoder round-trip of this exact block is a
good first unit test.

### 4.3 Macro record layout

```text
[0]        name length in BYTES (n)
[1..n]     name bytes
[n+1..]    events, 4 bytes each
```

- The official app writes names as **UTF-16LE**; the factory `M1` name is **plain
  ASCII**. A decoder should accept both:
  - if every byte is printable ASCII, decode as ASCII;
  - otherwise decode as UTF-16LE.
- Encoder should normally write UTF-16LE, so `n = 2 × characterCount`.
- The OEM limits names with `wcsnlen(name, 30)` → **at most 30 UTF-16 code units**
  (60 bytes). Keep names ≤ 30 characters.
- The name length must be even for UTF-16LE. The factory ASCII example is the one
  documented exception; do not reject it.
- A macro with zero events should be rejected by the editor. The wire format can
  represent it, but the keyboard has no useful behaviour for it.

### 4.4 Event layout (4 bytes)

```text
byte 0:  (kind << 4) | ((delay >> 16) & 0x0F) | (release ? 0x80 : 0)
byte 1:  (delay >> 8) & 0xFF
byte 2:  delay & 0xFF
byte 3:  code
```

- **Delay:** 20-bit unsigned, `0 .. 0xFFFFF` (1,048,575 ms). It is the wait **after
  this event, before the next event**. The first event's delay is therefore the
  gap before the second event, not a pre-delay.
- **Release flag:** meaningful only for key, modifier, and mouse-button events.
  Mouse movement and wheel events have no release flag.
- **Kind:** 3 bits in the high nibble of byte 0.

#### Event kinds

| Kind | Meaning | `code` field |
| :---: | :--- | :--- |
| `0` | Key | HID keyboard/keypad usage, e.g. `0x04` = A, `0x28` = Enter, `0x2C` = Space |
| `1` | Modifier | HID modifier usage `0xE0..0xE7` (LCtrl … RGUI) |
| `2` | Mouse button | Bit mask: `0x01` left, `0x02` right, `0x04` middle, `0x08` button 4, `0x10` button 5 |
| `3` | Mouse move X | Signed delta (int8) |
| `4` | Mouse move Y | Signed delta (int8) |
| `5` | Wheel | Signed delta (int8) |

**[Verified upstream]** for kinds 0–2 and the 3/4/5 X/Y/wheel mapping
(`bakiakyol/aula-f75-hub` docs + `aula/macros.py`; `trenbolone1122/aula-f75-linux`
PROTOCOL; `cloudglides` `macro-wire.ts`).

**Conflict:** `lalitmeena04/AULA-F75-Studio` declares kind `3` = wheel,
`4` = reserved, `5` = mouse move. That disagrees with the majority and with the
decompiled description in `f75-studio`'s protocol notes. Treat kinds 3–5 as
**[Inferred, conflicting]**; do not expose mouse-move/wheel editing until one
mapping is confirmed on hardware. Mouse buttons (kind 2) are the safest mouse
feature.

### 4.5 Activation: the keymap record

To make a physical key run a macro, its 4-byte keymap record becomes:

```text
[0x03, mode, count, macroIndex]
```

| Byte | Meaning |
| :--- | :--- |
| `0` | Record type `0x03` (macro) |
| `1` | Playback mode: `0x01` play `count` times; `0x02` repeat while held; `0x04` repeat until any key / toggle |
| `2` | `count` for mode `0x01` (1–255); normally `1` for modes `0x02`/`0x04` |
| `3` | Zero-based macro index into the store's table |

**[Verified upstream]** for the record shape and modes 1/2/4
(`bakiakyol/aula-f75-hub` protocol + `aula/macros.py`; `f75-studio` PROTOCOL;
`cloudglides` `macro-wire.ts`).

**Mode-4 semantics conflict:**

- `bakiakyol`, `cloudglides`, `Dahuum` and the OEM decompilation describe mode 4 as
  “repeat until any key is pressed”.
- `f75-studio` and `lalitmeena04` label it “toggle on/off”.
- A consumer guide describes “toggle loop”.

Both behaviours can feel similar for a user (start/stop), but they are not the same
state machine. Mark mode 4 **[Inferred, disputed]** and label it neutrally in UI
until tested: “Repeat until another key / toggle”.

Important constraints:

- Macro index is **positional**. Deleting or reordering macros shifts every later
  index, so all keymap bindings that point at later macros must be rewritten.
- A key that runs a macro must not also be the physical Fn key (matrix 53) or a
  firmware-reserved control. On the Fn layer, assigning a macro over `Fn+Esc`
  (factory reset), `Fn+W/Q/E` (OS mode), `Fn+1/2/3` (Bluetooth), etc. overrides a
  hardware function. Warn in the UI and require confirmation.
- Matrix index 127 is the layer trailer on tables that end in `5A A5`. Only
  `0..126` are safe ordinary records. Validate before writing.

### 4.6 Capacity, limits, and conflicting claims

| Quantity | Best-supported value | Source / status |
| :--- | :--- | :--- |
| Total macro store | **512 bytes** | Hardware reads and factory block: **[Verified upstream]** |
| Table entry | 4 bytes per macro | **[Verified upstream]** |
| Maximum macros from the table alone | 31 (`126 / 4`), because the table must stay below the reserved bytes | **[Inferred]** from layout |
| Practical maximum | Far less; the 512-byte budget dominates | **[Inferred]** |
| Name length | ≤ 30 UTF-16 code units (60 bytes) | **[Inferred]** from OEM `wcsnlen(name, 30)` |
| Event size | 4 bytes | **[Verified upstream]** |
| Maximum delay | `0xFFFFF` ms (≈17.5 min) | **[Inferred]** from 20-bit field |
| OEM macro-buffer capacity | `0x1000` bytes (KB.ini default `MacroBufferSize`) | **[Inferred]**; not proven usable on the F75 |
| Claimed max macros | 100 (cloudglides) / 32 (lalitmeena04) | **[Inferred]**; both exceed what 512 bytes can hold in practice |
| Wireless blocks | Block 0 live; blocks 1–2 read zero | **[Verified upstream]** |

**Recommendation:** enforce the **512-byte total**, not a count. Expose a live byte
budget in the UI:

```text
used = 4 × macroCount + Σ(1 + nameBytes + 4 × eventCount)
```

Reject a write if `used > 512`, if the table reaches byte 126, or if any record
would cross bytes 126–127.

### 4.7 The reserved 126–127 quirk

**[Verified upstream]** On the wireless store, the firmware writes `5A A5` over
bytes 126–127 (the same marker used at the end of the LED block). A macro event
that lands there is corrupted; hardware was observed reading back
`00 00 5A A5`. Bytes 254–255, 382–383 and 510–511 are **not** touched.

Consequences:

- A macro may not occupy bytes 126–127.
- The vendor builder avoids this by starting a macro that would cross the boundary
  at byte 128, leaving a zero gap.
- A verifier must not treat `5A A5` at 126–127 as user data. Either keep those
  bytes zero and mask them during comparison, or (better) refuse any layout that
  would place data there.
- Do not assume the same quirk applies identically to the wired store until it is
  tested. Apply the same layout rule on both links; it is harmless and safe.

### 4.8 Wired vs wireless macro support

| Capability | Wired | 2.4 GHz |
| :--- | :---: | :---: |
| Read macro store | `0x85` — **[Inferred]** | `0x43` — **[Verified upstream]** |
| Write macro store | `0x05` — **[Inferred]** | `0x03` — **[Verified upstream historically, now discouraged]** |
| Assign macro to key (keymap) | `0x03` keymap write — **[Verified upstream]** | `0x01` keymap write — **[Verified upstream]** |
| Fn-layer keymap access | `0x83/0x03`, `sub = 1` — **[Inferred, conflicting]**; blocked by OpenAula today | `0x41/0x01`, `sub = 1` — **[Verified upstream]** |
| Safe for writes? | Yes, with read-back and backup | Keymap writes work, but radio macro writes are considered unsafe |

**Policy recommendation:**

1. Macro **reads** on both links (read-only).
2. Macro **writes** wired-only in the first implementation.
3. On the dongle, allow reading and show a clear “connect USB to edit macros”
   message.
4. If wireless macro writes are ever enabled, require a separate opt-in, use
   upstream pacing (about 15 ms per packet, 100 ms per 512-byte page), verify a
   full read-back, and keep a pre-write snapshot.

---

## 5. Mapping the protocol to OpenAula abstractions

### 5.1 Transport contract additions

The current contract (`src/services/transport.ts`) exposes:

```ts
readBlock(layer: 0 | 1): Promise<Uint8Array>;
writeBlock(layer: 0 | 1, data: Uint8Array, onProgress?: ProgressFn): Promise<void>;
readLightingBlock(): Promise<Uint8Array>;
writeLightingBlock(data: Uint8Array): Promise<void>;
readPerKeyColors(): Promise<Uint8Array>;
writePerKeyColors(data: Uint8Array): Promise<void>;
readPalettes(): Promise<Uint8Array>;
writePalettes(data: Uint8Array): Promise<void>;
readBattery(): Promise<BatteryStatus | null>;
```

Proposed additions:

```ts
/** 512-byte macro store. Block 0 is the live store. */
readMacros(): Promise<Uint8Array>;
writeMacros(data: Uint8Array): Promise<void>;

/** Optional, only if onboard profiles are ever verified. */
// readProfileSlot?(index: number): Promise<Uint8Array>;
// writeProfileSlot?(index: number, data: Uint8Array): Promise<void>;
```

Implementation notes:

- **Wired** `readMacros()` → `readFeatureBlock(0x85, 0, 512, 'macros')`.
- **Wired** `writeMacros()` → `writeFeatureBlock(0x05, 0, data, 'macros')`, where
  `data` is the used length (table + records), not blindly 512. Follow the OEM and
  F75 Studio; confirm on hardware.
- **Wireless** `readMacros()` → `readAll(0x43, 0, 3)` and require exactly 512
  bytes.
- **Wireless** `writeMacros()` → `writeCmd(0x03, data, 0, …)`; if enabled, pad to
  512 bytes so deletions clear old records.
- Refactor wired helpers to accept a `sub` parameter:
  `readFeatureBlock(command, sub, length, label)` and
  `writeFeatureBlock(command, sub, data, label)`.
- Investigate wired layer 1 before changing the guard: `bakiakyol` reports
  `0x83 sub = layer`; OpenAula's existing `docs/protocols/fn-layer.md` says no
  wired secondary-table command was found. Do not remove the guard until a
  hardware read confirms `sub = 1`.
- For macro writes, add pacing: about 15 ms between wireless packets and 100 ms
  between 512-byte pages; wait 400–500 ms before wired read-back.

### 5.2 Controller/service additions

Add a dedicated `macroService.ts` rather than growing `webhid.ts` indefinitely.
Suggested responsibilities:

- parse/encode the 512-byte store;
- validate and size-budget macros;
- read/modify/write/verify the store;
- patch/verify keymap macro bindings;
- expose a subscribeable state (like `rgbService`).

`webhid.ts` should gain narrow methods used by the service:

```ts
readMacros(): Promise<Uint8Array>;
writeMacros(data: Uint8Array): Promise<boolean>;   // includes read-back
readKeymapLayer(layer: 0 | 1): Promise<Uint8Array>;
writeKeymapLayer(layer: 0 | 1, data: Uint8Array): Promise<boolean>;
```

Existing `readMatrixData()` already exposes layer 1 over the 2.4 GHz link. Wired
layer 1 remains unconfirmed (see §2.3), so macro assignment over the cable should
target the base layer until a hardware read settles it. The parser should also
decode record type `0x03` into a `MacroBinding` instead of a numeric usage.

### 5.3 Types

Extend `src/types/hid.ts`:

```ts
export type MacroEventKind = 0 | 1 | 2 | 3 | 4 | 5;

export interface MacroEvent {
  kind: MacroEventKind;
  code: number;
  release: boolean;
  delayMs: number;
}

export interface MacroDefinition {
  name: string;
  events: MacroEvent[];
}

export type MacroMode = 1 | 2 | 4;

export interface MacroBinding {
  macroIndex: number;
  mode: MacroMode;
  count: number;
}

export type KeyRecordKind = 'key' | 'fn' | 'macro' | 'consumer' | 'device' | 'unknown';
```

`KeyRecord` should carry `kind` and optional `macroBinding`. `parseKeyRecordUsage()`
must not pretend a macro index is a HID usage.

### 5.4 Capability matrix for the UI

| Feature | Wired | 2.4 GHz | Notes |
| :--- | :---: | :---: | :--- |
| View macros | Yes (inferred) | Yes (verified) | Start here. |
| Create/edit macros | Yes (candidate) | No (recommended) | Wired only until radio safety is settled. |
| Assign macro to base layer | Yes | Yes | Keymap write. |
| Assign macro to Fn layer | Only if wired layer 1 is confirmed | Yes | `sub = 1`. |
| Onboard profile switch | No | No | Unverified. |
| Host-side profiles | Yes | Yes | Snapshot + apply; capability-gated per block. |

---

## 6. Implementation plan

### Phase 0 — Capture and confirm (no writes)

1. Extend the diagnostics capture to include a macro-store read (`0x85/0x43`) and
   keymap layer 1 (`0x83 sub = 1` over wired if it answers; `0x41 sub = 1` over
   wireless).
2. Capture the official Windows app while:
   - creating and saving a macro,
   - assigning it to base and Fn layers,
   - changing playback mode,
   - creating/switching profiles (if the UI exposes them).
3. Record whether any profile command appears. If not, close the onboard-profile
   question as “not exposed”.
4. Decode the captured macro store and compare it with the documented layout.

**Exit criteria:** a captured write frame that matches the documented format, and a
clear answer on whether a profile-switch command exists.

### Phase 1 — Read-only macro viewer

- Add `readMacros()` to both transports.
- Parse the store defensively:
  - first address must be non-zero, a multiple of 4, and ≤ 512;
  - table size must be ≤ 126;
  - each `{address, size}` must point inside 512 bytes and not overlap the table;
  - name length must fit the record; even length for UTF-16;
  - event area must be a multiple of 4.
- Display macros, events, byte usage, and which keys reference each macro.
- Show “wired recommended for editing” on the dongle.

**Exit criteria:** the factory `M1` decodes as `Ctrl+`` with four 10 ms events;
malformed stores are rejected without throwing in the UI.

### Phase 2 — Host-side profiles

- Define a versioned profile document (see §6.1).
- “Save current as profile” reads and stores all available blocks.
- “Apply” performs read-modify-write-verify per block, in a safe order.
- Export/import JSON with schema validation.
- Clearly label the feature as host-side; never call it “onboard”.

**Exit criteria:** applying a profile is idempotent; a second apply performs no
writes; a failed verify leaves the user with the pre-apply snapshot and a clear
error.

### Phase 3 — Macro writes (wired only)

- Enable “Save macro” and “Assign to key” only when `linkKind === 'wired'`.
- Pre-write: read both keymap layers and the macro store; store a rollback snapshot.
- Write order: **macro store first, then keymap bindings**. This differs from the
  OEM order (keymap first), but it avoids a key pointing at a macro that was never
  written. If the keymap write fails, the macro exists but is unused — a harmless
  state.
- Verify both the store and the binding by read-back.
- On failure, offer “Restore previous macro state”.

**Exit criteria:** a test macro assigned to a sacrificial Fn-layer key survives a
power cycle, then is removed cleanly.

### Phase 4 — Editor and recorder

- Step-based editor: key/combo, `down:`/`up:`, `wait:`, `text:`.
- Recording from DOM key events, with layout-aware text conversion.
- Live byte budget and validation messages.
- Assignment panel reusing `KeyboardGrid` selection, with a Base/Fn layer toggle.
- Warn when overriding a factory Fn function or the Fn key.

### Phase 5 — Onboard profiles (conditional)

Only if Phase 0 captures a real profile command:

- Identify the slot count, storage location, read/write commands, and what a
  profile contains.
- Add an explicit “Onboard profile N” control with a hardware-verified warning.
- Never infer bytes from the `0x05` key action alone.

### 6.1 Profile document (proposed)

```json
{
  "app": "openaula",
  "format": 1,
  "name": "Work",
  "created": "2026-12-12T12:00:00.000Z",
  "link": "wired",
  "capabilities": {
    "table1": true,
    "macros": true,
    "palettes": true,
    "perKey": true
  },
  "blocks": {
    "matrix0": "hex:512 bytes",
    "matrix1": "hex:512 bytes or omitted",
    "led": "hex:128 bytes",
    "palettes": "hex:490 bytes",
    "perKey": "hex:378 bytes",
    "macros": "hex:512 bytes or omitted"
  },
  "checksums": {
    "matrix0": 123456789,
    "led": 12345
  }
}
```

Rules:

- `format` must be checked before applying.
- Every block must be exactly the expected length.
- `led` must end in `5A A5`.
- `matrix0` should pass a sanity check: Esc (index 0) is `00 00 00 29`, Fn
  (index 53) is `0D 00 00 00` on a stock board.
- `macros` must parse without errors.
- Link metadata is informational; allow applying a wireless capture over wired but
  report which blocks are skipped or unavailable.

### 6.2 Apply order and rollback

Recommended order:

1. Snapshot the current device state.
2. Write the macro store (wired only).
3. Write keymap layer 0.
4. Write keymap layer 1 (if available).
5. Write per-key colours (if present).
6. Write effect palettes (if present).
7. Write the LED/settings block last (it triggers the firmware's apply/repaint).
8. Read back every written block and compare.
9. On mismatch, stop and offer rollback from the snapshot.

Why LED last: the LED block write is the “apply” step for lighting; writing it
early can leave the keyboard displaying a transient state while later blocks are
still being uploaded.

### 6.3 Validation rules

Reject a macro or binding when any of these fail:

- Name is longer than 30 UTF-16 code units.
- Event count is zero.
- Delay is outside `0..0xFFFFF`, or not an integer.
- Event kind is outside `0..5`.
- A release flag is set on kinds 3/4/5.
- A key/modifier/mouse code is outside its valid range.
- The total store (`table + records`) exceeds 512 bytes.
- The table would extend to or past byte 126.
- Any record would occupy bytes 126–127.
- A macro index is ≥ the table's macro count.
- A macro binding targets matrix 53 (Fn) or index 127 (trailer).
- A binding mode/count combination is invalid (mode 1: count 1–255; mode 2/4:
  count 1).
- The keymap layer fails its trailer/sanity check before patching.

### 6.4 Testing plan

**Unit tests**

- Parse the factory `M1` block and re-encode it byte-for-byte.
- Reject: zero first address, misaligned first address, table beyond 126, record
  beyond 512, odd UTF-16 name length, truncated event area, invalid kind, delay
  overflow.
- Layout: a record that would cross 126–127 is moved to 128; the gap is zero.
- Size budget: table + records + names + events.
- Macro binding round-trip: `[3, 1, 3, 1]` ↔ `{index: 1, mode: 1, count: 3}`.
- Keymap patch: only four bytes change; trailer preserved; Fn key protected.
- Profile document validation and checksum handling.

**Transport tests**

- Wired macro read request has `cmd = 0x85`, `sub = 0`, length 512.
- Wired macro write has `cmd = 0x05`, `sub = 0`, used length.
- Wireless macro read has `cmd = 0x43`, `sub = 0`.
- Wireless macro write has `cmd = 0x03`, `sub = 0`, and splits into 14-byte
  packets with a valid checksum.
- If wired layer 1 is confirmed: a `0x83 sub = 1` read returns 504/512 bytes;
  otherwise the existing guard stays in place.
- A failed read-back never reports success.

**Hardware acceptance (wired, sacrificial key)**

1. Read and back up the macro store and both keymaps.
2. Create a one-event macro with a distinctive name.
3. Assign it to a safe base-layer key first. Only test an Fn-layer key after wired
   layer 1 is confirmed, and never override `Fn+Esc`, `Fn+W/Q/E` or `Fn+1/2/3`.
4. Verify the store and binding read back.
5. Press the key and confirm the macro runs.
6. Power-cycle and confirm persistence.
7. Delete the macro, restore the original keymap, verify, and power-cycle again.

---

## 7. Risks

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| Radio macro write corrupts firmware state | Keyboard may stop typing until reflash | Wired-only macro writes; no radio writes by default. |
| Reserved 126–127 overwritten | Silent macro corruption | Layout rule + validation + masked verification. |
| Wrong command number across transports | Writes to the wrong table; possible reset | Per-transport command maps; explicit tests. |
| Keymap trailer/index 127 clobbered | Layer corruption / lost mappings | Validate `0..126`; preserve trailer. |
| Fn key (matrix 53) overwritten | Fn layer unreachable; recovery needed | Hard block + surgical recovery path. |
| Macro index renumbering | Keys run the wrong macro | Rewrite all bindings on delete/reorder; verify. |
| Partial profile apply | Mixed configuration | Snapshot first; stop on verify failure; rollback. |
| Firmware “busy” after write | Read-back false negative | 400–500 ms settle; retry; never report success early. |
| Profile capture from another firmware/link | Blocks differ (e.g. LED byte 14) | Length/signature/sanity checks; refuse unknown blocks. |
| UI says “onboard” without proof | User expects portability that does not exist | Label host-side profiles explicitly. |

---

## 8. Unknowns and open questions

### Profiles

1. Does the F75 actually have onboard profile slots, or only one live config?
2. What does key record `[0x05, 0x05, 0x00, index]` do on hardware? How many
   indices are valid: 3 or 4?
3. Is there a read command for the active profile index or profile contents?
4. Are profiles stored in separate flash regions, or is the “profile” action only
   switching a colour group / keymap?
5. Does the official Windows app's Profiles UI write to the keyboard or to PC
   files? A capture would settle this.
6. If onboard profiles exist, which blocks are per-profile: keymap only, lighting,
   macros, or all settings?

### Macros

7. Is the F75 macro store exactly 512 bytes, or can blocks 1–2/`0x1000` be used?
8. Does the wired `0x05` write expect the used length or a full 512-byte block?
9. Is the wired `0x85` read length fixed at 512, or can it return the used length?
10. Is mode 4 “repeat until any key” or “toggle on/off”?
11. Are event kinds 3/4/5 X/Y/wheel (majority) or wheel/reserved/move (one app)?
12. Are mouse-button codes a bit mask (`1/2/4/8/16`) or button numbers?
13. Does the keyboard accept plain ASCII names on write, or only UTF-16LE?
14. Does the 126–127 `5A A5` quirk apply to wired writes too?
15. Do macros on the Fn layer fail in Mac mode? (One upstream project reports this
   on macOS; confirm on Windows/Linux.)
16. Does wired `0x83 sub = 1` actually return the Fn layer? `bakiakyol` says yes;
    OpenAula's `docs/protocols/fn-layer.md` says no wired secondary-table command
    was found. A hardware read would settle it.
17. What is the real maximum number of macros under the 512-byte budget?

### General

18. Do F75 Pro / ISO / regional variants use the same store layout?
19. Does a firmware update rewrite or erase the macro store?
20. Can a macro key and a normal key coexist on the same matrix slot in a way the
    firmware understands? (The record is either/or, so no.)
21. What happens when a macro binding references an index beyond the table? Does
    the keyboard ignore it, or run garbage?

---

## 9. References

### Primary upstream protocol work

- **bakiakyol/aula-f75-hub** — Linux F75 tool; macro store reverse-engineered from
  `OemDrv.exe` and checked against hardware.
  - Repository: <https://github.com/bakiakyol/aula-f75-hub>
  - Protocol: <https://github.com/bakiakyol/aula-f75-hub/blob/main/docs/protocol.md>
  - Macro implementation: <https://github.com/bakiakyol/aula-f75-hub/blob/main/aula/macros.py>
  - Device/transport: <https://github.com/bakiakyol/aula-f75-hub/blob/main/aula/device.py>
  - Factory macro capture: <https://github.com/bakiakyol/aula-f75-hub/blob/main/backup/cmd_43.hex>
  - Changelog (radio-write removal, reserved-byte fix): <https://github.com/bakiakyol/aula-f75-hub/blob/main/CHANGELOG.md>

- **TrueIG/AULA-F75-configurator** — WebHID configurator; host-side profiles,
  macro type displayed but not edited.
  - Repository: <https://github.com/TrueIG/AULA-F75-configurator>
  - Profiles: <https://github.com/TrueIG/AULA-F75-configurator/blob/main/src/profiles.js>
  - Key editor: <https://github.com/TrueIG/AULA-F75-configurator/blob/main/src/keys.js>
  - Protocol: <https://github.com/TrueIG/AULA-F75-configurator/blob/main/src/protocol.js>

- **trenbolone1122/aula-f75-linux (F75 Studio)** — Ghidra analysis of the official
  driver; wired and wireless command map, macro buffer, profiles as local files.
  - Repository: <https://github.com/trenbolone1122/aula-f75-linux>
  - Protocol: <https://github.com/trenbolone1122/aula-f75-linux/blob/main/docs/PROTOCOL.md>
  - Device layer: <https://github.com/trenbolone1122/aula-f75-linux/blob/main/src/device.rs>
  - Profile state: <https://github.com/trenbolone1122/aula-f75-linux/blob/main/src/state.rs>
  - Worker/macro flow: <https://github.com/trenbolone1122/aula-f75-linux/blob/main/src/worker.rs>
  - Command constants: <https://github.com/trenbolone1122/aula-f75-linux/blob/main/src/protocol.rs>

- **cloudglides/aula-f75-linux-drivers** — WebHID F75 app; macro wire encoder and
  protocol notes.
  - Repository: <https://github.com/cloudglides/aula-f75-linux-drivers>
  - Protocol: <https://github.com/cloudglides/aula-f75-linux-drivers/blob/main/docs/PROTOCOL.md>
  - Macro wire format: <https://github.com/cloudglides/aula-f75-linux-drivers/blob/main/web/src/lib/macro-wire.ts>

- **lalitmeena04/AULA-F75-Studio** — Qt F75 app; keymap type `0x05` profile action,
  local JSON profiles, macro editor.
  - Repository: <https://github.com/lalitmeena04/AULA-F75-Studio>
  - Protocol header: <https://github.com/lalitmeena04/AULA-F75-Studio/blob/main/Model/Protocol.h>
  - Protocol implementation: <https://github.com/lalitmeena04/AULA-F75-Studio/blob/main/Model/Protocol.cpp>
  - Keys/profile UI: <https://github.com/lalitmeena04/AULA-F75-Studio/blob/main/Views/KeysPage.qml>
  - Device controller: <https://github.com/lalitmeena04/AULA-F75-Studio/blob/main/Controllers/DeviceController.cpp>

- **Dahuum/aula-studio** — Independent AULA app; official-feature inventory and
  local profile design.
  - Repository: <https://github.com/Dahuum/aula-studio>
  - Official feature inventory: <https://github.com/Dahuum/aula-studio/blob/main/docs/OFFICIAL_FEATURES.md>

- **ushineko/sanshoku** — AULA F75 battery/status driver and specs.
  - Issue #36: <https://github.com/ushineko/sanshoku/issues/36>
  - Spec 013: <https://github.com/ushineko/sanshoku/blob/main/specs/013-aula-f75.md>
  - AULA lighting/effect code: <https://github.com/ushineko/sanshoku/blob/main/aula/onboard.go>
  - Wired AULA driver: <https://github.com/ushineko/sanshoku/blob/main/aula/wired.go>

- **deepan-alve/womier-l65-linux** — Same receiver/platform; battery and lighting
  protocol reference.
  - Repository: <https://github.com/deepan-alve/womier-l65-linux>
  - Protocol: <https://github.com/deepan-alve/womier-l65-linux/blob/main/docs/L65-protocol.md>

- **vndarkblue/aula-keybind** — F87/F75 wired keybind format and factory templates.
  - Repository: <https://github.com/vndarkblue/aula-keybind>

### Device documentation and conflicting consumer claims

- AULA software / firmware FAQ (generic “profiles onboard” claim): <https://www.aulastar.com/software-firmware>
- AULA F75 manual (PDF): <https://aulastar.com/uploads/soft/20241113/1-241113162Z3364.pdf>
- Arkivo F75 spec (states onboard profiles “Not available”): <https://arkivo.dev/keyboards/aula-f75>
- Review claiming three profiles on `Fn+1/2/3` (conflicts with verified Bluetooth
  slots): <https://www.qusoft.com/aula-f75-software-my-real-world-take>
- Guide claiming “up to 3 custom configurations” in onboard memory: <https://vrkaa.com/blogs/before-you-buy/aula-f75-software-download-setup>

### OpenAula repository files relevant to this design

- `README.md` — transport, memory map, current capabilities.
- `docs/protocols/README.md` — index of protocol investigations.
- `docs/protocols/fn-layer.md` — current Fn-layer/Table 1 research and wired limitation.
- `src/services/transport.ts` — `KeyboardTransport`, wired/dongle framing.
- `src/services/webhid.ts` — controller, matrix read/write, settings bytes.
- `src/types/hid.ts` — key record encoding, modifier masks, layout.
- `src/components/BackupPanel.tsx` — current snapshot/restore format.
- `src/components/KeyRemapPanel.tsx` — remap UI to extend with macro targets.
- `src/components/KeyboardGrid.tsx` — key selection for macro assignment.
- `tests/protocol.test.ts` — transport detection tests to extend.

---

## 10. Bottom line for future contributors

- **Profiles:** implement them on the host. Do not claim onboard profile support.
  The only reported onboard mechanism is an unverified key action; no storage or
  switching command is documented.
- **Macros:** the storage format is mature enough to implement read-only today.
  Wired writes are the safe path; radio macro writes should remain disabled until
  the safety concern is resolved.
- **Keep the distinction explicit:** “profile” on the F75 currently means “a
  snapshot this app applies”, not “a slot the keyboard switches by itself”.
- **Never guess profile bytes.** The cost of a wrong write is a keyboard that needs
  a factory reset or a firmware reflash.
