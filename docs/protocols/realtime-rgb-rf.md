# 2.4 GHz Realtime RGB Streaming (`0x88`) — Investigation

> **Status:** research and design note only. No implementation is included here.
> The wired realtime path remains the supported one; this document records what is
> known, what is inferred, and how a future RF implementation could be added safely.
>
> **Scope:** AULA F75, 2.4 GHz receiver `0x3554:0xFA09`, vendor report `0x13`.
> Bluetooth (`0x3554:0xFA07`) is out of scope.
>
> **Repo snapshot:** `317b735` (`feat: add dual-link lighting, battery and diagnostics controls`).
> **Date:** 2026-12-12.

## Evidence labels

Every non-trivial claim below is marked so future contributors can tell verified
hardware facts from guesses.

| Label | Meaning |
| :--- | :--- |
| **[V]** | Verified upstream on real AULA F75 hardware. |
| **[U]** | Present in upstream source/docs, but not necessarily hardware-verified by that author. |
| **[R]** | Behaviour of this repository, read directly from the source. |
| **[I]** | Inference from the above. Not directly observed. |
| **[?]** | Unknown / needs a hardware experiment. |

Upstream projects sometimes disagree, and one of them (Womier L65) explicitly
contradicts the F75 findings. Those conflicts are called out rather than smoothed
over.

---

## 1. Summary

### 1.1 The short version

- The F75's 2.4 GHz receiver **does** carry host-driven realtime frames on command
  `0x88`. This was verified on hardware with the custom effect active. **[V]**
- `0x88` has three known subcommands:
  - `0`: a 378-byte planar/interleaved frame that **does nothing on the F75**. **[V]**
  - `1`: a compact list of color groups, `[R,G,B,count,index…]`, used for per-key
    colors. **[V]**
  - `2`: three bytes `R,G,B` for the whole board. **[V]**
- Realtime frames are **fire-and-forget**: no acknowledgement, no retry, no error
  report, nothing written to flash. The keyboard shows the last complete frame and
  falls back to its own firmware effect after roughly 1.5–2 seconds without frames. **[V]**
- Payload size is the limiting factor. The official app caps a frame at 200 bytes;
  the upstream Python implementation deliberately keeps frames to **126 bytes
  (9 packets)** for smooth playback. **[V]/[U]**
- At a 5 ms gap between 20-byte packets, 9-packet frames are smooth; the observed
  rate is about 14 fps. At 8 ms, nothing is lost but motion visibly steps (~10 fps).
  Upstream caps animations at **20 fps** because faster streaming starves the
  keyboard's key scanning. **[V]**
- Full per-key color fidelity is **not practical** over RF: 122 independent LEDs
  would need roughly 610 bytes (44 packets), far beyond the 200-byte limit and
  around 4–5 fps even if accepted. RF streaming is therefore a **grouped-color**
  medium, not a per-key medium. **[I]**
- The current app's wired path (`0x06` planar + `0x08` direct, 45 ms interval,
  600 ms keepalive) is fundamentally different from `0x88`. A future RF
  implementation should be a separate codec and streamer, not a variation of the
  wired packet builder. **[R]**

### 1.2 Recommendation

Implement later, behind a capability flag, with these defaults:

- use `0x88` subcommand `2` for uniform frames (cheapest, 1 packet);
- use subcommand `1` with **stable spatial bands** and a hard **126-byte** budget;
- cap at **15–20 fps**, measure on hardware, and never exceed 20 fps;
- use a **5 ms** inter-packet gap;
- do **not** use subcommand `0`;
- do **not** send `0x88` frames through the existing acknowledged `writeCmd()`
  path;
- treat RF streaming as experimental and visually lower-fidelity than wired.

RF streaming performance is not a current project goal, so this remains a design
document until someone wants to build and hardware-test it.

---

## 2. What the repository does today

### 2.1 Transport layer (`src/services/transport.ts`)

The app has one `KeyboardTransport` interface with two implementations. **[R]**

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
  readBattery(): Promise<BatteryStatus | null>;
  readLightingBlock(): Promise<Uint8Array>;
  writeLightingBlock(data: Uint8Array): Promise<void>;
  readPerKeyColors(): Promise<Uint8Array>;
  writePerKeyColors(data: Uint8Array): Promise<void>;
  readPalettes(): Promise<Uint8Array>;
  writePalettes(data: Uint8Array): Promise<void>;
}
```

The wireless implementation (`DongleTransport`) already knows about `0x88`:

```ts
const CMD = {
  SET_MATRIX: 0x01,
  GET_MATRIX: 0x41,
  GET_ONLINE: 0x07,
  GET_STATUS: 0x4a,
  EVENT: 0x0a,
  REALTIME: 0x88,
} as const;
```

but only uses it to **drop** incoming `0x88` reports so they cannot pollute the
response queue:

```ts
// Realtime animation echoes are fire-and-forget and must not pollute the queue.
if ((r[1] & 0x7f) === (CMD.REALTIME & 0x7f)) return;
```

There is no method that sends a realtime frame.

Wireless packet framing is already correct for `0x88`:

- 20-byte packet: `[0]=0x13`, `[1]=command`, `[2]=total`, `[3]=index`,
  `[4]=(sub<<4)|len`, `[5..18]=payload`, `[19]=sum(bytes 0..18) & 0xFF`.
- 14-byte chunks.
- `writeCmd()` sends each packet and waits for an echo/ack, retrying up to 5 times
  with 100 ms backoff.
- `readAll()` reassembles multi-packet replies by index and retries.
- `exclusive()` serialises operations through a promise tail because the dongle has
  one response queue and one wake slot.

All of that is appropriate for configuration traffic and **wrong** for `0x88`
frames: realtime frames have no ack, and waiting/retrying would destroy the frame
rate. A future implementation needs a separate send path.

### 2.2 Wired streaming (`src/services/rgbService.ts`)

The existing realtime path is wired-only and uses two different commands, not
`0x88`:

1. **`0x06` planar** (`sendDirectFrameRaw`):
   - 519-byte feature report on report ID `6`.
   - header `06 00 00 01 00 7a 01` (command, reserved, reserved, total=1, index=0,
     length `0x017a` = 122 keys).
   - payload starts at packet offset 7:
     - `R[0..121]` at 7,
     - `G[0..121]` at 7+126,
     - `B[0..121]` at 7+252.
2. **`0x08` direct** (same function):
   - header `08 00 00 01 00 7a 01`.
   - interleaved `R,G,B` per key at `7 + i*3`, 122 keys.

The service sends both reports for every frame, because different AULA firmware
builds honour one or the other. **[R]**

Other wired details:

- Animation loop: `setInterval(..., 45)` → about **22 fps**.
- `isSendingFrame` drops a frame if the previous one is still being sent.
- `runExclusive()` serialises frames with configuration reads/writes.
- A 600 ms keepalive resends a frame built from `perKeyColors`/`staticColor` so the
  keyboard does not leave direct mode.
- Start sequence writes the 128-byte lighting block with `0x04`, setting
  custom flag `data[9]=1` (packet byte 16) and effect `data[10]=0x12` (packet byte
  17, effect 18), and opportunistically tries report IDs `0x39`/`0x3C`.
- Stop calls `setHardwareEffect(state.effectId)`, which re-writes `0x04`.

### 2.3 Where the wired-only assumption lives

A future RF implementation touches these points: **[R]**

| Location | Current behaviour |
| :--- | :--- |
| `rgbService.attachDevice()` | `stopSoftwareAnimation(false)` when `webhid.linkKind !== 'wired'`. |
| `rgbService.sendDirectFrame()` | Returns `false` unless `webhid.isWired`. |
| `rgbService.startSoftwareAnimation()` | Logs "requires the wired USB link" and returns unless `webhid.isWired`. |
| `rgbService` constructor comment | "The RGB studio speaks the wired feature-report protocol only." |
| `RgbControlPanel.tsx` | Stream tab is disabled for `linkKind === 'wireless'`, and the panel says "wired only". |
| `README.md` | Capability matrix says software streaming: wireless "No (wired-only)". |

The transport layer itself is not the blocker; the blocker is that RGB streaming
bypasses `KeyboardTransport` and talks to the raw HID device with wired feature
reports.

### 2.4 Wired vs 2.4 GHz at a glance

| Property | Wired `0x06` + `0x08` | RF `0x88` |
| :--- | :--- | :--- |
| Physical packet | 519-byte feature report, report ID 6 | 20-byte output report, report ID `0x13`, 14-byte chunks |
| Per-key fidelity | 122 independent colors | Grouped colors only (practical) |
| Frame payload | 378-byte planar + 366-byte interleaved (two reports) | 3 bytes (sub 2) or 3 + 4·groups + keys (sub 1), hard cap 200 bytes |
| Ack | None at protocol level; `sendFeatureReport` can fail | None by design |
| Current cadence | 45 ms (~22 fps) plus 600 ms keepalive | Not implemented; upstream suggests 5 ms packet gap and ≤20 fps |
| Persistence | None; needs keepalive | None; firmware fallback after ~1.5–2 s |
| Precondition | Custom mode / effect 18 + flag | Custom effect active (effect 32 verified) |
| Failure visibility | USB write error | Silent frame loss |
| Best use | Smooth full-color animation | Slow/medium animations, bands, pulses, ambient effects |

---

## 3. The `0x88` protocol

### 3.1 Framing

`0x88` uses the same 20-byte vendor framing as every other dongle command. **[V]**

```text
byte  0      0x13                    report ID
byte  1      0x88                    command (bit 7 set = no reply)
byte  2      total packets           number of packets in this frame
byte  3      packet index            0-based
byte  4      (sub << 4) | length     subcommand in the high nibble, payload length 0..14 in the low nibble
byte  5..18  payload                 14 bytes maximum
byte  19     checksum                sum(bytes[0..18]) & 0xFF
```

Notes:

- `0x88` has bit 7 set. In this protocol family, commands with bit 7 set (and
  `0x06`) get **no reply**. That is why realtime frames have no ack. **[V]**
- `byte 4` is the only place the subcommand appears. There is no separate subcommand
  byte.
- The frame is delimited by `total` and `index`; there is no terminator and no
  length field for the whole frame.
- Payload chunks are 14 bytes except possibly the last one.
- The checksum is a simple 8-bit sum, not a CRC. **[V]**
- The official app waits about 15 ms between packets for configuration writes.
  Realtime needs a much shorter gap (§4.1), which is one reason the two paths
  should not share a sender. **[V]/[U]**

### 3.2 No acknowledgements

This is the most important behavioural difference from configuration traffic.

- `0x88` frames get **no echo/ack**. Nothing confirms arrival. **[V]**
- There is no error bit, no sequence retry, no read-back. **[V]**
- The keyboard applies a frame only when it has the complete frame; a partial frame
  is not drawn. This is inferred from the observation that an unchanged 14-packet
  frame displays steadily rather than tearing or half-updating. **[I]**
- A lost packet therefore loses the **whole frame**, not one key. The previous
  complete frame remains until the next complete frame arrives. **[I]**
- Some upstream code still filters `0x88` input reports defensively. TrueIG's
  transport drops them, and OpenAula already does the same. Treat any such report
  as noise regardless of whether the firmware actually echoes it. **[U]/[R]**

Consequences for the transport design:

- Do **not** call `recv()` for `0x88`.
- Do **not** retry a packet on timeout.
- Do **not** use `writeCmd()`; its ack wait and 100 ms retry backoff would turn one
  frame into hundreds of milliseconds.
- Do **not** enqueue `0x88` reports into the response queue; the existing filter is
  correct.

### 3.3 Known subcommands

| Sub | Payload | Effect on F75 | Status |
| :---: | :--- | :--- | :--- |
| `0` | 378 bytes | Nothing | **[V]** verified no-op on F75; official app only uses it for devices with a class flag the F75 never sets. |
| `1` | Groups `[R,G,B,count,index…]`, back-to-back, ≤200 bytes | Per-key colors; unlisted keys dark | **[V]** verified on hardware. |
| `2` | `R G B` (3 bytes) | Whole board one color | **[V]** verified on hardware. |
| `0x8E` | Music/light-bar data | Untested | **[U]** not part of this design. |

#### 3.3.1 Subcommand `0` — 378-byte planar/interleaved frame

What is known:

- The payload is 378 bytes. **[V]**
- Upstream describes it as "planar or interleaved RGB". **[U]**
- It produces **no visible effect on the F75**, even with the custom effect active. **[V]**
- The official app only uses it for devices where a class flag is set, and the
  F75's class never sets that flag. **[U]**

What is not known:

- Which exact layout the firmware would expect (three 126-byte planes vs 126
  interleaved RGB triples). Both total 378 bytes. **[?]**
- Whether an additional index/format selector is needed. **[?]**
- Whether any F75 firmware revision ever honours it. **[?]**

**Do not implement sub `0`.** It is a dead end on this keyboard. If someone wants
to experiment, capture the official app's traffic on a device where it is used and
compare byte-for-byte; do not guess.

#### 3.3.2 Subcommand `1` — grouped per-key colors

This is the useful per-key format. The payload is a sequence of groups, with no
global header and no group count:

```text
Group:
  byte 0   R
  byte 1   G
  byte 2   B
  byte 3   count n        number of LED indices that follow
  byte 4.. index[0..n-1]  one byte per LED/key index

Repeated until the payload ends.
```

Properties, verified on hardware: **[V]**

- Keys not listed in any group are **dark**.
- Groups are applied together as one frame; there is no per-group timing.
- A single group can cover the whole board (one color), but sub `2` expresses that
  in 3 bytes instead of 126.
- To turn everything off, upstream uses a single dark key group:
  `[0,0,0,1,0]`.
- The order of groups does not matter semantically; keep it stable for predictable
  rendering. **[I]**
- `count` is one byte, so a group can hold up to 255 indices. The global payload
  cap makes that moot.
- Index values are LED/key slots (`0..125` on this platform; the 378-byte per-key
  table is 126 slots × 3, of which 122 are physical keys). On the F75 they coincide
  with the keymap matrix indices. **[V]/[I]**

Illustrative encoding (derived from the format, not a captured frame):

```text
Three keys 0, 1, 2 in red:
  FF 00 00 03 00 01 02

Two groups: keys 0..9 blue, keys 10..19 green:
  00 00 FF 0A 00 01 02 03 04 05 06 07 08 09
  00 FF 00 0A 0A 0B 0C 0D 0E 0F 10 11 12 13
```

The second example is 28 bytes: two groups of 10 keys, `2*(4+10)`. It fits in two
packets. The first is 7 bytes, one packet.

Grouping rules that matter visually: **[V]/[I]**

- **Keys that move between groups from one frame to the next flicker.** Keep each
  key in the same group for the whole animation.
- A frame is not blended or interpolated by the firmware; colors jump from frame
  to frame. **[I]**
- Because unlisted keys are dark, a sparse frame can be cheap: list only lit keys.
- The host is responsible for brightness scaling; there is no brightness byte in
  the frame.

#### 3.3.3 Subcommand `2` — whole-board color

Payload is exactly three bytes:

```text
byte 0  R
byte 1  G
byte 2  B
```

- Verified: the whole board shows that color. **[V]**
- One packet, minimum possible frame.
- Ideal for pulses, breathing, strobes, and any animation where all keys share a
  color.
- Unknown: whether "whole board" includes the side light bar or only the key LEDs.
  **[?]** Do not rely on it for side-light effects.
- A three-zero payload is a convenient "all off" frame; upstream's group encoder
  uses a one-key dark group instead, which is equally valid.

### 3.4 Frame lifecycle and fallback to firmware effect

- The keyboard displays the most recent complete frame until another arrives. **[V]**
- After roughly **1.5–2 seconds** without frames, it returns to its own firmware
  effect. **[V]**
- Nothing is written to flash. Realtime frames do not wear the config/per-key
  storage. **[V]**
- Stopping the host stream therefore has a natural, safe fallback even if the app
  crashes. The only caveat is the effect that is active when frames stop (§3.5).
- Typing continues normally while frames stream; upstream did not observe dropped
  key releases during realtime streaming. **[V]** This is a meaningful advantage
  over configuration writes, which can drop a key release while the firmware is
  busy.

### 3.5 Precondition: which firmware effect must be active?

- Upstream verified `0x88` on the F75 **with the custom effect active**. **[V]**
- The F75's custom per-key effect number is **32** (per-key table via `0x02`).
  Upstream's sweep of firmware effects found that 18–31 show nothing as standalone
  effects; OpenAula's wired stream uses effect 18 *together with the custom flag*
  as a shader-pause mode, which is a different use. **[V]/[R]**
- It is **unknown** whether `0x88` overrides a non-custom firmware effect (static,
  breathing, rainbow, etc.) or whether those effects fight the frames. **[?]**
- TrueIG's configurator streams animations over the 2.4 GHz receiver without an
  obvious per-animation effect switch in `animations.js`; it restores the LED block
  on stop. This suggests `0x88` may work over whatever effect is active, but the
  code does not prove it. **[U]/[?]**
- The safe assumption for a future implementation: put the keyboard into custom
  mode first (`data[9]=1`, `data[10]=32`), optionally seed the 378-byte per-key
  table with `0x02`, then stream. **[I]**

Start/stop implications:

- Switching effect with `0x04` writes the persistent lighting block. Do it **once
  at start and once at stop**, never per frame.
- If the app crashes while custom effect 32 is active and no frames arrive, the
  keyboard falls back to effect 32, i.e. the stored per-key table. If that table is
  empty/black, the keyboard looks dark. Mitigation: seed a sensible fallback
  (current static colors or the user's per-key canvas) before streaming, or restore
  in a `visibilitychange`/`beforeunload` handler. **[I]**
- Writing the lighting block over RF is a real settings write, and upstream
  deliberately refuses settings writes over the dongle after a report that a radio
  write left another F75 unable to type until reflashed. OpenAula already writes
  hardware effects and per-key tables over RF, so this project has accepted that
  risk; still treat "change effect over RF" as the riskiest part of the feature.
  **[U]/[R]**

### 3.6 Payload size limits

- Official app maximum: **200 bytes** per realtime frame. **[V]**
- Practical smooth maximum: **126 bytes / 9 packets**, because longer frames lose
  more packets. **[V]**
- Absolute protocol maximum is much higher (`total` and `index` are one byte each),
  but it is irrelevant: the keyboard and RF link become unreliable long before
  that. Do not exceed 200 bytes even if a test seems to work.
- The 200-byte cap is on the **frame payload**, not the 20-byte packets.

Frame size formula for sub `1`:

```text
payload_bytes = 4 * number_of_groups + number_of_listed_keys
packets       = ceil(payload_bytes / 14)
```

For a full 122-key frame with `G` groups:

```text
payload_bytes = 122 + 4G
```

This is why full-board frames are so constrained: the key list alone consumes 122
of the 126 smooth-budget bytes, leaving room for exactly one group. Multiple colors
require either fewer lit keys or accepting 10–14 packets and a lower frame rate.

---

## 4. Timing and practical frame rate

### 4.1 Packet gap

Measured on hardware by watching the board: **[V]**

| Gap between packets | Result |
| :--- | :--- |
| 0–1 ms | Nothing displays at all. The keyboard cannot process frames that fast. |
| 2–3 ms | Frames play, but some are silently lost; visibly choppy. |
| 5 ms | Smooth. About 14 fps for 9-packet frames in the upstream test. |
| 8 ms | No lost frames, but visibly stepped; about 10 fps. |

Use **5 ms** as the starting point. The exact optimum may vary with firmware and
host scheduling; measure again on the target unit.

### 4.2 Size arithmetic

All times below are `packets × 5 ms`, ignoring host scheduling overhead. They are
**ceilings**, not promises. The last column is the raw protocol ceiling; real
throughput is lower (see §4.4).

| Frame shape | Payload bytes | Packets | Packet time @5 ms | Ceiling fps | Verdict |
| :--- | ---: | ---: | ---: | ---: | :--- |
| Sub `2`, whole board | 3 | 1 | 5 ms | 200 | Best case; app cap 20 fps applies. |
| Sub `1`, 122 keys, 1 group | 126 | 9 | 45 ms | 22.2 | Whole board one color; same result as sub `2` but 9× the traffic. |
| Sub `1`, 122 keys, 2 groups | 130 | 10 | 50 ms | 20.0 | Two colors; at the 20 fps cap. |
| Sub `1`, 122 keys, 4 groups | 138 | 10 | 50 ms | 20.0 | Four bands. |
| Sub `1`, 122 keys, 6 groups | 146 | 11 | 55 ms | 18.2 | Six bands. |
| Sub `1`, 122 keys, 8 groups | 154 | 11 | 55 ms | 18.2 | Eight bands. |
| Sub `1`, 122 keys, 10 groups | 162 | 12 | 60 ms | 16.7 | |
| Sub `1`, 122 keys, 12 groups | 170 | 13 | 65 ms | 15.4 | |
| Sub `1`, 122 keys, 16 groups | 186 | 14 | 70 ms | 14.3 | Near the practical packet limit. |
| Sub `1`, 122 keys, 19 groups | 198 | 15 | 75 ms | 13.3 | At the 200-byte cap. |
| Sub `1`, 122 keys, 20 groups | 202 | 15 | 75 ms | 13.3 | **Over the 200-byte cap; do not send.** |
| Sub `1`, 122 keys, 122 groups | 610 | 44 | 220 ms | 4.5 | Full per-key colors; impossible in practice. |
| Sub `0`, 378-byte frame | 378 | 27 | 135 ms | 7.4 | Does not display on F75 anyway. |

Partial frames are much cheaper. For example, 60 lit keys:

| Frame shape | Payload bytes | Packets | Packet time @5 ms | Ceiling fps |
| :--- | ---: | ---: | ---: | ---: |
| 60 keys, 1 group | 64 | 5 | 25 ms | 40.0 |
| 60 keys, 4 groups | 76 | 6 | 30 ms | 33.3 |
| 60 keys, 8 groups | 92 | 7 | 35 ms | 28.6 |
| 60 keys, 12 groups | 108 | 8 | 40 ms | 25.0 |
| 60 keys, 16 groups | 124 | 9 | 45 ms | 22.2 |

### 4.3 Frame-rate cap

Independent of packet count, upstream caps host animation at **20 fps**. Faster
streaming starves the keyboard's key scanning. **[V]**

- Minimum frame interval: **50 ms**.
- At 20 fps, a 9-packet frame spends 45 ms transmitting and leaves only 5 ms of
  headroom. Jitter or a slow host will miss the deadline.
- A 10–15 fps stream (67–100 ms per frame) is much more robust and looks smoother
  than a nominal 20 fps stream that occasionally misses a frame.

OpenAula's current wired loop is 45 ms (~22 fps). That is a useful comparison, not
a target for RF.

### 4.4 Measured vs theoretical

Upstream measured roughly **14 fps** for 9-packet frames at a 5 ms gap, while the
pure packet arithmetic gives 22 fps. The difference is host and firmware overhead:
scheduling, report submission, and the keyboard's frame handling. At an 8 ms gap
the measured rate was about 10 fps versus a 13.9 fps ceiling. **[V]**

Practical planning numbers:

| Target | Recommended frame size | Expected result |
| :--- | :--- | :--- |
| Ambient pulse / breathing | sub `2` (3 bytes) | 20 fps cap easily; smooth. |
| Slow wave / gradient | 8–12 groups, 122 keys (55–65 ms) | About 12–15 fps; acceptable. |
| Fast rainbow | sub `2` or many bands | Sub `2` is smooth but monochrome; many bands drop to ~12 fps. |
| Fire / matrix | 6–10 bands, partial frames | 15–20 fps; flicker hides occasional drops. |
| Full per-key fidelity | 122 groups (610 bytes) | Not viable; 4–5 fps and over cap. |

### 4.5 What "choppy" means in practice

- One dropped frame at 20 fps holds the previous image for 50 ms. Usually
  imperceptible for slow motion; visible on fast sweeps.
- Several consecutive dropped frames produce obvious stutter.
- Because frames are applied atomically, a dropped packet does **not** tear the
  image; it drops the whole frame. **[I]**
- If frames stop for 1.5–2 s, the firmware effect takes over. This is a hard visual
  discontinuity (custom animation → built-in effect), not a graceful fade. **[V]**
- The UI must not promise "60 FPS" over RF. The current stream panel's "60 FPS
  ultra-fluid rainbow" copy is already inaccurate for the wired 22 fps path, and
  would be more inaccurate for RF. **[R]**

### 4.6 What cannot be streamed over RF

- Independent per-key colors at a useful frame rate.
- Subcommand `0` planar frames (no effect on F75).
- Anything requiring more than 200 bytes.
- Anything requiring acknowledgement or guaranteed delivery.
- Bluetooth (upstream refuses; too slow and lossy). **[U]**

---

## 5. RF link reliability

### 5.1 Why RF is different

The 2.4 GHz link is lossy and has no link-layer retransmission for `0x88`. The
configuration path works around this with per-packet acks and retries; realtime
frames cannot, because retrying destroys timing. **[R]/[V]**

### 5.2 Observed behaviour

- Frames are silently lost; the host cannot detect which. **[V]**
- Longer frames lose more packets. Keep to about 9 packets (126 bytes). **[V]**
- A frame that does not change displays steadily even at 14 packets, which is why
  frame application is believed to be atomic. **[V]/[I]**
- Keys that change group membership between frames flicker. **[V]**
- Typing works normally while frames stream. **[V]**
- Range, interference, receiver orientation, and USB port all affect loss rates;
  no quantitative data is available. **[?]**

### 5.3 What a future implementation can do about it

- Stay well below the cap: 126 bytes / 9 packets, 10–15 fps.
- Keep group membership stable across frames.
- Coalesce frames: never queue more than one; drop stale frames rather than send a
  backlog.
- Prefer sub `2` when the frame is uniform; one packet is dramatically more robust
  than nine.
- Do not duplicate frames as "FEC"; doubling traffic increases congestion and
  battery drain, and the lost frame is usually already stale by the time a
  duplicate arrives.
- Accept that the animation is best-effort. If visual guarantees matter, use the
  wired path or a firmware effect.

### 5.4 Power and sleep

- RF + LEDs drains the battery faster than a firmware effect. TrueIG warns about
  this in its animation UI. **[U]**
- Whether the sleep timer can doze the keyboard mid-stream is unknown. Realtime
  traffic may count as activity and keep it awake; the 2.4 GHz link otherwise
  fast-dozes after a few minutes idle. **[?]**
- A future implementation should check `isOnline()` before starting, stop and
  prompt on failure, and avoid leaving a 20 fps stream running in a background tab
  or on battery without user intent. **[I]**

### 5.5 Conflict with configuration traffic

The dongle has a single vendor endpoint and a single response queue. Interleaving
matrix reads/writes with realtime packets would at best delay frames and at worst
confuse the parser. A future implementation must serialize frames against other
transport operations (see §6.3). **[R]/[I]**

---

## 6. Fitting a future implementation into `KeyboardTransport`

The transport abstraction is the right place to hide the 20-byte packet layer, but
the current interface has no realtime concept. The design below keeps the
transport dumb and puts animation policy in the RGB service.

### 6.1 Proposed capability interface

Add an optional realtime capability rather than forcing every transport to
implement it:

```ts
export type RealtimeSubcommand = 1 | 2;

export interface RealtimeCapabilities {
  /** True when this link can display host-driven frames. */
  supported: boolean;
  /** Firmware/official-app payload cap. 200 for the F75 receiver. */
  maxPayloadBytes: number;
  /** Recommended payload size for smooth playback. 126 for the F75 receiver. */
  smoothPayloadBytes: number;
  /** Minimum interval between frame starts, in ms. 50 = 20 fps. */
  minFrameIntervalMs: number;
  /** Default gap between 20-byte packets. 5 ms empirically. */
  packetGapMs: number;
}

export interface RealtimeFrame {
  /** 1 = grouped per-key, 2 = whole board. Ignored by the wired codec. */
  sub: RealtimeSubcommand;
  /** Encoded payload; must be <= maxPayloadBytes. */
  payload: Uint8Array;
}

export interface RealtimeSendOptions {
  /** Abort between packets, never mid-packet. */
  signal?: AbortSignal;
  /** Override the default inter-packet gap. */
  packetGapMs?: number;
}

export interface RealtimeSendResult {
  /** Number of 20-byte packets submitted. */
  sentPackets: number;
  /** True when a pending control operation caused this frame to be dropped. */
  skipped: boolean;
}

export interface KeyboardTransport {
  // ... existing members ...
  readonly realtime: RealtimeCapabilities | null;

  /**
   * Send one already-encoded realtime frame.
   * Resolves after the last packet has been submitted (not acknowledged).
   * Rejects only on local transport errors (device gone), never on RF loss.
   */
  sendRealtimeFrame(
    frame: RealtimeFrame,
    options?: RealtimeSendOptions,
  ): Promise<RealtimeSendResult>;

  /**
   * Optional link-specific setup/teardown for host-driven rendering.
   * Wired: select custom mode / effect 18.
   * Wireless: select custom effect 32 and optionally seed the per-key table.
   */
  beginRealtime?(signal?: AbortSignal): Promise<void>;
  endRealtime?(restore: boolean): Promise<void>;
}
```

Why this shape:

- The packet layer (chunking, checksum, sub nibble, 5 ms gap) stays in
  `DongleTransport`.
- The visual policy (how many bands, how to quantize, which animation) stays in
  `rgbService` or a new pure codec module.
- `RealtimeFrame` is already encoded, so the transport needs no knowledge of
  animation geometry or the 122-key layout.
- `realtime: null` makes the wired-only fallback explicit; no feature detection by
  string or `kind === 'wireless'` checks scattered through the UI.

For the wired link, `sendRealtimeFrame()` can ignore `sub` and send both `0x06` and
`0x08` reports, preserving today's dual-command compatibility. Alternatively, keep
the wired path in `rgbService` and only implement the new methods on the dongle;
the capability object makes that migration incremental.

### 6.2 Encoding boundary

Put pure encoder functions in a new module (for example
`src/services/realtimeCodec.ts`) with no HID dependency:

```ts
export function encodeWholeBoard(rgb: RGBColor): RealtimeFrame;
export function encodeGroups(
  colors: readonly (RGBColor | null)[],
  groups: readonly number[][],
  options?: { maxBytes?: number; quantizeStep?: number },
): RealtimeFrame | null;
```

Benefits:

- Unit-testable without a device.
- The same encoded frame can be logged in diagnostics.
- Size/limit checks happen before touching USB.
- The animation layer can choose stable bands once and reuse them every frame.

### 6.3 Queueing and mutual exclusion

The existing `DongleTransport.exclusive()` serialises whole operations. Realtime
needs a slightly different policy because a frame is a burst of packets, and a
configuration read must not be inserted in the middle of it.

Recommended design:

1. Reuse the **same** promise tail that already backs `exclusive()`. Do not add a
   second independent chain; two chains would allow a control op and a frame to run
   concurrently.
2. Add a `controlPending` counter. `exclusive()` increments it *before* enqueuing
   and decrements it after the operation settles.
3. `sendRealtimeFrame()` enqueues one task on the shared tail. When the task starts,
   it checks `controlPending`. If a control operation is already waiting, the frame
   is skipped (`{ skipped: true }`) so the control op is not delayed by a burst of
   stale animation packets.
4. If no control op is waiting, the task sends all packets of the frame. A control
   op enqueued during the frame waits at most one frame (≤70 ms with the 9-packet
   budget), which is acceptable.
5. The animation loop awaits only the returned promise; it does not need a second
   lock. At 10–15 fps a 45–70 ms send fits inside the frame interval. If a control
   op takes longer, the next animation tick is simply late and the streamer skips
   the frame it missed.
6. Never call `sendRealtimeFrame()` from inside another `exclusive()` callback;
   that would deadlock the tail.

Pseudo-code (same tail as the existing `exclusive()`):

```ts
private tail: Promise<void> = Promise.resolve();
private controlPending = 0;

private enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = this.tail.then(fn, fn);
  this.tail = run.then(() => undefined, () => undefined);
  return run;
}

sendRealtimeFrame(frame, opts): Promise<RealtimeSendResult> {
  return this.enqueue(async () => {
    if (this.controlPending > 0) {
      return { sentPackets: 0, skipped: true };
    }
    const sentPackets = await this.sendRealtimePackets(frame, opts);
    return { sentPackets, skipped: false };
  });
}

// Control path: same tail, but mark the operation as pending before enqueuing.
private exclusive<T>(fn: () => Promise<T>): Promise<T> {
  this.controlPending++;
  const run = this.enqueue(fn);
  return run.finally(() => { this.controlPending--; });
}
```

The exact implementation can be simpler: because `exclusive()` already serialises
everything, a realtime frame sent through `exclusive()` is safe, but callers must
be prepared for a 45–70 ms delay. Start simple, measure, then add the frame-skipping
gate if control latency matters.

### 6.4 Keepalive

There are two different "keepalive" concepts; do not conflate them.

1. **Wired direct-mode keepalive:** OpenRGB and OpenAula resend a frame after
   ~0.6–1 s so the keyboard stays in direct mode. The current app uses 600 ms. **[R]/[U]**
2. **RF frame hold:** each frame is displayed until the next complete frame; after
   ~1.5–2 s without frames, the firmware effect returns. **[V]**

For RF:

- While an animation runs at ≥1 fps, no separate keepalive is needed; the frames
  themselves refresh the hold.
- If the animation is paused but the user wants to keep the last image, resend the
  last payload every ~500–750 ms. That is well inside the 1.5 s fallback. But it
  costs packets and battery; a better default is to stop and restore the hardware
  effect.
- Do not run a 20 fps "keepalive" when nothing changes; send the smallest possible
  frame (sub `2` if the image is uniform, otherwise the last grouped frame) at a
  low rate.

### 6.5 Cancellation and shutdown

- `AbortSignal` is checked **between packets**, never in the middle of a
  `sendReport`. A 20-byte report is atomic from the host's perspective.
- If aborted, stop sending the remaining packets. The keyboard keeps the last
  complete frame and eventually falls back on its own.
- Shutdown sequence:
  1. clear the animation interval / RAF;
  2. abort the in-flight frame;
  3. await the frame tail;
  4. restore the saved 128-byte lighting block with `0x04` (effect, custom flag,
     brightness/speed) if `restore` is true;
  5. optionally read the lighting block back to verify.
- Register `visibilitychange` and `pagehide`: a hidden tab's timers are clamped
  (often to 1 s), which guarantees missed frames and a visible fallback. Stop the
  stream when hidden; resume only if the user explicitly returns to the tab and
  streaming is still requested.
- Handle device disconnect: `sendReport` rejection → stop, clear state, notify UI.
  Do not retry into a dead device.

### 6.6 Error handling and verification

- There is no protocol-level success signal. The only errors are local:
  device closed, `sendReport` rejection, abort.
- After `endRealtime()`, a read-back of the lighting block can verify that the
  effect/custom flag were restored. This is a settings verification, not a frame
  verification.
- Diagnostics can record frame metadata (sub, bytes, packets, gap, duration) but
  must not claim delivery.
- Consider a one-time start probe: send a benign whole-board frame (e.g. current
  static color) and ask the user to confirm the keyboard changed. If not, disable
  RF streaming for that device/firmware. **[I]**

### 6.7 Timer accuracy

The RF protocol is sensitive to the inter-packet gap: 0–1 ms displays nothing, and
2–3 ms causes loss. `setTimeout()` on the main thread can be coalesced or delayed
by rendering work. Mitigations:

- Measure with `performance.now()` and sleep the remaining time rather than relying
  on interval drift.
- Keep the main thread free during a frame; avoid React renders between packets.
- Consider a dedicated Web Worker timer, as TrueIG does with a blob worker, if
  main-thread jitter proves problematic. **[U]**
- Do not use `requestAnimationFrame` for packet pacing; it is tied to display
  refresh and stops in background tabs.
- A frame loop at 10–15 fps is much easier to schedule reliably than 20 fps.

---

## 7. Encoding OpenAula's animations for RF

### 7.1 From 122 colors to groups

`rgbService` already produces a `(RGBColor | null)[]` of length 122, indexed by
`matrixIdx`. The RF encoder should:

1. Drop `null` and fully black entries (unlisted keys are dark).
2. Assign each remaining key to a **fixed** group (band) chosen once per
   animation, not per frame.
3. Compute a representative color per group (average or median).
4. Optionally quantize colors to reduce distinct groups (e.g. steps of 8/16/32).
5. Serialize groups in a stable order.
6. Reject the frame if it exceeds the byte budget; fall back to fewer groups or
   sub `2`.

### 7.2 Stable bands

The upstream Python encoder's key insight: keys must not migrate between groups
from frame to frame, or they flicker. It therefore builds fixed bands along the
animation's direction, puts theme accent keys in their own fixed groups, and only
changes each group's color. It also keeps a couple of spare groups for keys that
stand out (for example a flashing key). **[V]/[U]**

For OpenAula's four animations:

| Animation | Suggested RF strategy |
| :--- | :--- |
| `pulse` | Sub `2`, one color; apply host-side brightness. Best-case RF effect. |
| `rainbow` | 8–12 fixed vertical bands along X; one hue per band per frame. |
| `matrix` | 6–10 fixed horizontal bands/rows; quantize green levels. |
| `fire` | 6–10 fixed bands along Y, plus 1–2 accent groups for hot spots. |

If a frame would exceed 126 bytes, reduce the number of bands before reducing the
frame rate. A 6-band frame at 15 fps looks better than a 16-band frame at 8 fps.

### 7.3 Fast path: sub `2`

Use sub `2` whenever all lit keys share one color (within a small tolerance):

- pulse/breathing;
- solid color;
- flash/strobe;
- "all keys off".

This is 3 bytes and one packet, the most reliable RF frame possible. It also makes
the 20 fps cap trivial.

### 7.4 Suggested defaults

```text
maxPayloadBytes:      200   // hard reject above this
smoothPayloadBytes:   126   // target for grouped frames
packetGapMs:          5
minFrameIntervalMs:   50    // 20 fps hard cap
targetFrameInterval:  67    // ~15 fps default
maxGroupsFullBoard:   16    // 186 bytes, ~14 packets
```

Make these constants, not scattered magic numbers, and expose them through the
realtime capability object so tests and diagnostics agree.

---

## 8. Phased implementation plan

### Phase 0 — Research (this document)

**Deliverable:** this file.

**Done when:** contributors can explain why RF streaming is grouped, capped at
~20 fps, and separate from the wired `0x06`/`0x08` path.

### Phase 1 — Packet primitive in the dongle transport

**Deliverables:**

- `sendRealtimeFrame()` / `sendRealtimePackets()` in `DongleTransport`.
- Correct `total`, `index`, `(sub << 4) | len`, checksum.
- No ack wait, no retry, no response-queue use.
- 5 ms default gap with `performance.now()` pacing.
- `AbortSignal` support between packets.
- Unit tests with a fake HID device.

**Acceptance:**

- A 3-byte sub `2` frame produces one 20-byte packet with checksum
  `sum(bytes[0..18]) & 0xFF`.
- A 126-byte sub `1` frame produces exactly 9 packets, indices 0–8, last length 14.
- A 130-byte frame produces 10 packets, last length 4.
- No read/recv call is made for `0x88`.
- Aborting after packet 2 leaves packets 3+ unsent.
- No regression in matrix/config tests.

### Phase 2 — Pure RF encoder

**Deliverables:**

- `realtimeCodec.ts` with `encodeWholeBoard()` and `encodeGroups()`.
- Stable band assignment, quantization, byte-budget enforcement.
- Rejection above 200 bytes; preference for ≤126.
- Golden tests for representative animations.

**Acceptance:**

- All-red 122 keys → sub `2` (3 bytes).
- Two-band frame → expected group bytes and packet count.
- Unlisted keys absent and therefore dark.
- 122 unique colors → encoder refuses or degrades to a smaller band count; never
  emits >200 bytes.
- Output is deterministic for a given frame and band map.

### Phase 3 — RF streamer service

**Deliverables:**

- Start/stop lifecycle in `rgbService` (or a small `RealtimeStreamer` class).
- Save/restore the 128-byte lighting block; set custom flag + effect 32 once.
- Optional seed of the 378-byte per-key table via `0x02`.
- Frame coalescing/backpressure: at most one frame in flight.
- Visibility handling; abort on detach/disconnect.
- Feature flag (e.g. `REALTIME_RF_ENABLED`) default off.

**Acceptance:**

- Starting on wireless no longer immediately returns.
- Stream produces frames at the configured interval; a slow device drops frames
  rather than queueing them.
- Stop restores the previous effect and custom flag.
- Hiding the tab stops the stream; returning does not resume unexpectedly.
- Matrix read during streaming completes within one frame interval plus normal
  read time.
- Disconnect stops the stream without unhandled rejections.

### Phase 4 — UI enablement

**Deliverables:**

- Remove the hard `linkKind === 'wireless'` disable behind the feature flag.
- Label RF streaming "Experimental · grouped colors · ~15 fps".
- Warn about battery, range, and visual fidelity.
- Keep wired streaming as the default recommendation.
- Add a diagnostics line with frame size/packet count/gap/duration.

**Acceptance:**

- Wired UI unchanged.
- RF UI does not promise 60 fps or per-key fidelity.
- A failed start shows a clear message and leaves the keyboard on its previous
  effect.

### Phase 5 — Hardware validation and tuning

**Deliverables:** a short test report added to this document or a sibling file.

**Acceptance matrix:**

- F75 over 2.4 GHz, custom effect active: frames display.
- Same, with static/breathing effect active: document whether frames override it.
- 122-key 9-packet frame at 5 ms, 8 ms, 10 ms: record loss/choppiness.
- 15 fps vs 20 fps: record typing responsiveness and visible stutter.
- Range test (1 m, 3 m, through a desk): qualitative loss.
- Battery drain over 10 minutes: qualitative.
- Stop/restore: effect returns and persists after reconnect.
- App crash / tab close: keyboard falls back within ~2 s; document the visible
  effect (especially if effect 32 was selected).
- Sleep: leave idle with stream stopped; confirm normal sleep. Optionally test
  whether streaming prevents sleep.
- Firmware/model variation: at minimum record `bcdDevice` and whether the unit
  behaves like the upstream F75.

### Phase 6 — Documentation and cleanup

- Update `README.md` capability matrix.
- Update the RGB studio copy.
- Add a troubleshooting entry: "RF stream is choppy / stops" → fewer bands, lower
  fps, move receiver, use cable.
- Consider auto-selecting wired when both links are available (already the
  transport preference) and explaining why.

---

## 9. Test plan

### 9.1 Unit tests (no hardware)

- Packet builder: length nibble, sub nibble, total/index, checksum for payload
  lengths 0, 1, 13, 14, 15, 126, 130, 200.
- Frame splitter: 126 → 9 packets; 200 → 15 packets; last packet length correct.
- No-ack path: fake device records writes; assert no reads and no 100 ms backoff.
- Abort: abort before first packet, between packets, after last packet.
- Encoder: uniform → sub `2`; 2/4/8/16 groups; unlisted keys; byte cap; stable
  bands; deterministic output.
- Timing: fake clock asserts minimum frame interval and 5 ms packet gap.
- Queue: a control read queued during a frame runs after the frame, not inside it;
  a second frame is dropped if one is in flight.

### 9.2 Integration tests (mock transport)

- `startSoftwareAnimation('pulse')` on a wireless mock uses sub `2`.
- `startSoftwareAnimation('rainbow')` uses sub `1`, ≤126 bytes, ≤16 groups.
- Stop restores the lighting block exactly once.
- Detach aborts and does not call the device afterwards.
- Visibility hidden stops; visible does not auto-start.

### 9.3 Hardware checklist

Record for each run:

```text
date:
keyboard model / bcdDevice:
firmware (if known):
receiver VID:PID:
USB port / hub:
distance / obstacles:
active firmware effect before start:
custom effect 32 selected? yes/no
per-key table seeded? yes/no
frame type: sub 2 / sub 1, groups, bytes, packets
packet gap: 5 / 8 / 10 ms
frame interval: 50 / 67 / 100 ms
observed: smooth / slight step / choppy / no display
typing during stream: normal / dropped releases / lag
stop restore: effect visible? flag restored?
crash/close fallback: what appears after 2 s?
battery before/after 10 min:
notes:
```

### 9.4 Regression checks

- Wired planar/direct streaming still sends both reports and restores effect.
- Hardware effects, palettes, per-key canvas, matrix read/write, battery, knob
  mode, backups unchanged.
- Diagnostics capture does not record a flood of realtime frames (or records only
  metadata).
- `0x88` reports still never enter the wireless response queue.

---

## 10. Risks

| Risk | Likelihood | Impact | Mitigation |
| :--- | :---: | :--- | :--- |
| Silent frame loss makes animation choppy | High | Medium | 126-byte budget, 5 ms gap, 10–15 fps, prefer sub `2`, stable bands. |
| Full per-key fidelity expected by users | High | Medium | UI copy: grouped colors only; keep wired as recommended path. |
| Precondition effect switch over RF is risky | Medium | High | Write `0x04` only at start/stop; warn; consider requiring the user to select custom mode manually; keep feature flag. |
| App crash leaves effect 32 / blank per-key table | Medium | Medium | Seed a sensible per-key table; restore on `pagehide`; document the 2 s fallback. |
| Background-tab timer clamping kills the stream | High | Low | Stop on `visibilitychange`; do not promise background streaming. |
| Packet pacing jitter (0–1 ms = no display) | Medium | High | Measure with `performance.now()`, worker timer if needed, 5 ms default, test on target OS. |
| Config traffic interleaves with frames | Medium | Medium | Serialize per frame; drop stale frames; never call recv for `0x88`. |
| Keyboard sleeps / dozes mid-stream | Low | Medium | Online probe before start; stop on failure; test sleep behavior. |
| Battery drain | High | Low | Warn; default to short sessions; stop when hidden/idle. |
| Firmware/model differences (L65 says RF realtime unsupported) | Medium | High | Gate by device/firmware; one-time visual probe; document tested units. |
| `0x88` behaves differently with non-custom effects | Medium | Medium | Test; if required, select effect 32 and restore; document. |
| Flash wear from effect switching | Low | Low | Once per session, not per frame; 0x88 itself writes nothing. |
| Over-cap frames silently fail or destabilize the link | Low | High | Hard reject >200 bytes; warn at >126. |
| Key-group migration flicker | High | Medium | Fixed bands; never regroup per frame. |
| UI promises 60 fps / smooth | Medium | Low | Copy review; show measured fps and frame size. |

---

## 11. Open questions

1. Does `0x88` override a non-custom firmware effect, or must effect 32 be active?
2. Is a `0x02` per-key table write required before the first `0x88` frame, or does
   `0x88` maintain its own buffer?
3. Is a frame truly atomic when a packet is lost, or can a partial frame display?
4. Does the keyboard echo `0x88` packets? Upstream says no; some clients filter
   defensively. Either way the client should not depend on it.
5. What is the exact sub `0` layout, and why does the F75 ignore it?
6. Do group indices refer to LED slots, keymap matrix slots, or both? They coincide
   on the F75, so this is mostly academic.
7. What is the real packet-loss curve versus frame length at 5 ms, on current
   firmware?
8. Does realtime traffic prevent the wireless sleep timer from dozing the keyboard?
9. How much battery does a 15 fps grouped stream cost compared with a firmware
   effect?
10. Do F75 Pro / F87 Pro / other firmware builds behave like the tested F75?
11. Does the side light bar participate in sub `2` "whole board" frames?
12. Can configuration reads run between frames without visual glitches, or do they
    reset the hold timer / cause a fallback?
13. Is 20 fps a hard firmware limit or just the point where key scanning visibly
    suffers? What about 25 fps with very short frames (sub `2`)?
14. Does the official app's 200-byte cap come from the firmware or from the app's
    own buffer? Do not exceed it until proven safe.

---

## 12. References

### Upstream protocol documentation and code

- **bakiakyol/aula-f75-hub — protocol write-up** (the most detailed source for
  `0x88`, including hardware timing tests):
  <https://github.com/bakiakyol/aula-f75-hub/blob/main/docs/protocol.md>
- **bakiakyol/aula-f75-hub — realtime animation encoder** (`FPS`, `BUDGET`,
  `LIVE_GAP`, stable bands):
  <https://github.com/bakiakyol/aula-f75-hub/blob/main/aula/live.py>
- **bakiakyol/aula-f75-hub — protocol constants and `live_frame()`**:
  <https://github.com/bakiakyol/aula-f75-hub/blob/main/aula/protocol.py>
- **bakiakyol/aula-f75-hub — `send_live()` implementation** (no-ack, 20 fps cap,
  5 ms gap, 200-byte limit):
  <https://github.com/bakiakyol/aula-f75-hub/blob/main/aula/device.py>

- **TrueIG/AULA-F75-configurator — realtime transport** (sub 1/2, 10 ms packet
  gap, worker timer):
  <https://github.com/TrueIG/AULA-F75-configurator/blob/main/src/transport.js>
- **TrueIG/AULA-F75-configurator — animations and group encoder** (`RT_MAX`,
  quantization, whole-board sub 2):
  <https://github.com/TrueIG/AULA-F75-configurator/blob/main/src/animations.js>
- **TrueIG/AULA-F75-configurator — command constants**:
  <https://github.com/TrueIG/AULA-F75-configurator/blob/main/src/protocol.js>
- **TrueIG/AULA-F75-configurator — state read/write and restore**:
  <https://github.com/TrueIG/AULA-F75-configurator/blob/main/src/state.js>

- **deepan-alve/womier-l65-linux — L65 protocol reference** (wired `0x08`
  realtime; explicitly says RF realtime does not display on that model):
  <https://github.com/deepan-alve/womier-l65-linux/blob/main/docs/L65-protocol.md>
- **deepan-alve/womier-l65-linux — `l65ctl.py`** (`frame()` raises
  `NotSupported` over the dongle):
  <https://github.com/deepan-alve/womier-l65-linux/blob/main/linux/l65ctl.py>

- **OpenRGB — Sinowealth PID `0x010C` controller** (`0x08` direct frame header,
  1 ms sleep, no ack):
  <https://github.com/CalcProgrammer1/OpenRGB/blob/master/Controllers/SinowealthController/SinowealthKeyboard10cController/SinowealthKeyboard10cController.cpp>
- **OpenRGB — Sinowealth `0x010C` RGB controller** (direct mode and keepalive
  thread):
  <https://github.com/CalcProgrammer1/OpenRGB/blob/master/Controllers/SinowealthController/SinowealthKeyboard10cController/RGBController_SinowealthKeyboard10c.cpp>

### This repository

- `src/services/transport.ts` — `KeyboardTransport`, wired feature reports,
  dongle chunking/acks, `CMD.REALTIME`, `0x88` echo filtering.
- `src/services/rgbService.ts` — wired planar/direct streaming, 45 ms loop,
  600 ms keepalive, hardware-effect restore.
- `src/services/webhid.ts` — transport ownership and lighting/per-key wrappers.
- `src/components/RgbControlPanel.tsx` — stream tab and wireless gating.
- `README.md` — capability matrix and protocol overview.
- `tests/protocol.test.ts` — transport/interface detection tests.

### Specifications

- **WebHID API** (output/feature reports, report IDs):
  <https://wicg.github.io/webhid/>
- **MDN WebHID API**:
  <https://developer.mozilla.org/en-US/docs/Web/API/WebHID_API>

---

## Appendix A — Byte-level examples

These examples are derived from the documented framing and group format. They are
**not captured bytes**; use them for unit tests and sanity checks, not as proof of
firmware behaviour.

### A.1 Sub `2`, red whole-board frame

Payload: `FF 00 00` (3 bytes).

```text
13 88 01 00 23 FF 00 00 00 00 00 00 00 00 00 00 00 00 00 <sum>
```

- `total=1`, `index=0`
- `byte4 = (2<<4)|3 = 0x23`
- payload bytes 5..7 = `FF 00 00`
- bytes 8..18 = zero padding
- byte 19 = sum of bytes 0..18 mod 256

### A.2 Sub `1`, three red keys

Payload: `FF 00 00 03 00 01 02` (7 bytes).

```text
13 88 01 00 17 FF 00 00 03 00 01 02 00 00 00 00 00 00 00 <sum>
```

- `byte4 = (1<<4)|7 = 0x17`
- one group: red, count 3, indices 0, 1, 2
- unlisted keys are dark

### A.3 Sub `1`, 126-byte frame split into 9 packets

```text
packet 0: 13 88 09 00 1E <14 bytes> <sum>
packet 1: 13 88 09 01 1E <14 bytes> <sum>
...
packet 8: 13 88 09 08 1E <14 bytes> <sum>
```

- `total=9`
- `byte4 = (1<<4)|14 = 0x1E`
- every packet carries 14 bytes because 126 divides evenly

### A.4 Whole-board off

Sub `2`, payload `00 00 00`:

```text
13 88 01 00 20 00 00 00 ... <sum>
```

Upstream's group encoder uses `00 00 00 01 00` (one dark key) instead, which is
equally valid for sub `1`.

---

## Appendix B — Hardware verification report template

Copy this into a new section or a sibling file when someone implements and tests
the feature.

```markdown
### Test run YYYY-MM-DD

- Device: AULA F75
- USB: 3554:FA09 receiver
- bcdDevice / firmware:
- Host OS / browser:
- Active effect before start:
- Effect 32 selected by app? yes/no
- Per-key table seeded? yes/no

| Frame | Bytes | Packets | Gap | Interval | Result |
| :--- | ---: | ---: | ---: | ---: | :--- |
| sub 2 pulse | 3 | 1 | 5 ms | 50 ms | |
| 8-band rainbow | 154 | 11 | 5 ms | 67 ms | |
| 16-band fire | 186 | 14 | 5 ms | 67 ms | |
| 122-group full | 610 | 44 | — | — | rejected (expected) |

- Typing during stream:
- Stop/restore:
- Crash/close fallback:
- Range/battery notes:
- Open questions resolved:
```
