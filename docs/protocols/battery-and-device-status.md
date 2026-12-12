# AULA F75 — battery and device status reporting

Investigation / reference document. **No source code changes are implied by this
document.** It records what is verified about battery reporting on the AULA F75,
what is only inferred, and what is still unknown, so future contributors do not
have to re-derive it (or accidentally send the wrong command).

Scope: the F75's two control links — wired USB (`0x258A:0x010C`) and the 2.4 GHz
receiver (`0x3554:0xFA09`) — the receiver `GET_STATUS` / `0x4A` battery command,
the wired-mode limitation, and the firmware `Fn+B` gauge as a manual fallback.

---

## Status legend

| Marker | Meaning |
| :---: | :--- |
| ✅ | Verified upstream on real hardware, with a captured frame or a documented measurement. |
| 🟡 | Inferred from verified facts, disassembly, or multiple consistent sources — plausible, not directly captured. |
| ❓ | Unknown / unverified / sources disagree. Treat as an open question. |

Where sources disagree, this document says so instead of picking a winner.

---

## TL;DR

- The **only** working battery query found in the wild is the 2.4 GHz receiver
  command `0x4A` (`GET_STATUS`). ✅
- Request and reply are 20-byte frames on **Report ID `0x13`**, with a
  **byte-sum checksum** in the last byte (sum of bytes 0–18, report ID
  included, mod 256). ✅
- In the reply, the reassembled **payload byte 0 is the level** (1–100) and
  **payload byte 1 is a state/flag byte**. On the wire those are frame bytes
  **5** and **6**. ✅
- `0x10` has been observed with the cable in, where the level is pinned at 100.
  ✅ One independent project also measured `0x10` on a **full, unplugged**
  keyboard (measurement ✅, meaning ❓). So `0x10` is *not* proven to mean
  "charging"; it may mean "full / charge complete / external power". OpenAula
  currently treats it as "charging" and hides the percentage.
- **Wired USB has no known battery query.** The vendor feature-report command
  table exposes configuration blocks, not pack voltage. ✅ No standard HID
  battery usage is exposed by either link. ✅ for the receiver (verified);
  🟡 for wired (none appears in the documented collections).
- `Fn+B` is a **firmware-side LED gauge** (keys `1`…`0`, 10% each, green/red).
  It is documented as **invalid in wired or charging mode**, and software
  cannot read the lit keys. It is a human fallback only. ✅

---

## 1. Device identification and links

| Link | VID:PID | Control collection | Transport |
| :--- | :--- | :--- | :--- |
| Wired USB | `258A:010C` | vendor usage page `0xFF00`, **Feature Report 6** (519 data bytes / 520 with report ID) | synchronous `SetFeature` → `GetFeature` |
| 2.4 GHz receiver | `3554:FA09` | vendor usage page `0xFF02`, usage `0x0002`, **Output/Input Report `0x13`**, 20-byte frames | chunked output/input reports, per-packet ack |
| Bluetooth (F75 three-mode) | `3554:FA08` or `3554:FA07` ❓ (sources differ) | keyboard reports | out of scope here |

Notes:

- The receiver is sometimes reported as `3554:FA09` with product string
  `Compx 2.4G Receiver` or `2.4G Wireless Receiver`. ✅
- The receiver's control interface has multiple collections. The battery
  channel is usage page `0xFF02`, usage `0x0002`, 20-byte input and output
  reports. There is also a **feature-only** collection on `0xFF04` (8 bytes);
  **nothing in this project sends anything to it.** ✅ (Do not probe it; it is
  undocumented.)
- Wired and 2.4 GHz are mutually exclusive in practice: the keyboard has a
  3-position back switch (2.4G / wired / Bluetooth). The app prefers the wired
  interface when both are authorized because it is lossless, which means
  "connect over the receiver" is a real user action (switch + reconnect), not a
  silent fallback.

Canonical transport code: `src/services/transport.ts`
(`WiredTransport`, `DongleTransport`). Device detection:
`isWiredInterface()` / `isWirelessInterface()` / `pickControlDevice()`.

---

## 2. Receiver `GET_STATUS` (`0x4A`) — request

### 2.1 Frame layout

All receiver traffic uses a 20-byte frame. The first byte is the HID Report ID;
the remaining 19 bytes are the report payload (WebHID prepends the report ID
implicitly, so `sendReport(0x13, frame.slice(1))`).

```
offset  field
  0     Report ID            0x13
  1     command              0x4A   (read opcode = write opcode 0x0A | 0x40)
  2     total packets        0x00 or 0x01   (see 2.3)
  3     packet index         0x00
  4     (sub << 4) | length  0x00   (sub 0, zero-length request payload)
  5..18 payload              zeros
  19    checksum             sum(bytes[0..18]) & 0xFF
```

The checksum is a plain **byte sum including the Report ID**, not a CRC. ✅

### 2.2 Verified request forms

Two request variants are in use in the wild and both are reported to work:

| Source | Bytes (20) |
| :--- | :--- |
| PyFlat `AulaProtocol.BuildRequest(0x4A)`, and the sanshoku captures | `13 4A 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5D` |
| womier-l65 `l65ctl.py` / `l65w.ps1`, and OpenAula | `13 4A 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5E` |

Checksums: `0x13 + 0x4A + 0x00 = 0x5D`, `0x13 + 0x4A + 0x01 = 0x5E`.

The only difference is frame byte 2 (the "total packets" field). The F75
appears to tolerate both, and the keyboard is documented to ignore the index
field of a read request. 🟡 A later cross-project fix deliberately alternates
between `00` and `01` when a sibling model (F99) does not answer, which suggests
some firmware revisions may care. ❓

**Do not send `0x0A` as a probe.** `0x0A` is the *write* counterpart of the
`0x4A` read and is also the command byte of unsolicited keyboard events. Only
the read opcode `0x4A` is safe for a battery query.

### 2.3 Sending and reading

- Write the frame as an **output report** on Report ID `0x13`. ✅
- The receiver answers asynchronously with an **input report** on `0x13`.
- A first request may go unanswered while the radio link is waking up or the
  keyboard is dozing. A capture in sanshoku #36 timed out at exactly 1 s, and
  the next request 200 ms later was answered. ✅ A later driver resends every
  ~1.3 s inside a 4 s deadline for this reason. ✅
- The F75 sleeps after about one minute of no activity in 2.4G/Bluetooth mode
  (manual), and the vendor config block's sleep timer is in 30 s units
  (factory value 2 = 1 minute). ✅

---

## 3. Receiver `GET_STATUS` (`0x4A`) — response

### 3.1 Frame layout

```
offset  field
  0     Report ID            0x13
  1     command              0x4A   (mask with 0x7F; a reply may set bit 7)
  2     total packets        0x01   (bit 7 set = error)
  3     packet index         0x00 for a single-packet reply
  4     (sub << 4) | length  0x02   (two payload bytes)
  5     payload[0]           level, 1..100
  6     payload[1]           state / flags
  7..18 payload              zeros
  19    checksum             sum(bytes[0..18]) & 0xFF
```

After reassembly the transport hands the caller a payload buffer, so
`payload[0]` = frame byte 5 and `payload[1]` = frame byte 6. OpenAula strips the
framing and indexes the payload, while the upstream parsers read the 20-byte
report directly at indices 5 and 6 — same two bytes.

### 3.2 Verified captures

All of the following are real captures (converted to spaced hex):

```
on battery, 97%
13 4A 01 00 02 61 01 00 00 00 00 00 00 00 00 00 00 00 00 C2
             ^^ ^^
             |  state = 0x01 (on battery)
             level = 0x61 = 97

cable in, level pinned at 100
13 4A 01 00 02 64 10 00 00 00 00 00 00 00 00 00 00 00 00 D4
             ^^ ^^
             |  state = 0x10
             level = 0x64 = 100

on battery, 100% (captured right after switching to 2.4G)
13 4A 01 00 02 64 01 00 00 00 00 00 00 00 00 00 00 00 00 C5
```

Checksum checks:

- `0x13+0x4A+0x01+0x00+0x02+0x61+0x01 = 0xC2` ✅
- `0x13+0x4A+0x01+0x00+0x02+0x64+0x10 = 0xD4` ✅
- `0x13+0x4A+0x01+0x00+0x02+0x64+0x01 = 0xC5` ✅

### 3.3 Response matching

Report ID `0x13` is **not** enough to identify the reply: the receiver pushes
other `0x13` frames, including a `0x0A` status/event frame. An unrelated
`0x0A` frame from the upstream test vectors:

```
13 0A 01 00 04 05 64 01 00 00 00 00 00 00 00 00 00 00 00 8C
```

That frame happens to contain `64` and `01` in its payload. If a parser only
looked at the report ID and took byte 5 as the level, it would read 5% and a
state of 100 from a non-battery frame. Matching must therefore check:

1. `report[0] == 0x13`
2. `(report[1] & 0x7F) == 0x4A` (mask the high bit; a reply may set it)
3. `report[19] == sum(report[0..18]) & 0xFF` ✅ (upstream drivers check this;
   OpenAula currently does not — see §7.6)
4. Reassemble by `report[3]` (index) until `report[2] & 0x7F` packets are
   collected. If `report[2] & 0x80` or `report[1] & 0x80` is set, it is an error
   frame. ✅

### 3.4 Level semantics

| Value | Meaning |
| :--- | :--- |
| `1`…`100` (`0x01`…`0x64`) | Real percentage. ✅ |
| `0` | No reading — not "empty battery". ✅ |
| `> 100` | No reading / invalid. ✅ |

Upstream `AulaProtocol` explicitly rejects `0` and values above 100 rather than
clamping them, because a bad level is "no reading", not 0%. OpenAula applies the
same 1–100 gate.

### 3.5 State semantics — the unresolved part

| Value | Upstream claim | Confidence |
| :--- | :--- | :---: |
| `0x01` | On battery / discharging | ✅ |
| `0x10` | Cable connected; level forced to 100 | ✅ for "level forced to 100"; ❓ for the exact meaning |
| `0x00` / other | Unknown | ❓ |

The conflict worth knowing about:

- sanshoku #36, PyFlat #6 and Wireless-Device-Battery-Monitor #10 all describe
  `0x10` as **cable in** and treat it as charging with no percentage.
- The womier-l65 Linux tool measured `64 10` = **100%, `0x10` on a full,
  unplugged keyboard**, and deliberately stopped decoding the byte:
  > "byte 5 = level %, byte 6 = status FLAGS (not a charging bool). Measured on
  > a full, unplugged keyboard: 64 10 -> 100%, 0x10."

So `0x10` could mean "charge complete", "external power present", "full", or a
bit combination that happens to be `0x10` in both situations. It is **not**
proven to be a boolean "charging" flag. Until a controlled matrix of captures
exists (see §9), treat the state byte as *flags*, show the level honestly, and
avoid promising "charging" when the key is full and unplugged.

Other observed detail: a 100%-on-battery capture reports state `0x01`, so `0x10`
is not simply "battery full". 🟡

### 3.6 Charging behavior

- While the cable is in, the firmware pins the level at **100** — a keyboard at
  97% reads 100. ✅ Therefore the percentage is meaningless during charging and
  should not be displayed as if it were a measurement.
- The manual says `Fn+B` is **invalid in wired or charging mode**, which is
  consistent with the firmware not maintaining a useful gauge while charging.
  ✅
- The keyboard's own charging indicator (a running bar during charge, solid when
  full) is driven by the EC/firmware and is not exposed over HID. ✅

---

## 4. Wired USB — why there is no percentage

### 4.1 What the wired feature interface actually exposes

Wired commands are 519-byte feature reports on Report ID 6. The known,
verified read commands are all configuration blocks:

| Read | Write | Length | Content | Verified |
| :--- | :--- | :--- | :--- | :---: |
| `0x83` | `0x03` | 504 / 512-byte page | key matrix (sub = layer) | ✅ |
| `0x84` | `0x04` | 128 | LED / settings block | ✅ |
| `0x85` | `0x05` | — | macros | ✅ (womier) |
| `0x86` | `0x06` | 378 | per-key planar RGB | ✅ |
| `0x8A` | `0x0A` | 490 / 512 | effect palettes | ✅ |
| `0x82` | — | 6 | device ID / "Psd" block | ✅ (womier) |
| `0x87` | — | 2 | "battery (wireless models)" — the only battery lead, unconfirmed on F75 | ❓ |

The L65 wired reference also lists `0x07` as a no-op and says its firmware only
dispatches commands 3–10 and `0xAA`. On the **receiver**, `0x07` is the command
OpenAula uses as `GET_ONLINE` (2-byte reply, first byte `1` when awake), even
though the vendor table lists `0x07` as a write opcode with no explicit read
pair. That is a link-status query, not a battery query. Do not confuse it with
the wired `0x87` lead.

There is **no publicly verified wired battery query**. Multiple independent
projects reached the same conclusion:

- sanshoku #36: "Wired (`258a:010c`, Sino Wealth 'Gaming Keyboard'): no
  published battery command. One project that reads the F75 reports that wired
  mode does not answer." ✅
- PyFlat #6: "AULA F75 in wired mode enumerates as a separate Sinowealth device
  (`258A:010C`) with an unknown protocol and is not read." ✅
- womier-l65: `WiredTransport.battery()` raises `NotSupported('battery read is a
  wireless feature')`; the capability table marks battery as dongle-only. ✅

The F75's wired firmware also reports an 8-byte input report
`06 0a 07 00 …` about a second after a write; its meaning is unknown and it is
not a battery reading. ❓

### 4.2 No standard HID battery usage

Neither link exposes a standard HID battery usage:

- The receiver's vendor collection is `0xFF02:0x0002`; the generic HID battery
  fallback finds nothing. ✅ ("Neither receiver exposes a standard HID battery
  usage, so the generic fallback found nothing either.")
- The wired control collection is vendor page `0xFF00`; there is no HID System
  Battery page (`0x85`) or Generic Device Controls battery-strength usage
  (`0x06`/`0x20`). ❓ for a formal descriptor dump, but consistent across all
  the upstream projects. 🟡

Consequence: the OS, browser, and any generic battery UI cannot see the F75's
battery. It only exists behind vendor command `0x4A` on the receiver.

### 4.3 Possible read-only probes (and why they are risky)

The only lead for wired mode is wired command **`0x87`, 2 bytes**, listed as
"battery (wireless models)" in the L65 firmware/protocol reference. It has not
been verified on an F75, and the same reference calls `0x07` a no-op on that
firmware, so the lead is weak. ❓

If someone wants to probe it, the safe shape is:

```
Feature Report 6:
  06 87 00 00 01 00 02 00   (read, one packet, 2-byte payload)
GetFeature → header + 2 bytes
```

Risks and unknowns:

- The wired command space is shared with **writes**. A wrong opcode or length
  could change settings. Only ever send the read form (`0x80 | write`), never
  the low-bit write form.
- The response length is unverified. `receiveFeatureReport(6)` with the wrong
  expected size can throw or return stale buffer contents.
- The F75's wired firmware may not implement `0x07`/`0x87` at all; it may return
  the previous buffer rather than an error.
- Never touch feature Report 5 (ISP / bootloader channel) or the `0xFF04`
  feature-only receiver collection — `05 75 ..` on Report 5 is "jump to
  bootloader".

A probe must be **read-only**, feature-report only, one request at a time, and
must not be shipped as a default path without a capture proving the response.
Because a miss simply returns garbage or times out, the UI must still fall back
to "USB power, no percentage". At the time of writing, **no wired battery
command is known to work.**

### 4.4 What the UI can and cannot know in wired mode

| Question | Wired | 2.4 GHz |
| :--- | :---: | :---: |
| Is USB power present? | ✅ yes (the link exists) | ✅ yes when charging |
| Battery percentage | ❌ no | ✅ when state ≠ `0x10` |
| Is the battery charging right now? | ❌ no | 🟡 `0x10` suggests external power, but full-vs-charging is unresolved |
| Has charging completed? | ❌ no | ❓ |
| Battery health / voltage | ❌ no | ❌ no |
| Can configure the keyboard? | ✅ yes | ✅ yes |

Consequence for wording: in wired mode the app can honestly say **"USB power /
wired"**, but "Charging" is an assumption (the pack could already be full). The
Overview subtext already says "USB power · percentage not reported in wired
mode"; the headline icon/text says "Charging".

---

## 5. `Fn+B` — firmware battery gauge (manual fallback)

The F75 manual documents a hardware gauge that needs no driver:

> In 2.4G/Bluetooth mode, press and hold **FN+B** to check the battery level.
> When fully charged, the number keys **1 to 0** will all light up in green. The
> green light gradually decreases as the battery consumption decreases, and
> when the battery is low, the red light turns on. Release to restore the light
> effect.

> FN+B = battery level. The red light will turn on when the battery is less than
> 30%. When the battery is low, the light effect will be turned off. If the
> battery level is greater than 30%, the green light will turn on.
> **(This function is invalid in wired or charging mode.)**

### 5.1 How to read it

- Ten keys (`1`…`0`) represent ten 10% steps. ✅ (bakiakyol: "battery gauge on
  1…0 (green, 10% per key) while held")
- Green bars decrease with charge; red indicates low battery. ✅
- Useful resolution: ±10%, i.e. coarser than the `0x4A` byte. 🟡
- It is **not** available in wired mode and **not** available while charging,
  which is exactly when the software query is also unhelpful. ✅

### 5.2 Firmware mapping (for reference)

In the default Fn layer (Table 1), `B` is a special-function entry:

```
B  →  07 00 00 11     (type 0x07 = special function, code 0x11 = battery gauge)
```

✅ (read from the keyboard's layer-1 table / `KB.ini`)

This means the app can *confirm* the gauge is still mapped by reading Table 1
over 2.4 GHz, but it **cannot read the gauge result**. The lit keys are driven
inside the MCU's LED engine; there is no documented command that returns which
gauge LEDs are currently on. Software can only instruct the user to hold `Fn+B`.

### 5.3 Using it as a fallback

- Wireless, not charging: hold `Fn+B`, count green keys × 10%.
- Wireless, charging: gauge is invalid — the level is pinned at 100 anyway, so
  showing "charging / no percentage" is the correct UI.
- Wired: gauge is invalid. Only "USB power" is knowable.

---

## 6. Related (not battery): LED / settings block offsets

The 128-byte LED/settings block is a separate command (`0x84`/`0x04` wired,
`0x44`/`0x04` over the receiver) and has nothing to do with the battery, but it
is the other "device status" surface the app reads. Verified offsets:

| Offset | Meaning |
| :---: | :--- |
| 9 | custom / Self-define mode flag |
| 10 | active firmware effect number |
| 15 | Windows key lock (Fn+Win) |
| 18 | side-light mode |
| 24 | sleep timer, units of 30 s (2.4G/BT) |
| 26 | knob mode: 0 = media/volume, 1 = lighting/RGB |
| 27 | OS mode: 0 Windows, 1 Android, 2 Mac |
| 14 | `0x00` over wired, `0x01` over the dongle (link-dependent byte) |
| 126–127 | `5A A5` end marker |

OpenAula maps `block[26]` → knob mode, `block[15]` → Win lock, `block[24]` →
sleep timer in `webhid.refreshDeviceSettings()`. ✅

Why it matters here: it confirms the two links expose *different* views of the
same device, so "wired vs wireless capability" is a real protocol difference,
not a bug in the app.

---

## 7. Current app implementation

### 7.1 Code path

| Concern | Location |
| :--- | :--- |
| `BatteryStatus` type | `src/services/transport.ts` (`{ level: number \| null; charging: boolean }`) |
| Receiver query | `DongleTransport.readBattery()` |
| Wired stub | `WiredTransport.readBattery()` → `{ level: null, charging: true }` |
| Controller state | `src/services/webhid.ts` (`battery`, `batteryCharging`) |
| Polling | `webhid.startBatteryPolling()` — 60 s, wireless only |
| UI | `src/components/Overview.tsx`, `src/components/Sidebar.tsx` |
| Command constants | `CMD` in `transport.ts` (`GET_STATUS: 0x4a`) |

### 7.2 Receiver implementation

`DongleTransport.readBattery()`:

```ts
const res = await this.readAll(CMD.GET_STATUS, 0, 1);
if (!res.length) return null;

const rawLevel = res[0];
const state = res.length > 1 ? res[1] : 0x01;
const charging = state === 0x10;
const level =
  !charging && rawLevel >= 1 && rawLevel <= 100 ? rawLevel : null;

return { level, charging };
```

- `readAll(cmd, sub, tries)` clears the queue, sends
  `build(cmd, 1, 0, sub << 4)`, and reassembles replies by packet index.
- `build()` computes `p[19] = sum(p[0..18]) & 0xFF`.
- `send()` calls `sendReport(0x13, p.slice(1))`, so the Report ID is implicit and
  the checksum still covers it.
- `recv()` matches `(r[1] & 0x7F) === cmd` and ignores everything else.
- `readBattery` is wrapped in `exclusive()`, so it cannot overlap a matrix or
  RGB transfer.
- Any error is swallowed and returns `null` (battery is optional).

The produced request is therefore:

```
13 4A 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5E
```

(the `01` total-packets variant, same as the womier-l65 tool).

### 7.3 Protocol → code mapping

| Protocol element | Code |
| :--- | :--- |
| Report ID `0x13` | `DONGLE_RID` |
| command `0x4A` | `CMD.GET_STATUS` |
| total = 1, index = 0 | `build(cmd, 1, 0, …)` |
| sub/length byte `(sub<<4)\|len` | `sub << 4` for the request, `r[4] & 0x0F` for replies |
| checksum over bytes 0–18 | `build()` loop, `p[19] = sum & 0xff` |
| level = frame byte 5 | `res[0]` |
| state = frame byte 6 | `res[1]` (defaults to `0x01` if absent) |
| `0x10` → "charging" flag | `const charging = state === 0x10` |
| hide level while charging | `!charging && rawLevel >= 1 && rawLevel <= 100` |
| error/bit-7 frames | `(r[1] & 0x80)` / `(r[2] & 0x80)` in `readAll` |
| unsolicited `0x0A` events | filtered in `onInput`, never queued |

### 7.4 Wired implementation

```ts
async readBattery(): Promise<BatteryStatus | null> {
  // The wired feature-report interface exposes no battery query. USB power
  // is present, so the UI can show a charging indicator but not a percentage.
  return { level: null, charging: true };
}
```

Polling is not started for wired links (`startBatteryPolling()` returns early if
`kind !== 'wireless'`). `readBattery` is still called once on connect, so the UI
immediately shows the wired power state (headline "Charging", subtext "USB
power · percentage not reported in wired mode").

### 7.5 UI behavior

- Wireless + state `0x01`/other non-`0x10` + level 1–100 → `NN%` with a bar.
- Wireless + state `0x10` → charging icon, text "Charging", no percentage.
- Wired → charging icon, text "Charging", subtext "USB power · percentage not
  reported in wired mode."
- No link → "—".
- A failed poll returns `null` and `refreshBattery()` leaves the previous value
  in place (it only notifies when a status object is returned), so a dozing
  keyboard does not blank the UI. 🟡 (behavior by inspection)

### 7.6 Gaps and divergences

These are observations for future work, not requests to change code now.

| Observation | Impact |
| :--- | :--- |
| No checksum validation on replies | A corrupt `0x4A` frame with a plausible level/state is accepted. Upstream drivers reject it. |
| `readAll(..., tries = 1)` for battery | A waking/dozing keyboard commonly misses the first query; the app shows nothing until the next 60 s poll. Upstream uses retries / a 4 s deadline. |
| `state === 0x10` is treated as "charging" | A full, unplugged keyboard may report `0x10` (womier-l65 measurement) and would be mislabeled "Charging". |
| Request total byte `0x01` vs `0x00` | Both variants exist upstream; the F75 tolerates them, some sibling firmware may not. |
| No battery unit test | The captured frames in §3.2 are ideal test vectors. The existing `tests/protocol.test.ts` does not exercise `readBattery`. |
| Diagnostics capture is wired-only | The only in-app frame recorder cannot capture the wireless battery exchange, i.e. the one link that has battery. |
| Wired headline says "Charging" | "USB power" is the only provable claim in wired mode. |
| 60 s poll interval | More aggressive than necessary; the Linux tray tool deliberately defaults to 300 s to avoid radio chatter. |

---

## 8. Polling and UX recommendations

Based on the verified behavior and the upstream implementations:

1. **Retry before declaring failure.** Send `0x4A` up to 2–3 times with roughly
   200 ms–1 s between attempts, or use a single 4 s deadline with a ~1.3 s
   resend. This matches the observed "first request unanswered, second one
   answered" behavior.
2. **Probe online first** (`0x07`, already implemented as `isOnline()`), or
   accept that a dozing keyboard yields no reading. Never spin tightly.
3. **Poll slowly.** 60 s is acceptable; 120–300 s is kinder to the radio and the
   battery. The Linux tray tool uses 300 s by default for this reason.
   Refresh immediately on user action (connect, opening Overview, explicit
   refresh) instead of shortening the timer.
4. **Keep the last good value on a miss** (the app already does this by
   returning `null` and not notifying). Mark stale values in the UI if desired.
5. **Never show a percentage while `0x10`.** The firmware pins it at 100, so it
   is not a measurement.
6. **Validate the reply** on Report ID, masked command, checksum, and packet
   index before parsing. Match by command, not by Report ID alone.
7. **Serialize** battery reads with other vendor traffic. OpenAula's
   `exclusive()` already does this; a battery query during a flash save will be
   lost.
8. **Do not poll in wired mode.** There is nothing to ask. Show "USB power".
9. Prefer **"USB power / external power"** over "Charging" for wired mode, and
   consider "Full" for a `0x10` reading that has been stable at 100 across a
   plug/unplug cycle — but only after captures confirm it.

---

## 9. What would settle the open questions

A short, read-only capture campaign would resolve the `0x10` ambiguity and the
wired probe question:

1. On the receiver, capture `0x4A` at: 100% unplugged, ~70% unplugged, ~20%
   unplugged, cable in while charging from ~50%, cable in after full, then
   unplug at full. Record the exact level and state bytes.
2. Repeat on a second unit / firmware revision if possible.
3. For wired mode, only after the above: one `0x87` read with a 2-byte length,
   with a known-good backup, and verify nothing changed by re-reading the LED
   block and keymap. If it returns nothing, stop.
4. Add the captured frames as unit-test vectors (see `tests/protocol.test.ts`
   for style).

Until then, keep the conservative behavior: percentage only when the state is
not `0x10`, no percentage in wired mode, and no invented wired command.

---

## 10. Quick reference card

```
Receiver battery query (Report ID 0x13, 19-byte payload)
  Request : 13 4A 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 5E
            (13 4A 00 ... 5D also works)
  Reply   : 13 4A 01 00 02 LL SS 00 ... 00 CK
            LL = level 1..100 (frame byte 5)
            SS = state: 0x01 on battery, 0x10 external power (level pinned 100)
            CK = sum(bytes 0..18) & 0xFF

Wired: no battery command known. Do not send 0x07 (wired write opcode) or touch Report 5.
Fallback: hold Fn+B on the keyboard (2.4G/BT, not charging), keys 1..0 = 10% each.
```

---

## 11. References

Direct upstream sources used above:

- sanshoku issue #36 — F75 battery over the 2.4 GHz receiver, captures and
  timing: <https://github.com/ushineko/sanshoku/issues/36>
- sanshoku spec / PR #37 — `specs/013-aula-f75.md`:
  <https://github.com/ushineko/sanshoku/pull/37>
- PyFlat Device-Battery-Info PR #6 — AULA backend, byte offsets, cable
  behavior: <https://github.com/PyFlat/Device-Battery-Info/pull/6>
- PyFlat `AulaProtocol.cs` (request builder, checksum, reply matching):
  <https://github.com/PyFlat/Device-Battery-Info/blob/main/src/DeviceBatteryInfo/Sources/Aula/AulaProtocol.cs>
- PyFlat `AulaProtocolTests.cs` (captured frames used above):
  <https://github.com/PyFlat/Device-Battery-Info/blob/main/tests/DeviceBatteryInfo.Tests/AulaProtocolTests.cs>
- bakiakyol/aula-f75-hub `docs/protocol.md` — receiver/wired command tables,
  `0x4A` profile note, LED block offsets, Fn layer (`Fn+B` = `07 00 00 11`):
  <https://github.com/bakiakyol/aula-f75-hub/blob/main/docs/protocol.md>
- deepan-alve/womier-l65-linux — L65 protocol reference and battery tool:
  <https://github.com/deepan-alve/womier-l65-linux>
- womier-l65 `docs/L65-protocol.md` — wired report-6 command table (`0x87`
  battery note), firmware behavior:
  <https://github.com/deepan-alve/womier-l65-linux/blob/main/docs/L65-protocol.md>
- womier-l65 `linux/l65ctl.py` — `battery()` and the `0x10` full-unplugged
  measurement:
  <https://github.com/deepan-alve/womier-l65-linux/blob/main/linux/l65ctl.py>
- womier-l65 `linux/l65battery.py` — slow-polling rationale, no charging icon:
  <https://github.com/deepan-alve/womier-l65-linux/blob/main/linux/l65battery.py>
- Wireless-Device-Battery-Monitor PR #10 — independent F75 capture and
  "no standard HID battery usage":
  <https://github.com/krisgfx9/Wireless-Device-Battery-Monitor/pull/10>
- Wireless-Device-Battery-Monitor PR #71 — retry/deadline and request-byte
  alternation for a dozing keyboard:
  <https://github.com/krisgfx9/Wireless-Device-Battery-Monitor/pull/71>

AULA F75 manuals (Fn+B gauge, charging indicator, sleep):

- AULA F75 manual PDF (aulastar): <https://www.aulastar.com/uploads/soft/20241107/1-24110G42339614.pdf>
- AULA F75 manual (manuals.plus):
  <https://manuals.plus/aula/f75-three-module-wired2-4gbluetooth-mechanical-keyboard-manual>
- AULA F75 manual (aulagear):
  <https://aulagear.com/blogs/manuals/aula-f75-manual>

In-repo sources:

- `src/services/transport.ts` — `BatteryStatus`, `WiredTransport.readBattery`,
  `DongleTransport.readBattery`, `build`/`recv`/`readAll`.
- `src/services/webhid.ts` — battery state, `refreshBattery`,
  `startBatteryPolling` (60 s, wireless only).
- `src/components/Overview.tsx` — battery card and wording.
- `src/components/Sidebar.tsx` — compact battery line.
- `tests/protocol.test.ts` — existing transport tests (no battery coverage).
- `README.md` — "Battery Reporting" and the link capability matrix.
