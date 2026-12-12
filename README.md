# AULA F75 WebHID Configurator & Diagnostic Toolkit
https://openaula.vercel.app/

[![CI](https://github.com/fried0onion/openaula/actions/workflows/ci.yml/badge.svg)](https://github.com/fried0onion/openaula/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

An open-source browser-based WebHID configuration tool and reverse-engineered driver interface for the **AULA F75** 75% mechanical keyboard. It works over both the wired USB link (`0x258A:0x010C`, Telink/EVision controller) and the **2.4 GHz receiver** (`0x3554:0xFA09`, chunked vendor transport).

This web application operates directly over USB via the W3C WebHID API. It allows inspection, remapping, custom shortcut binding, state backing up, differential matrix analysis, and surgical recovery of corrupted key mappings (specifically physical Fn key and Windows key locks) without requiring proprietary desktop drivers.

> Deeper protocol notes, firmware behavior, and deferred feature investigations live in [`docs/protocols/`](docs/protocols/README.md).

---

## Technical Specifications & Protocol Architecture

### Supported Links & Device Identification

The configurator supports both physical connection modes, with different underlying protocols:

| Link | USB ID | Control interface | Transport |
| :--- | :--- | :--- | :--- |
| **Wired USB** | `0x258A:0x010C` | Feature Reports, Report ID `6` | 519-byte synchronous feature reports |
| **2.4 GHz receiver** | `0x3554:0xFA09` | Vendor collection `usagePage 0xFF02`, Output Report ID `0x13` | 20-byte chunked output/input reports with per-packet ack |

- **Vendor ID (wired):** `0x258A`
- **Product ID (wired):** `0x010C`
- **Vendor ID (receiver):** `0x3554`
- **Product ID (receiver):** `0xFA09`

### WebHID Feature Report Packet Structure
Communication with the keyboard controller is handled via 519-byte Feature Reports (Report ID `6`).

#### Query Packet (Read Base Table)
To request Table 0 (Base Keymap Table):
```
Byte 0: 0x83        (Command: READ / GET FEATURE)
Byte 1..2: 0x00 0x00
Byte 3: 0x01        (Packet Count = 1)
Byte 4: 0x00        (Packet Index = 0)
Byte 5: 0x00
Byte 6: 0x02        (Payload Length = 512 bytes)
Byte 7..518: 0x00   (Padding)
```

#### Response Packet
The MCU responds with a 519-byte feature report containing 512 payload bytes starting at offset 7 (or offset 8 if Report ID byte `0x06` is prepended by the OS HID subsystem):
```
Byte 0: 0x06        (Report ID)
Byte 1: 0x83        (Echo Command)
Byte 2..6: Header metadata
Byte 7..518: 512-byte Table 0 payload
```

#### Write Packet (Write Base Table)
To commit modified keymap data back to EEPROM/flash memory:
```
Byte 0: 0x03        (Command: WRITE / SET FEATURE)
Byte 1..2: 0x00 0x00
Byte 3: 0x01        (Packet Count = 1)
Byte 4: 0x00        (Packet Index = 0)
Byte 5: 0x00
Byte 6: 0x02        (Block size = 512 bytes)
Byte 7..518:        512 bytes of Table 0 matrix data
```

#### 2.4 GHz Receiver Packet Structure

The `0x3554:0xFA09` receiver exposes a vendor HID collection (`usagePage 0xFF02`, `usage 0x02`) and uses Output Report ID `0x13`. Transfers are chunked into 20-byte packets carrying 14 bytes of payload:

```
Byte 0: 0x13        (Report ID)
Byte 1: Command     (0x01 SET_MATRIX, 0x41 GET_MATRIX, 0x07 GET_ONLINE, 0x4A GET_STATUS)
Byte 2: Total packets
Byte 3: Packet index
Byte 4: Sub-command << 4 | payload length
Byte 5..18: 14-byte payload chunk
Byte 19: Checksum   (sum of bytes 0..18 mod 256)
```

Responses arrive asynchronously as Input Reports and must be matched back to the request by command + packet index. Every written packet is acknowledged individually; reads retry up to 3 times and writes up to 5 times with 100 ms backoff because the RF link is lossy. The keyboard can also be asleep, in which case `GET_ONLINE` returns `0` and the app prompts for a keypress before retrying.

### Battery Reporting

- **2.4 GHz receiver (`GET_STATUS`, `0x4A`)** — payload byte 0 is the level (`1–100`), byte 1 is the power state: `0x01` on battery, `0x10` when the USB cable is connected. While charging the keyboard reports `100`, so the app shows a charging indicator and does **not** display a percentage.
- **Wired USB (`0x258A:0x010C`)** — the feature-report interface has no documented battery query. The app therefore shows **USB power / Charging** with a charging icon but no percentage. To read the actual battery level, connect over the 2.4 GHz receiver.
- The app polls the wireless battery every 60 seconds and refreshes it on reconnect.

### Rotary Knob Mode

The knob lives at **byte 26 of the 128-byte lighting/settings block**:

| Value | Mode | Rotate | Click |
| :---: | :--- | :--- | :--- |
| `0` | Volume / Media | System volume | Mute / play-pause |
| `1` | Lighting / RGB | Backlight brightness | Next lighting effect |

The block is read/written with `0x84`/`0x04` over wired USB and `0x44`/`0x04` over the 2.4 GHz receiver. The Overview page exposes a Volume/Lighting toggle; long-pressing the physical knob for ~3 seconds continues to work as the hardware fallback.

---

## Memory Map & Matrix Encoding

The controller memory space consists of 1024 bytes split into two 512-byte tables:
- **Table 0 (Bytes 0–511):** Base layer matrix table (128 key records × 4 bytes each).
- **Table 1 (Bytes 512–1023):** Secondary layer / Macro / Fn layer matrix table.

### 4-Byte Key Record Encoding
Each physical key slot in Table 0 is represented by a 4-byte record:

| Byte Offset | Field Description | Range / Values |
| :--- | :--- | :--- |
| `byte[0]` | Special Function Flag | `13` (`0x0D`) = Physical Fn Key; `0` = Standard Key |
| `byte[1]` | Modifier Bitmask | Bitwise OR of modifier flags (see bitmask table below) |
| `byte[2]` | Sub-mode / Reserved | `0x00` |
| `byte[3]` | USB HID Usage ID | Logical HID Keycode (e.g., `0x04` = 'A', `0x29` = 'Esc') |

#### Modifier Bitmask Table (`byte[1]`)
- `0x01`: Left Control (`MOD_LCTRL`)
- `0x02`: Left Shift (`MOD_LSHIFT`)
- `0x04`: Left Alt (`MOD_LALT`)
- `0x08`: Left GUI / Windows (`MOD_LWIN`)
- `0x10`: Right Control (`MOD_RCTRL`)
- `0x20`: Right Shift (`MOD_RSHIFT`)
- `0x40`: Right Alt (`MOD_RALT`)
- `0x80`: Right GUI / Windows (`MOD_RWIN`)

#### Examples
- **Standard Key ('A'):** `[0, 0, 0, 0x04]`
- **Modifier Only (Left Shift):** `[0, 0x02, 0, 0]`
- **Modifier Only (Left Win):** `[0, 0x08, 0, 0]`
- **Physical Fn Key:** `[13, 0, 0, 0]` (Matrix `#53`)
- **Custom Combination (`Ctrl + Shift + C`):** `[0, 0x03, 0, 0x06]`

---

## Reverse Engineering Insights & Critical Vulnerabilities

### 1. The Fn Key Corruption Vulnerability (Matrix Position #53)
- **Problem:** The physical Fn key on the AULA F75 is located at **Matrix Position 53** (byte offset 212 in Table 0).
- **Cause:** Stock configuration requires `byte[0]` to be `13` (`[13, 0, 0, 0]`). Flashing software that treats all 128 slots as standard 1-byte HID codes will write `[0, 0, 0, 0xFF]` to matrix #53, destroying the Fn key trigger state on the firmware level.
- **Surgical Recovery Solution:** This app provides a dedicated **Surgical Fn Recovery** routine. It specifically updates matrix `#53` to `[13, 0, 0, 0]` while preserving OS modes and all other 508 bytes untouched.

### 2. Windows Key Lock & Swap Mechanics
- **Matrix Position #11:** Physical Windows Key (default: Left GUI `0xE3`, `[0, 0x08, 0, 0]`).
- **Matrix Position #17:** Physical Left Alt Key (default: Left Alt `0xE2`, `[0, 0x04, 0, 0]`).
- **Hardware Win Lock:** `Fn + Win` toggles hardware Windows Key Lock directly on the MCU.
- **OS Mode Toggle:** `Fn + W` toggles the controller between Windows and Mac mode, swapping the logical output of Matrix #11 and Matrix #17.

### 3. Matrix Checksum Calculation
Checkpoints and baseline verification use a 32-bit unsigned cumulative sum across the matrix buffer:
$$\text{Checksum} = \sum_{i=0}^{N-1} \text{data}[i] \pmod{2^{32}}$$

`N` is 1024 when both tables are available (2.4 GHz link) and 512 when only Table 0 is available (wired link). Backup exports record this as the `matrixBytes` field so checksums from different link types are not compared directly.

---

## Key Matrix Map (AULA F75 Physical Layout)

Below is the verified mapping between physical keycaps and matrix indices:

| Matrix Index | Key Label | Category | Default HID Usage |
| :--- | :--- | :--- | :--- |
| `0` | Esc | Standard | `0x29` |
| `1` | \` ~ | Standard | `0x35` |
| `2` | Tab | Standard | `0x2B` |
| `3` | Caps Lock | Standard | `0x39` |
| `4` | Left Shift | Modifier | `0xE1` |
| `5` | Left Ctrl | Modifier | `0xE0` |
| `7` .. `61` | 1 .. 0 | Alphanumeric | `0x1E` .. `0x27` |
| `8` .. `62` | Q .. P | Alphanumeric | `0x14` .. `0x13` |
| `9` .. `57` | A .. L | Alphanumeric | `0x04` .. `0x0F` |
| `10` .. `46` | Z .. M | Alphanumeric | `0x1D` .. `0x10` |
| `11` | Left Win | Modifier | `0xE3` |
| `12` .. `78` | F1 .. F12 | Function | `0x3A` .. `0x45` |
| `17` | Left Alt | Modifier | `0xE2` |
| `35` | Spacebar | Standard | `0x2C` |
| `53` | **Fn Key** | Special (`[13, 0, 0, 0]`) | `0xFF` |
| `59` | Right Alt | Modifier | `0xE6` |
| `70` | Right Shift | Modifier | `0xE5` |
| `71` | Right Ctrl | Modifier | `0xE4` |
| `81` | Enter | Standard | `0x28` |
| `82` | Up Arrow | Navigation | `0x52` |
| `83` | Down Arrow | Navigation | `0x51` |
| `77` | Left Arrow | Navigation | `0x50` |
| `89` | Right Arrow | Navigation | `0x4F` |
| `85` | Delete | Navigation | `0x4C` |
| `86` | Page Up | Navigation | `0x4B` |
| `87` | Page Down | Navigation | `0x4E` |
| `99` | Rotary Knob | Media / Volume | Special |

---

## RGB Lighting Protocol & Architecture

> The wired protocol below is mirrored over the **2.4 GHz receiver** using Report ID `0x13`, 20-byte chunked packets and a different command map: lighting block `0x44/0x04`, per-key colors `0x42/0x02`, palettes `0x49/0x09`, realtime `0x88`. The app supports hardware effects, color palettes and static per-key colors over the receiver. Software streaming remains wired-only because the RF link is much slower than the 519-byte feature-report path.

The AULA F75 utilizes a SinoWealth/BYK controller with a dedicated hardware LED rendering engine capable of standalone hardware effects, persistent per-key profiles, and real-time software animation streaming.

### 1. Verified Hardware Lighting Effects

The controller firmware includes 15 built-in hardware animation shaders:

| Effect ID | Effect Name | Lighting Type | Color Capable | Firmware Description |
| :---: | :--- | :--- | :---: | :--- |
| `0` | **Off** | None | No | Disables all key LEDs |
| `1` | **Static Color** | Solid | Yes | Permanent solid illumination across all keys |
| `2` | **Single Breathing** | Dynamic | Yes | Smooth breathing fade pulse with selected palette color |
| `3` | **Rainbow Wave** | Spectrum | No | Multi-color continuous spectrum wave across the keybed |
| `4` | **Aurora Ripple** | Dynamic | Yes | Flowing ribbon aurora pattern |
| `5` | **Twinkle Stars** | Reactive | Yes | Random twinkling keys mimicking a starry night |
| `6` | **Neon Stream** | Spectrum | No | High-speed multi-colored neon bands |
| `7` | **Reactive Fade** | Reactive | Yes | Pressed keys light up and smoothly extinguish |
| `8` | **Ripple Splash** | Reactive | Yes | Expanding concentric circle waves radiating from pressed keys |
| `9` | **Starry Blink** | Reactive | No | Multi-colored reactive sparkling on keypress |
| `10` | **Sine Wave** | Dynamic | Yes | Undulating sine-wave oscillation across keyboard columns |
| `11` | **Spotlight** | Dynamic | Yes | Moving spotlight illuminating key clusters |
| `12` | **Neon Marquee** | Dynamic | Yes | Smooth traveling marquee band traversing key rows |
| `13` | **Snake Trail** | Dynamic | Yes | S-curving serpentine light trail winding through rows |
| `14` | **Spiral Rainbow** | Spectrum | No | Rotating multi-spectral vortex centered on the keyboard |

---

### 2. The 4-Step SinoWealth Hardware Commit Sequence

Committing a hardware effect or color change requires an atomic 4-step sequence to avoid race conditions with the microcontroller's internal animation loop:

```mermaid
sequenceDiagram
    participant Host as Browser (WebHID)
    participant MCU as AULA F75 MCU
    Host->>MCU: Step 1: CMD 0x0A (Send Custom Color Profile, 519 bytes)
    Host->>MCU: Step 2: CMD 0x84 (Send Config Handshake Trigger)
    Note over Host,MCU: Step 3: Hardware Settling Delay (~40ms)
    Host->>MCU: Step 4: CMD 0x04 (Commit Config Write with Effect ID & Speed/Brightness)
```

1. **Step 1 — CMD `0x0A` (Color Profile Write):**
   Sends a 519-byte report defining the active color palette across 14 hardware LED groups.
2. **Step 2 — CMD `0x84` (Config Handshake Trigger):**
   Sends a configuration synchronization handshake report (`[0x84, 0, 0, 1, 0, 0x80]`), priming the MCU's internal EEPROM write registers.
3. **Step 3 — Hardware Settling Delay:**
   A mandatory 40ms pause ensuring the MCU finishes internal memory bus arbitration before accepting writes.
4. **Step 4 — CMD `0x04` (Config Write):**
   Writes back the modified 519-byte configuration payload containing `effect_id` at byte offset 17 (wire offset 18), brightness (1–4), speed (0–4), and the custom effect flag.

---

### 3. Hardware LED Memory Map & 21-Byte Register Gaps

The AULA F75 physical matrix contains 98 hardware LED positions grouped into 14 logical 7-LED clusters (21 bytes each: $7 \times 3$ RGB). To prevent corruption of adjacent matrix scanning registers, color profiles must adhere to exact 21-byte hardware zero-padding gaps:

```
[Report ID 6 Header] (Bytes 0-27)
  ├── Group 1-5   (Bytes 28-132)  : 35 LEDs (105 bytes)
  ├── GAP 1       (Bytes 133-153) : 21 bytes zero-padding (Protects Matrix Registers)
  ├── Group 6-7   (Bytes 154-195) : 14 LEDs (42 bytes)
  ├── GAP 2       (Bytes 196-216) : 21 bytes zero-padding
  ├── Group 8-11  (Bytes 217-300) : 28 LEDs (84 bytes)
  ├── GAP 3       (Bytes 301-321) : 21 bytes zero-padding
  ├── Group 12-14 (Bytes 322-384) : 21 LEDs (63 bytes)
  ├── Trailing 0s (Bytes 385-512) : 128 bytes zero-padding
  └── Terminator  (Bytes 513-514) : 0x5A, 0xA5
```

---

### 4. Per-Key Planar Canvas (CMD `0x06`)

Individual per-key illumination operates via **Planar RGB encoding** (Report ID 6, CMD `0x06`):
- **Red Plane:** Offset 7 to 132 (126 bytes)
- **Green Plane:** Offset 133 to 258 (126 bytes)
- **Blue Plane:** Offset 259 to 384 (126 bytes)

Following the planar packet upload, a CMD `0x04` configuration packet is written with `custom_flag = 0x01` and `effect_id = 0x12` (18), instructing the MCU to render the custom planar frame buffer permanently to flash.

---

### 5. High-Framerate Software Streaming Animation Engine

The software-driven animation engine streams real-time frames directly from the browser to the keyboard:
- **Hardware Shader Disablement:** On stream start, CMD `0x04` sets `custom_flag = 1, effect_id = 18`, safely pausing the MCU's internal autonomous shader loop so it does not overwrite host frames.
- **Dual Transmission:** Each frame transmits both **Planar CMD `0x06`** and **Direct CMD `0x08`** (interleaved RGB) ensuring complete compatibility across both official Aula firmwares and OpenRGB-compatible builds.
- **Keepalive Heartbeat:** Automated 600ms keepalive updates prevent the keyboard from timing out back to stock lighting while streaming is active.
- **Graceful Restoration:** Stopping the stream automatically restores the previously selected hardware effect without requiring keyboard reconnection.

---

## Application Architecture & Data Flow

### Project Layout

```
aula-f75-web/
├── src/
│   ├── components/
│   │   ├── Sidebar.tsx           # Navigation sidebar with connection status
│   │   ├── Header.tsx            # Main top bar with live connection state
│   │   ├── ThemeToggle.tsx       # Persisted dark/light theme switch
│   │   ├── KeyboardGrid.tsx      # Interactive 75% mechanical grid & LED preview
│   │   ├── Overview.tsx          # Hardware matrix view & status cards
│   │   ├── KeyRemapPanel.tsx     # Remap inspector, combo encoder & preset picker
│   │   ├── ShortcutsPanel.tsx    # Searchable Fn shortcut reference by OS mode
│   │   ├── RgbControlPanel.tsx   # Default/Simple lighting studio
│   │   ├── FnWinRepairWidget.tsx # Surgical Fn/Win repair toolkit
│   │   ├── BackupPanel.tsx       # Baseline capture, raw restore & A↔B diff tool
│   │   ├── LogViewer.tsx         # Real-time WebHID telemetry console
│   │   ├── LiveInputWidget.tsx   # Live keypress visualizer & HID debugger
│   │   └── ErrorBoundary.tsx     # UI error fallback
│   ├── debug/
│   │   ├── DebugCapturePanel.tsx # Opt-in local diagnostics capture & JSON export
│   │   └── debugLog.ts           # Bounded client-side diagnostic log
│   ├── services/
│   │   ├── webhid.ts             # Controller: connect, matrix/layer I/O, device settings
│   │   ├── transport.ts          # KeyboardTransport + wired / 2.4 GHz implementations
│   │   ├── rgbService.ts         # RGB protocol, per-key/palette I/O & animation engine
│   │   └── inputManager.ts       # DOM keyboard listener, matrix mapping & history
│   ├── types/
│   │   └── hid.ts                # Layout, HID usages, records, sleep presets & bitmasks
│   ├── App.tsx                   # Layout container, tab router & connect orchestration
│   ├── main.tsx                  # React entry point
│   └── index.css                 # Design tokens & key animations
├── tests/                        # Vitest unit tests
├── docs/                         # Protocol investigations and reference notes
├── public/
│   └── dump/                     # Captured RGB/config reports used as protocol references
├── .github/workflows/ci.yml      # Lint, test and build on push/PR
├── LICENSE                       # MIT
├── .nvmrc                        # Node 22
├── vitest.config.ts
├── package.json
├── vite.config.ts
└── tsconfig.json
```

### Layered Architecture

The codebase is organized into a small set of layers with a one-way dependency flow:

| Layer | Files | Responsibility |
| :--- | :--- | :--- |
| **Presentation** | `App.tsx`, `components/*` | Renders tabs, keyboard grid, remap controls, lighting studio and diagnostics. Holds React-level UI state. |
| **Controller** | `services/webhid.ts` | Owns the active device, transport, base/Fn keymap state, battery and device settings. Exposes connect/disconnect, layer-aware remapping, verified table writes, Windows lock, sleep timer, knob mode and diff/checksum helpers. |
| **Transport** | `services/transport.ts` | Abstracts the two physical links behind `KeyboardTransport`. Handles device detection, link preference, packet framing, retries and wake probes. |
| **Protocol service** | `services/rgbService.ts` | Implements the SinoWealth lighting protocol, per-key planar frames, hardware effect commits and software animation streaming. |
| **Input** | `services/inputManager.ts` | Listens for DOM key events, maps browser `KeyboardEvent.code` values to matrix indices, and keeps keypress history and debug telemetry. |
| **Shared model** | `types/hid.ts` | Single source of truth for the physical layout, HID usages, 4-byte record encoding, modifier bitmasks, shortcut presets and RGB definitions. |

`webhid`, `rgbService` and `inputManager` are module-level singletons. Each exposes a `subscribe()` callback, and `App.tsx` fans those updates into React state. Components do not call `navigator.hid` directly: matrix operations go through `webhid`, and lighting operations go through `rgbService`.

#### Transport contract

```ts
interface KeyboardTransport {
  readonly kind: 'wired' | 'wireless';
  readonly vendorId: number;
  readonly productId: number;
  open(): Promise<void>;
  close(): Promise<void>;
  isOnline(): Promise<boolean>;
  waitOnline(timeoutMs: number, onWait?: (elapsedMs: number) => void): Promise<boolean>;
  readBlock(layer: 0 | 1): Promise<Uint8Array>;
  writeBlock(layer: 0 | 1, data: Uint8Array, onProgress?: ProgressFn): Promise<void>;
  readBattery(): Promise<number | null>;
}
```

- `WiredTransport` uses 519-byte feature reports on report ID `6` and a synchronous request/response exchange.
- `DongleTransport` uses 20-byte output/input reports on report ID `0x13`, splits payloads into 14-byte chunks, acknowledges every written packet, retries lossy transfers and serializes operations through an internal promise queue.
- `pickControlDevice()` prefers the wired interface when both links are authorized, because it is lossless and exposes the full feature set.

### Runtime Data Flow

```mermaid
graph TD
  UI[React components] --> APP[App.tsx state and router]
  APP --> HID[webhid controller]
  APP --> RGB[rgbService]
  APP --> INP[inputManager]
  HID --> TR[KeyboardTransport]
  TR --> W[WiredTransport]
  TR --> D[DongleTransport]
  W --> USB[(USB HID interface)]
  D --> RX[(2.4 GHz receiver)]
  RGB -. direct feature reports .-> USB
  INP -. DOM key events .-> UI
```

#### 1. Connection and initial synchronization

```mermaid
sequenceDiagram
    autonumber
    participant UI as React UI
    participant HID as webhid
    participant T as KeyboardTransport
    participant KB as Keyboard MCU

    UI->>HID: connect()
    HID->>HID: getDevices() / requestDevice()
    HID->>HID: pickControlDevice() + createTransport()
    HID->>T: open()
    alt 2.4 GHz receiver
        HID->>T: isOnline()
        T->>KB: GET_ONLINE
        KB-->>T: online status
    end
    HID->>T: readBattery()
    HID->>T: readBlock(0)
    T->>KB: READ Table 0
    KB-->>T: 512-byte matrix
    T-->>HID: Uint8Array(512)
    HID->>HID: parse 128 key records
    HID-->>UI: notify(matrixData, records, modifiedCount)
```

1. `connect()` enumerates already-authorized HID devices. If no supported control interface is present, it opens the browser picker with both VID/PID filters.
2. The selected interface is wrapped in the appropriate `KeyboardTransport` and opened.
3. On a wireless link, the controller probes the keyboard with `GET_ONLINE`. If the keyboard is asleep, it waits for a keypress and retries.
4. Battery level is read when the link exposes it.
5. Table 0 is read and parsed into 128 four-byte records before `connect()` returns, so the UI already has data when the connected state is rendered.

#### 2. Matrix read and record parsing

- `readMatrixData()` requests the 512-byte Table 0 through the active transport.
- Every four bytes are decoded into a `KeyRecord` containing `matrixIdx`, raw `bytes`, the current `hidUsage` and the `originalUsage` from the session baseline.
- The 1024-byte `matrixData` buffer always contains Table 0 in the lower half. Over 2.4 GHz, Table 1 is read separately and placed in the upper half when the receiver responds. The wired feature-report interface exposes Table 0.
- The first successful read after connecting is stored as `connectedBaseline`. `originalUsage` and `modifiedCount` are computed against this per-session reference, so remaps made before the app connected become the reference for that session. Reconnecting establishes a new baseline.
- `modifiedCount` is the number of records whose four bytes differ from the baseline.

#### 3. Remap write and verification

1. Read the selected table: Table 0 (512 bytes) or Table 1 (504 bytes, 2.4 GHz only).
2. Copy it into a working buffer and patch the four bytes at `matrixIdx * 4`.
3. Encode the new record with `encodeKeyRecordBytes(usage)` for a single key, or `encodeComboBytes(modifiers, usage)` for a shortcut.
4. Write the selected table back through the transport.
5. Read it again and compare the four patched bytes with the intended record. A mismatch is reported as a verification failure; a success refreshes both layers and their modified counts.

Single-key remaps and custom shortcuts share this read–modify–write–verify flow. Base-layer writes use Table 0; Fn-layer writes use Table 1 over the receiver. `Reset All` batches the selected layer into one write.

#### 4. RGB lighting flow

`RgbControlPanel` never touches WebHID directly. It calls `rgbService`, which uses the shared `KeyboardTransport` for both links:

- **Configuration sync** — CMD `0x82` queries the model on the wired link; the 128-byte lighting block is read with `0x84` (wired) or `0x44` (2.4 GHz). In the 128-byte block, byte `9` is the custom-mode flag, byte `10` is the active effect ID, byte `15` is the Windows key lock, byte `24` is the sleep timer, byte `26` is the knob mode, and per-effect brightness/speed live at `56 + 2 * effectId`.
- **Hardware effects** — the modified 128-byte block is written with CMD `0x04`. Wired single-color modes also use the CMD `0x0A` color profile; the 2.4 GHz path writes the effect palette with `0x49/0x09`.
- **Per-key canvas** — writes the 378-byte planar table (`0x06` wired, `0x02` receiver), then sets the custom-mode flag and firmware custom effect `32` in the lighting block.
- **Software streaming** — wired only. Frames are generated at a 45 ms interval (about 22 FPS) and sent as both planar CMD `0x06` and direct CMD `0x08` payloads. A 600 ms keepalive prevents the keyboard from returning to its stock lighting. Stopping the stream restores the previously selected hardware effect.

The resulting `RgbConfigState` carries the active effect, brightness, speed, color mode, static color, per-key colors and streaming state. Components subscribe to this state for live previews.

#### 5. Live input flow

- `inputManager` installs capture-phase `keydown` and `keyup` listeners at startup.
- `PHYSICAL_CODE_TO_MATRIX` maps browser key codes (for example `KeyA`, `ArrowLeft`, `Space`) to physical matrix indices.
- Pressed indices feed `KeyboardGrid` and `LiveInputWidget`; completed combinations are added to an eight-entry key history.
- Debug entries record the source (`DOM` or `WebHID`), key code, mapped matrix index and optional raw report bytes. The debugger keeps the latest 50 entries.
- On wired links, `App` also attaches a WebHID `inputreport` listener for raw telemetry.

#### 6. Backup and differential analysis

- **Baseline export** — backups include the full `matrix1024` buffer plus `matrixBytes` and `table1Included` metadata. The checksum covers the bytes that were actually available from the active link.
- **Raw restore** — writes Table 0, reads it back for verification, and restores Table 1 as well when connected over 2.4 GHz. On the wired link, Table 1 is explicitly reported as skipped rather than written as zeros.
- **A↔B diff** — compares only the table range both captures contain. This prevents a wired capture (Table 0 only) from showing false differences against a wireless capture (Table 0 + Table 1).

### Runtime State Model

| State | Description |
| :--- | :--- |
| `isConnected` | Whether a supported control interface is open. |
| `linkKind` | `'wired'`, `'wireless'` or `null`. Drives the link badge and RGB availability. |
| `deviceName`, `vendorId`, `productId` | Identity of the active control interface. |
| `battery` | Battery percentage on 2.4 GHz; `null` when unavailable. |
| `matrixData` | 1024-byte matrix buffer. Lower 512 bytes are Table 0; upper 512 bytes are Table 1 when available. |
| `table1Available` | Whether Table 1 was actually read. False on the wired link, which exposes Table 0 only. |
| `records` | `Map<number, KeyRecord>` for matrix slots `0…127`, including raw bytes and current/original usages. |
| `modifiedCount` | Number of records that differ from the session baseline. |
| `logs` | Timestamped controller telemetry shown in the Diagnostics tab. |

### Link Capability Matrix

| Capability | Wired USB (`0x258A:0x010C`) | 2.4 GHz receiver (`0x3554:0xFA09`) |
| :--- | :---: | :---: |
| Key remapping (Table 0) | Yes | Yes |
| Fn-layer remapping (Table 1) | No | Yes |
| Fn / Windows key repair | Yes | Yes |
| Matrix read | Table 0 (512 B) | Table 0 + Table 1 (1024 B) |
| A↔B differential analysis | Yes | Yes |
| Battery level | Charging indicator only | Percentage + charging state |
| Rotary knob mode toggle | Volume / Lighting | Volume / Lighting |
| Hardware RGB effects | Yes | Yes |
| Per-key static colors | Yes | Yes |
| Software streaming | Yes | No (wired-only) |
| Wake / online probe | Not required | `GET_ONLINE` with retry |

### Extending the Application

- **New physical key or layout change:** add a `KeyDefinition` to `AULA_F75_LAYOUT`, map its browser code in `PHYSICAL_CODE_TO_MATRIX`, and add its stock usage to `DEFAULT_MATRIX_USAGES`.
- **New HID keycode:** append it to `HID_USAGES` with a category so it appears in the remap picker and search.
- **New shortcut preset:** append an entry to `SHORTCUT_PRESETS` with a modifier bitmask and trigger usage.
- **New RGB hardware effect:** add it to `AULA_RGB_EFFECTS`; add its ID to `COLOR_CAPABLE_MODES` in `rgbService.ts` if the effect accepts a single chosen color.
- **New transport:** implement `KeyboardTransport`, add detection logic and register it in `createTransport()`. Matrix reads, writes, verification, backups and lighting blocks then work through the same controller API. Only software streaming remains wired-only.

---

## Getting Started

### Prerequisites
- Node.js **20.19+** (Node 22 recommended; `.nvmrc` is included) and `npm`
- A Chromium-based browser supporting the W3C WebHID API (**Google Chrome**, **Microsoft Edge**, or **Brave**)

> **Note:** Firefox and Safari currently do not support WebHID.

### Installation & Local Development

1. Clone the repository and navigate into the app folder:
   ```bash
   cd aula-f75-web
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Start the Vite development server:
   ```bash
   npm run dev
   ```

4. Open `http://localhost:5173` in a supported browser.

### Available Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start the Vite development server at `http://localhost:5173`. |
| `npm run build` | Type-check with `tsc -b` and emit an optimized production build to `dist/`. |
| `npm run preview` | Serve the contents of `dist/` locally for a production preview. |
| `npm run lint` | Run `oxlint` over the project. |
| `npm test` | Run the Vitest suite once. |
| `npm run test:watch` | Run Vitest in watch mode. |

### Testing & CI

Unit tests live in `tests/` and run with Vitest:

```bash
npm test
```

The GitHub Actions workflow in `.github/workflows/ci.yml` runs `npm ci`, lint,
tests and the production build on pushes to `main`/`dev-01` and on pull requests.

### Production Build
To create an optimized production build:
```bash
npm run build
```

The generated `dist/` folder is static and can be deployed to any static host. WebHID requires a secure context, so the production site must be served over HTTPS (or from `localhost` during development).

### Diagnostics Capture

The **Diagnostics** tab includes an opt-in, client-side capture tool for troubleshooting and issue reports:

- Capture is **wired-only** and is greyed out until the keyboard is connected over USB.
- Click **Start capture**, reproduce the problem, then click **Download JSON**. The file contains controller logs, raw HID reports, keycodes, matrix reads, battery status and device settings.
- Logs live only in the current browser tab's memory. There is no backend upload; the JSON file is created locally by the browser and only shared if you attach it to a ticket.
- The log may contain raw HID bytes and keycodes, so review it before sharing.
- Download before reloading or closing the tab; both the controller log and the diagnostic capture are capped at 1000 entries.

---

## Usage Guide

### 1. Connecting the Device
1. Connect the keyboard either with its USB Type-C cable or through the 2.4 GHz receiver.
2. Click **Connect HID** in the sidebar or overview panel.
3. Select the keyboard (wired `0x258A:0x010C`) or the receiver (wireless `0x3554:0xFA09`) from the browser popup.
4. On a wireless link, wake the keyboard with a keypress if the app reports that it is asleep.

> **Capabilities by link:** base-layer key remapping, Fn/Win repair, matrix dumps, battery level, hardware lighting effects, color palettes, static per-key colors, Windows key lock, sleep timer and the diff tool work over both links. Fn-layer remapping is 2.4 GHz-only (Table 1). Software streaming animations remain wired-only because the 2.4 GHz RF link is much slower.

### 2. Key Remapping
1. Click any physical key on the virtual 75% keyboard grid to select its matrix index.
2. Choose a remapping mode:
   - **Single Key Remap:** Select a standard HID keycode from organized category tabs.
   - **Custom Shortcut / Combo:** Select modifier checkboxes (`Ctrl`, `Shift`, `Alt`, `Win`) combined with a key to bind macros like `Ctrl + Shift + C`.
   - **Preset Shortcuts:** Single-click productivity presets (`Cut`, `Copy`, `Paste`, `Undo`, `Select All`).
3. Click **Apply Remap**. The application writes the selected table to the device and verifies the write via a read-back check.

**Fn layer:** use the **Base / Fn layer** switch in the remap panel. Fn-layer reading and writing are enabled only over the **2.4 GHz receiver**; the wired interface does not expose Table 1. `Reset All` batches the selected layer into one write.

### 2a. Device Settings, Model & Disconnect
- The Overview model card shows the model reported by the keyboard (`0x82` model query on wired; product/receiver name over 2.4 GHz).
- **Windows key lock** and the **sleep timer** live in the Device Settings section. They are written to the keyboard lighting block and survive reconnects.
- **Fetch** reads the current Windows lock, sleep timer and knob mode from the lighting block without touching diagnostics capture. Changing a control writes it immediately.
- **Disconnect** is available from the Connection card and stops the active transport.

### 3. RGB Lighting & Animation Studio
The RGB Studio offers two modes:

- **Default** — the full studio:
  - **Hardware Effects:** Switch between built-in shaders, tune speed (0–4) and brightness (1–4), and choose color presets.
  - **Per-Key Canvas:** Paint individual keys and save the static per-key layout to keyboard flash.
  - **Software Streaming:** Run dynamic animations over the wired WebHID link (**wired only**).
- **Simple** — previous/next effect, brightness and speed only. This is the quickest mode for both USB and the 2.4 GHz receiver.

Over 2.4 GHz, hardware effects, palettes and static per-key colors work. Software streaming is disabled because the RF link is much slower.

### 4. Surgical Fn & Windows Key Repair
If the physical Fn key or Windows key stops working due to corrupted keymaps:
- Open the **Backup & Recovery** tab or use the repair widget on the Overview screen.
- Click **Run Surgical Fn Recovery**. This writes `[13, 0, 0, 0]` strictly to Matrix `#53` without resetting your custom layout.
- Click **Reset Win Key** to restore Matrix `#11` to `0xE3`.

### 5. Matrix Dumps & Differential Analysis
- **Capture Baseline:** Click **Capture Factory Baseline** to download a clean `KNOWN_GOOD_FACTORY_WINDOWS.json` backup containing checksums, matrix data and table-availability metadata.
- **Restore Raw:** Select a backup JSON and click **Restore Raw**. Table 0 is written and verified on both links; Table 1 is restored over 2.4 GHz only.
- **Diff Tool:** Capture State A (Windows mode) and State B (Mac mode) to run a byte-for-byte differential analysis over the table range both captures contain, isolating hardware mode flags without false upper-half differences.

### 6. Battery, Charging & Rotary Knob
- The **Overview** battery card shows the wireless percentage and a charging icon. Wired mode shows **Charging** with no percentage because the wired interface has no battery query; connect over 2.4 GHz to read the level.
- The **Rotary Knob** card in Overview switches the knob between **Volume** and **Lighting**. This writes byte 26 of the lighting block over either link.
- The physical knob still works independently: rotate to adjust volume/brightness, click to mute/cycle effects, and long-press ~3 seconds to toggle modes.

### 7. Themes & Shortcuts
- The **Theme** toggle in the header switches between the dark and light palettes. The choice is stored in `localStorage` and applied before React mounts so the page does not flash.
- The **Shortcuts** tab is an on-keyboard firmware reference grouped into system/connection, F-row, lighting, navigation and knob controls. The F-row table follows the **Windows / macOS / Android** selector, and the search box filters every group.
- Shortcuts are handled by the keyboard firmware and work without an OpenAula connection.

---

## Acknowledgments & Upstream References

This project builds upon reverse-engineering research and protocol implementations from the open-source community:

- **[veysiemrah/aula-rgb-controller](https://github.com/veysiemrah/aula-rgb-controller)** by **Veysi Emrah**:
  - Foundational reverse engineering of the SinoWealth / AULA F87 / F75 lighting protocol.
  - Discovery of the 4-step hardware write sequence (`0x0A` $\to$ `0x84` $\to$ `0x04`), planar RGB memory layout (CMD `0x06`), 14-group LED gap alignments, and direct mode handshakes.
- **[rodrigost23/OpenRGB](https://gitlab.com/rodrigost23/OpenRGB)** (and the upstream [OpenRGB](https://openrgb.org/) project) by **Rodrigo Tavares**:
  - Implementation of the `SinowealthKeyboard10cController`, `SinowealthKeyboard10cDevices`, and `RGBController_SinowealthKeyboard10c` drivers for SinoWealth PID `0x010C` devices.
  - Key mapping coordinates for the 122-key physical LED buffer, Direct LED streaming command (`0x08`), and keepalive heartbeat architecture.
- **[TrueIG/AULA-F75-configurator](https://github.com/TrueIG/AULA-F75-configurator)** by **TrueIG**:
  - Reverse engineering of the **2.4 GHz receiver** transport (`0x3554:0xFA09`): chunked 20-byte packets on Report ID `0x13`, per-packet acknowledgement and retry strategy, `GET_ONLINE` sleep probe, and the receiver's `SET_MATRIX` / `GET_MATRIX` table commands.
  - The wireless transport in `src/services/transport.ts` is a TypeScript port of that protocol.
- **[bakiakyol/aula-f75-hub](https://github.com/bakiakyol/aula-f75-hub)**:
  - Wired and wireless lighting/settings block layout, knob-mode byte (offset 26), wired command table (`0x84`/`0x04`), and firmware effect numbering.
- **[ushineko/sanshoku](https://github.com/ushineko/sanshoku)** and **[deepan-alve/womier-l65-linux](https://github.com/deepan-alve/womier-l65-linux)**:
  - 2.4 GHz `GET_STATUS` battery frame format: level byte, charging-state byte, and the `0x10` cable-connected state.

---

## License

MIT License — see [LICENSE](LICENSE). Designed for open reverse-engineering, hardware repair, and keymap configuration on AULA F75 devices.
