# AULA F75 over Bluetooth

**Status:** investigation only. Bluetooth is **not implemented** in OpenAula.
This document records what is known, what is only expected, and what would be
required to add Bluetooth support without guessing at the hardware.

**Scope:** the standard AULA F75 (tri-mode: USB-C, 2.4 GHz receiver, Bluetooth).
The F75 Max, F75 HE, F75 Ultra and other variants are different products with
different USB IDs and firmware. Evidence from an F75 Max is called out
explicitly and is **not** treated as evidence for the standard F75.

---

## Confidence legend

| Marker | Meaning |
| :--- | :--- |
| **Verified** | Observed on hardware and/or documented in an upstream project or the official manual. The source is cited. |
| **Expected** | Follows from the protocol, the platform HID stack, or Chromium source, but has not been confirmed on an F75 by OpenAula. |
| **Unknown** | No reliable evidence. Do not implement from a guess. |
| **Do not guess** | A specific value (UUID, report layout, command) that must be measured before use. |

A claim is only "verified" for the exact model/transport named in its evidence.
An observation on a 2.4 GHz dongle does not automatically transfer to Bluetooth.

---

## TL;DR

- The F75's Bluetooth link is a **HID link**, not a web-facing GATT API. It
  exposes the same vendor configuration channel as the 2.4 GHz receiver:
  HID report ID `0x13`, 20-byte packets, 14-byte payload chunks, 8-bit checksum.
  This is verified by the upstream Linux implementation, which detects the
  vendor collection in the Bluetooth HID report descriptor.
- **WebHID can, in principle, reach that channel** because WebHID talks to the
  operating system's HID stack, not to GATT. Chromium's Linux backend explicitly
  handles `BUS_BLUETOOTH`; macOS enumerates Bluetooth HID through IOHID; Windows
  enumerates Bluetooth HID through the HID class driver. The OS must pair the
  keyboard first.
- **Web Bluetooth cannot help with configuration.** It only speaks GATT, and the
  HID-over-GATT service (`0x1812`) is on the Web Bluetooth GATT blocklist. It
  cannot access the vendor HID reports.
- **Reads are plausible; writes are not safe.** Over Bluetooth the keyboard
  drops multi-packet read replies. Upstream projects reassemble replies across
  many repeated requests. At least one upstream project refuses all radio writes
  (2.4 GHz and Bluetooth) because a write over the radio reportedly left another
  F75 unable to type until the firmware was reflashed.
- **macOS is a known problem.** An upstream project reports that macOS
  consistently loses the same parts of every Bluetooth reply, so settings cannot
  be read there. Typing works. Whether Chromium's WebHID path has the same
  limitation is **Unknown** and must be measured.
- **Verdict:** a read-only Bluetooth transport is conditionally feasible on
  Linux and probably Windows; macOS is doubtful; writes should remain disabled;
  full parity needs a native bridge.

---

## 1. What the F75 Bluetooth mode is

### 1.1 Three connection modes

The keyboard has a three-position switch on the back (2.4 GHz / wired /
Bluetooth). The official manual and upstream projects agree on the modes:

| Mode | Switch | Transport | USB / HID identity |
| :--- | :--- | :--- | :--- |
| Wired | centre | USB-C cable | USB `258A:010C`, feature report `0x06` |
| 2.4 GHz | 2.4G | vendor receiver | USB `3554:FA09`, report `0x13` |
| Bluetooth | BT | Bluetooth LE / Bluetooth | HID `3554:FA07`, report `0x13` |

The Bluetooth VID/PID `3554:FA07` is **verified** by several independent
upstream projects and by Linux hardware-probe entries. It is not a USB device in
this mode; the same numeric ID is what the Bluetooth HID stack reports
(`HID_ID = 0005:3554:FA07` on Linux, where `0005` is `BUS_BLUETOOTH`).

> **ID caveat:** some sources also mention `3554:FA08` for the Bluetooth
> personality. The stronger evidence (descriptor-level detection in the Linux
> upstream, and the macOS app) uses `3554:FA07`. Treat `FA08` as a possible
> variant to verify on the unit, not as a second confirmed ID. The sibling
> document [`battery-and-device-status.md`](battery-and-device-status.md) records
> the same disagreement.

> The Bluetooth identity is **not unique to the F75**. The same `3554:FA07` is
> reported for the AULA F75, F87, F99 Pro, and at least one OEM keyboard sold as
> `T100 5.0`. A later section covers why `VID:PID` alone must not be used to
> claim "F75 support".

### 1.2 Device names and Bluetooth versions

The official manual says the keyboard appears as either:

- `AULA-F75 3.0 KB`
- `AULA-F75 5.0 KB`

The manual calls the two modes "BLE5.0 / BLE3.0". "BLE 3.0" is not a Bluetooth
SIG designation; it is most likely a marketing label for a Bluetooth Classic
(or older) personality, while "5.0" is Bluetooth Low Energy 5.0. **This is an
interpretation, not a verified protocol fact.** The distinction matters for
GATT-level tools, but not for WebHID: both personalities are presented to the
OS as HID devices, and WebHID does not care which radio carries them.

The name is not a reliable model identifier either. The same firmware family is
sold under other names, and the Bluetooth name can be changed by OEM firmware.

### 1.3 Pairing slots 1 / 2 / 3

The F75 can remember **three Bluetooth hosts**. The official manual describes
the behaviour:

| Action | Result |
| :--- | :--- |
| Hold `Fn+1` / `Fn+2` / `Fn+3` for about 3–5 s | Enter pairing mode for slot 1/2/3; the blue LED under the key flashes fast. |
| Short press `Fn+1` / `Fn+2` / `Fn+3` | Switch to a previously paired host in that slot. |
| Connected | Blue LED solid for about 2 s, then off. |
| Reconnecting | Blue LED flashes slowly. |
| `Fn+Esc` held ~3 s | Factory reset. The manual says existing Bluetooth pairings are **not** cleared. |
| `Fn` + `` ` `` | Select 2.4 GHz (the back switch still decides which radio is active). |

The pairing slots are managed by the keyboard firmware and the host's Bluetooth
stack. There is **no known HID command** to enumerate, select, rename, or erase
a pairing slot. The browser cannot press `Fn+1`; the user must do it. If the user
switches slots, the current host loses the HID connection, the page receives a
WebHID `disconnect` event, and the user must reconnect after the OS re-pairs or
reconnects.

**Unknown:** whether Bluetooth slots share the same stored keymap / lighting
profile, or whether any per-slot state exists. The keyboard stores settings in
flash, and the same configuration channel is used over all links, so sharing is
likely, but it has not been measured per slot.

### 1.4 What the official software says about Bluetooth configuration

The F75 Max protocol notes record that AULA's own Windows utility says keyboard
settings are **not supported in Bluetooth mode**. That is consistent with the
upstream Linux project's decision to allow Bluetooth **reads/backups** but refuse
Bluetooth **writes**. Do not assume that because the HID channel answers, every
write is safe.

---

## 2. The Bluetooth configuration channel

### 2.1 Same vendor channel as the 2.4 GHz receiver

Upstream Linux code finds the Bluetooth configuration channel by looking for
this fragment in the HID report descriptor:

```
06 02 FF     Usage Page (0xFF02)
09 02        Usage (0x02)
A1 01        Collection (Application)
85 13        Report ID (0x13)
```

This is **verified** in `bakiakyol/aula-f75-hub` (`aula/backends/linux.py`) and
is the same vendor collection used by the 2.4 GHz receiver. The keyboard
exposes it as a HID collection, so the configuration traffic is ordinary HID
output/input reports, not raw GATT writes.

Over Bluetooth the same code notes that **everything arrives on one HID node**:
the keyboard report, NKRO report, system-control report and vendor report are
all part of the same Bluetooth HID device. The report IDs observed there are:

| Report ID | Purpose |
| :---: | :--- |
| `1` | Boot-style keyboard report (modifiers + up to 6 keys) |
| `2` | NKRO keyboard bitmap |
| `4` | System control (power/sleep etc.) |
| `0x13` | Vendor configuration channel (20-byte packets) |

**Unknown / do not guess:** the full HID report map, report sizes for every
collection, and whether a feature report exists. The upstream evidence covers
the IDs above; it does not publish a complete descriptor. Measure the descriptor
through WebHID (`device.collections`) before writing a detector that depends on
more than usage page `0xFF02`, usage `0x02`, and report ID `0x13`.

### 2.2 Packet format (same as 2.4 GHz)

A packet is 20 bytes including the report ID:

```
[0]      0x13                 report ID
[1]      command              read = write command | 0x40
[2]      packet count         bit 7 set in a reply = error
[3]      packet index (0..)
[4]      (sub << 4) | payload length (max 14)
[5..18]  payload (14 bytes max)
[19]     sum(bytes[0..18]) & 0xFF
```

Commands relevant to OpenAula, as used by the 2.4 GHz transport and confirmed
by upstream wireless implementations:

| Write | Read | Length | Content |
| :---: | :---: | :--- | :--- |
| `0x01` | `0x41` | keymap | Keymap, `sub` = layer (0 base, 1 Fn) |
| `0x02` | `0x42` | 378 | Per-key RGB, planar R[126] G[126] B[126] |
| `0x03` | `0x43` | 512-byte blocks | Macro storage |
| `0x04` | `0x44` | 128 | LED / settings block |
| `0x09` | `0x49` | 490 | Effect palettes |
| `0x0A` | `0x4A` | 1–2 | Profile / battery (first byte probably battery %) |
| `0x88` | — | ≤ 200 | Real-time lighting (no ack, not stored) |

The OpenAula 2.4 GHz transport already implements the framing, checksum,
per-packet acknowledgement and command map. The Bluetooth transport should reuse
that codec; only the retry/reassembly policy differs.

### 2.3 The Bluetooth packet-loss problem

This is the single most important difference from the 2.4 GHz receiver.

Upstream measurements in `bakiakyol/aula-f75-hub/docs/protocol.md`:

- A multi-packet **read reply** starts arriving, then roughly every other packet
  is dropped, depending on timing. The keyboard sends faster than the Bluetooth
  link carries.
- The keyboard **ignores the index field of a read request** and always resends
  the whole reply. A reader therefore has to repeat the request and merge the
  parts it receives across attempts.
- Adding a random 0–50 ms delay before each attempt spreads the losses against
  the radio's timing slots.
- Right after a write the keyboard is busy saving to flash and loses even more
  replies; upstream waits **0.5 s** after a write before reading.
- **Writes** are not affected in the same way: each packet is acknowledged
  before the next one is sent. But see the safety warning below.
- The official app waits about **15 ms** between packets.
- A separate macOS project reports about **33 packets/s** over Bluetooth
  (versus about 330 packets/s accepted by the 2.4 GHz receiver). Bluetooth is
  roughly an order of magnitude slower.

Upstream's read loop (paraphrased) is:

1. Retry up to **15** times over Bluetooth (4 over the dongle).
2. Before each attempt, wait for all keys to be released and drain stale input.
3. Sleep a random **0–50 ms** to shift the burst against the radio timing.
4. Send the read request (`cmd | 0x40`).
5. Collect packets for up to **2 × timeout** (upstream default timeout 1 s), and
   stop a burst after **0.25 s** of silence.
6. Store each packet by its index; a later attempt may fill a missing index.
7. Stop when all indices `0..total-1` are present.
8. If the reply is incomplete, report the missing indices rather than returning
   a short buffer.

OpenAula's current `DongleTransport.readAll()` throws if a reply is not complete
within one request, and its retry loop clears the queue at the start of each
attempt. A Bluetooth transport must **not** clear the part map between
attempts, and must tolerate a reply that is assembled from several bursts.

### 2.4 Dropped key releases

While the keyboard is busy with configuration traffic it can drop a **key
release** report. The OS then auto-repeats the key until another key is pressed
(the classic example is the Enter key that launched a command).

Upstream avoids this by watching the keyboard's normal input reports and only
sending a command when all keys are up and the keyboard has been idle for 0.4 s.
In a browser this is harder:

- WebHID can listen to `inputreport` events on the same device.
- But the keyboard collection may be protected by WebHID's blocklist, so the
  page may not receive report IDs `1`/`2` at all.
- The DOM `keydown`/`keyup` stream is not a reliable substitute: it is affected
  by focus, modifiers and OS shortcuts.

**Recommendation:** do not issue Bluetooth configuration commands while the user
is typing. Require an explicit "read now" action, show a "release all keys"
prompt, and keep Bluetooth operations short. Do not implement a background
polling loop over Bluetooth.

### 2.5 Writes over Bluetooth are dangerous

The protocol supports writes (each packet is acknowledged). The upstream Linux
project deliberately refuses **all** radio writes:

> "Settings are only written over the USB cable (wired mode), never over the 2.4G
> dongle or Bluetooth. ... a radio write is known to have left another F75 unable
> to type until its firmware was reflashed."

`bakiakyol/aula-f75-hub` also refuses live lighting over Bluetooth. This is a
safety decision, not a protocol limitation. It should be treated as a hard
constraint for the first implementation, and any future write support must be
opt-in, heavily verified, and never enabled by default.

**Do not send:**
- `0x06` (factory reset — the radio command, not the wired command)
- bootloader / ISP commands
- speculative bytes to vendor GATT services (see §4.2)
- writes over Bluetooth without a hardware-verified read-back path

---

## 3. Bluetooth identity: verified vs unknown

| Claim | Status | Evidence |
| :--- | :--- | :--- |
| Bluetooth VID:PID is `3554:FA07` (some sources also say `3554:FA08`) | **Verified** (community), with an ID caveat | `bakiakyol/aula-f75-hub` docs and Linux detection; `raghavt20/aula-f75-macos`; Linux hw-probe entries; sibling [`battery-and-device-status.md`](battery-and-device-status.md) notes the disagreement |
| Device names `AULA-F75 3.0 KB` / `AULA-F75 5.0 KB` | **Verified** | Official AULA F75 manual |
| Three pairing slots, `Fn+1/2/3` | **Verified** | Official AULA F75 manual |
| Vendor HID collection `0xFF02/0x02`, report `0x13` | **Verified on Linux** | `aula/backends/linux.py` report-descriptor match |
| Report IDs on the Bluetooth node: `1`, `2`, `4`, `0x13` | **Verified on Linux** | `aula/backends/linux.py` `_keys_down` and descriptor detection |
| Complete HID report map / report sizes | **Unknown / do not guess** | No published descriptor for the standard F75 |
| Vendor channel exists on every F75 unit | **Unknown** | At least one F87 unit reports "Bluetooth exposes only standard HID input collections with no configuration surface" (`ohackercego/F87-exploits`). Variants differ. |
| BLE GATT service list for the standard F75 | **Unknown / do not guess** | No GATT capture for the standard F75 in the referenced sources |
| Battery service `0x180F` / characteristic `0x2A19` | **Not verified on the standard F75** | Observed on an **F75 Max** (different model, Apple VID `05AC`); not transferable |
| Vendor GATT service `0xFEE0` / `0xFEE1` | **Not verified on the standard F75** | Observed on an **F75 Max**; reads empty; possibly OTA — do not write |
| "HID over GATT" is used | **Expected, not verified** | The OS sees a BLE HID keyboard; that normally implies HOG, but the exact service/characteristic layout is unknown |
| Battery can be shown on the host over Bluetooth | **Verified (manual claim)** | Official manual; mechanism unknown |
| Battery level via vendor `0x4A` | **Expected** | Same command as 2.4 GHz; upstream calls the first byte "probably the battery %"; not confirmed at low charge |
| Host can enumerate/select pairing slot via HID | **Unknown** | No known command; only `Fn+1/2/3` is documented |
| Settings are shared across slots/links | **Unknown** | Stored in keyboard flash; not measured per slot |

### 3.1 Why the F75 Max evidence is not enough

The F75 Max protocol notes are useful as a warning, not as a specification for
the standard F75:

- F75 Max USB: `0C45:800A`; 2.4 GHz receiver: `05AC:024F` (Apple's vendor ID).
- F75 Max BLE GATT includes Device Information (`0x180A`), Battery
  (`0x180F`/`0x2A19`), Scan Parameters (`0x1813`), and a vendor service
  `0xFEE0`/`0xFEE1`.
- The F75 Max vendor service reads empty and is suspected to be an **OTA /
  firmware-update** channel. Writing speculative bytes there is dangerous.
- The F75 Max also has a screen, different lighting commands, and a different
  keymap layout.

**Do not copy F75 Max UUIDs, report layouts or commands into an F75 driver.**
Use them only as hypotheses to test on the standard F75.

### 3.2 Why `3554:FA07` is not a model check

`3554:FA07` is shared by multiple AULA models and OEM boards. Upstream Linux
detection does not stop at the VID/PID; it also requires the vendor collection
fragment in the report descriptor. OpenAula should do the same:

1. Match `vendorId`/`productId`.
2. Confirm a top-level collection with `usagePage === 0xFF02` and
   `usage === 0x02`.
3. Confirm an output report with `reportId === 0x13`.
4. Optionally check `productName` contains `F75`, but do not rely on it.
5. If the vendor collection is absent, report "unsupported Bluetooth HID
   interface" rather than attempting standard keyboard reports.

A model query command may exist (the wired path has a model query), but the
Bluetooth command for it is **Unknown**. Do not invent one. A read of a known
table (for example the 128-byte lighting block) can serve as a liveness and
identity sanity check, but it does not prove the model.

> **Relationship to the earlier battery note:** the sibling document
> [`battery-and-device-status.md`](battery-and-device-status.md) lists Bluetooth
> as out of scope and describes it only as "keyboard reports". This document
> records the later descriptor-level evidence that the same wireless vendor
> channel is exposed over Bluetooth. The two documents do not conflict; the
> Bluetooth investigation simply goes further.

---

## 4. Browser APIs: what can and cannot be done

### 4.1 WebHID

#### 4.1.1 How WebHID sees Bluetooth

WebHID is **not** a Bluetooth API. It asks the operating system's HID service for
HID devices. The Bluetooth radio, pairing and GATT layers are owned by the OS.
Consequences:

- The keyboard must already be **paired in the OS** before WebHID can see it.
  WebHID cannot scan, pair, unpair, or select a pairing slot.
- A Bluetooth HID device that the OS exposes as a HID device — Bluetooth Classic
  HID or BLE HID over GATT — can appear in WebHID. WebHID does not distinguish
  the two.
- WebHID cannot read raw GATT services or characteristics. If a vendor channel is
  only a GATT characteristic and not part of the HID report descriptor, WebHID
  cannot reach it.
- The device may appear as one `HIDDevice` with several top-level collections, or
  as several `HIDDevice` objects for one physical device. OpenAula must handle
  both.

**Classic HID vs BLE HID over GATT.** Bluetooth Classic HID uses the HID profile
over L2CAP. BLE HID uses HID over GATT (HOG): GATT service `0x1812` with a Report
Map characteristic and Report characteristics carrying the same kind of report
descriptor and report IDs a USB HID device would expose. WebHID sits **above**
both: it receives the report descriptor and report IDs that the OS HID stack
exposes, so it neither knows nor cares which radio profile delivered them. The
Web Bluetooth GATT blocklist applies to the GATT layer, not to WebHID. This is
why "WebHID can read BLE HID but Web Bluetooth cannot read `0x1812`" is not a
contradiction.

Platform evidence:

| Platform | Bluetooth HID in WebHID | Evidence / caveat |
| :--- | :--- | :--- |
| Linux | **Yes, expected** | Chromium `hid_service_linux.cc` maps `BUS_BLUETOOTH` and enumerates `hidraw` nodes. The kernel's Bluetooth HID drivers create those nodes. |
| ChromeOS | **Yes, expected** | Uses the same udev/`hidraw` backend. |
| macOS | **Yes, expected** | Chromium uses IOHIDManager, which includes Bluetooth HID. A WebHID maintainer confirmed BLE HID devices are enumerated once macOS lists them. |
| Windows | **Likely, not verified on F75** | Chromium enumerates `GUID_DEVINTERFACE_HID`; Bluetooth HID is exposed by the HID class driver. Chromium's bus-type detection is still a TODO, so the device may be reported as USB, but it should still be present. |
| Android | **No** | WebHID is not implemented because Android has no direct HID API. |
| iOS / iPadOS | **No** | WebHID is not implemented in WebKit. |

The Linux source is the strongest evidence: `hid_service_linux.cc` contains
`kSubsystemBluetooth`, `GetBluetoothDeviceSyspath`, and
`BusTypeFromLinuxBusId(BUS_BLUETOOTH) -> kHIDBusTypeBluetooth`. It walks up the
sysfs tree from the `hidraw` node to a Bluetooth ancestor and uses that ancestor
as the physical device ID. This is exactly the path a Bluetooth F75 takes.

#### 4.1.2 Requirements and permissions

- **Secure context.** `navigator.hid` and `requestDevice()` are available only in
  a secure context (HTTPS, or `localhost` during development).
- **Transient user activation.** `requestDevice()` must be called from a user
  gesture (a button click, not a timer or page load).
- **Per-device permission.** The user picks the device in a browser dialog. The
  origin then has access to that device until `forget()` is called or the user
  revokes it. `getDevices()` returns previously granted devices without a new
  prompt.
- **OS permission.** On Linux, the `hidraw` node must be readable/writable by the
  browser's user (udev rule). On macOS, the browser may need **Input Monitoring**
  permission to open a keyboard device. On Windows, another process may hold the
  device exclusively.
- **Browser support.** Chrome/Edge 89+ (and other Chromium browsers that enable
  the API); no Firefox, no Safari, no Android.

#### 4.1.3 Protected collections and the HID blocklist

Chromium blocks access to reports in top-level collections with protected usages.
The WebHID blocklist includes:

```
{usagePage: 0x0001, usage: 0x0002}  // Generic Desktop / Mouse
{usagePage: 0x0001, usage: 0x0006}  // Generic Desktop / Keyboard
{usagePage: 0x0001, usage: 0x0007}  // Generic Desktop / Keypad
{usagePage: 0x0001, usage: 0x0080}  // Generic Desktop / System Control
{usagePage: 0xF1D0}                 // FIDO U2F
```

Chromium's implementation collects **protected report IDs** from matching
collections. The device itself is not hidden merely because it has a keyboard
collection; only reports in that collection are protected. The vendor collection
(`usagePage 0xFF02`, `usage 0x02`) is not on the list.

Two important consequences:

1. OpenAula can request the vendor collection and exchange report `0x13`.
2. Report IDs are **global to the device** in WebHID. If report `0x13` were also
   used by a protected keyboard collection, it would become inaccessible. The
   upstream Bluetooth evidence says the keyboard uses report IDs `1`, `2`, `4`
   and the vendor uses `0x13`, so this collision is not expected — but it must
   be checked on the actual descriptor before relying on it.

If the vendor collection were missing, WebHID would still show the keyboard but
would refuse to send/receive the protected keyboard reports; there would be no
configuration path.

#### 4.1.4 What WebHID cannot do

- Cannot initiate or manage Bluetooth pairing.
- Cannot see an unpaired or non-advertising device.
- Cannot access raw GATT (no `0x180F` battery reads, no `0xFEE0` vendor reads).
- Cannot read the OS keyboard collection (protected), so it cannot implement the
  "wait for keys released" guard from upstream using HID input reports unless the
  browser exposes those reports. Expect to rely on user cooperation instead.
- Cannot run on Android or iOS.
- Cannot bypass the HID blocklist or the browser permission prompt.
- Cannot guarantee delivery or ordering of output reports over a lossy Bluetooth
  link.

#### 4.1.5 What WebHID can do

- Enumerate the paired Bluetooth HID device if the OS exposes it.
- Read `device.vendorId`, `productId`, `productName`, and `collections`.
- Open the device and send output report `0x13`.
- Receive input report `0x13` via `inputreport` events.
- Read/write HID feature reports if the descriptor declares them (the Bluetooth
  vendor channel is expected to use output/input reports, not feature reports).
- Detect disconnect/reconnect events.

### 4.2 Web Bluetooth

Web Bluetooth is the wrong tool for F75 configuration.

| Capability | Web Bluetooth |
| :--- | :--- |
| BLE GATT client | Yes |
| Bluetooth Classic discovery / RFCOMM / SPP | No (the API is GATT-oriented; Chrome does not expose Classic discovery) |
| HID-over-GATT service `0x1812` | **Blocked** by the Web Bluetooth GATT blocklist |
| Vendor GATT service `0xFEE0` (F75 Max only) | Accessible in principle if advertised and permitted; **do not write** — suspected OTA |
| Battery service `0x180F` | Accessible in principle (not blocklisted), but the keyboard is usually already connected to the OS and not advertising; `getDevices()` is behind a flag |
| Read the vendor HID report `0x13` | **No** — it is a HID report, not a GATT characteristic |

The GATT blocklist entry is explicit:

```
# org.bluetooth.service.human_interface_device
# Direct access to HID devices like keyboards would let web pages
# become keyloggers.
00001812-0000-1000-8000-00805f9b34fb
```

A Web Bluetooth page that filters on `0x1812` gets a `SecurityError`; the service
is stripped from `optionalServices` even if the user wants to grant it. This is
intentional and not a bug to work around.

The only legitimate Web Bluetooth use would be reading the standard Battery
Level characteristic (`0x180F`/`0x2A19`), and that is not reliable for an
already-connected HID keyboard. It also does not give access to the
configuration channel. **Do not build a Web Bluetooth configuration path.**

### 4.3 Web Serial and other web APIs

- **Web Serial** requires a serial port exposed by the OS. The F75 does not
  expose a UART, and Bluetooth SPP/RFCOMM is not available to Web Serial.
- **WebUSB** cannot claim a Bluetooth HID interface; there is no USB device in
  Bluetooth mode.
- **`chrome.hid`** (Chrome Apps) is deprecated/removed and is not a web API for
  this project.
- **Web Bluetooth + vendor GATT** is not a substitute for HID reports (see
  above).

### 4.4 Native bridge

A native helper is the only route to full Bluetooth support, and the only
realistic workaround for the macOS reply-loss problem.

| Option | What it buys | Cost |
| :--- | :--- | :--- |
| Node/Electron/Tauri helper using `hidapi` or platform HID APIs | Full HID access, reliable retries, file/CLI integration | Installer, code signing, updates, security surface |
| Native BLE GATT client (CoreBluetooth / BlueZ D-Bus / WinRT) | Direct GATT access, including `0x180F` and, if present, vendor services | Cannot necessarily coexist with the OS HID connection; vendor service is unknown/dangerous |
| Local WebSocket/HTTP bridge to the existing web UI | Keeps the React UI, adds native transport | Must authenticate localhost, prevent CSRF/DNS rebinding, and ship per-platform binaries |
| Upstream CLI (`aula`) invoked by the user | No browser transport work | Not a web app; user must install Python + hidapi |

Upstream `bakiakyol/aula-f75-hub` is the reference for a native implementation:
it uses `hidraw` on Linux and `hidapi` on macOS, detects the vendor collection
from the report descriptor, and implements the Bluetooth retry policy described
above. Its macOS documentation explicitly says settings cannot be read over
Bluetooth because the link always loses the same reply parts.

---

## 5. Fit with the OpenAula transport abstraction

### 5.1 Current contract

`src/services/transport.ts` defines:

```ts
type LinkKind = 'wired' | 'wireless';

interface KeyboardTransport {
  readonly kind: LinkKind;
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

`WiredTransport` uses feature report `6`; `DongleTransport` uses report `0x13`,
20-byte packets and a serialized operation queue. `createTransport()` and
`pickControlDevice()` recognise only `258A:010C` and `3554:FA09`.

A Bluetooth F75 is **not** a dongle with a different VID. It has a different
loss profile and a different safety posture. Reusing `kind: 'wireless'` would
silently enable writes and Table 1 reads that may not be safe or reliable.
Adding `'bluetooth'` to `LinkKind` is the clearer model.

### 5.2 Proposed shape (documentation only — no code changes yet)

```ts
type LinkKind = 'wired' | 'wireless' | 'bluetooth';

interface TransportCapabilities {
  read: boolean;
  write: boolean;
  table1: boolean;
  battery: boolean;
  streaming: boolean;
  wakeProbe: boolean;
}

interface KeyboardTransport {
  readonly kind: LinkKind;
  readonly capabilities: TransportCapabilities;
  // ...
}
```

A `BluetoothTransport` would:

- Reuse the packet builder/parser/checksum from the dongle transport (extract a
  small shared codec rather than copy-paste).
- Implement the multi-burst read reassembly described in §2.3.
- Throw a clear `Error` for every write method, or gate them behind a future
  opt-in capability. The first version should throw.
- Report `capabilities.write = false`, `capabilities.streaming = false`.
- Report battery through `readBattery()` using the same `0x4A` command as the
  dongle, with a fallback to `null` if the reply is incomplete.
- Use a liveness probe before reads. Which command is best (`0x07` or `0x4A`)
  is **Unknown** over Bluetooth; measure both.
- Not start a background battery poller. Bluetooth operations are slow and can
  disturb typing; poll only on user action or at a long interval (for example
  5 minutes), and never during an active read/write.

### 5.3 Detection

Add:

```ts
export const BLUETOOTH_FILTER: HidFilter = { vendorId: 0x3554, productId: 0xfa07 };
export const HID_FILTERS: HidFilter[] = [WIRED_FILTER, WIRELESS_FILTER, BLUETOOTH_FILTER];
```

`isBluetoothInterface(device)` should require:

1. `device.vendorId === 0x3554 && device.productId === 0xfa07`
2. Some collection has `usagePage === 0xff02` and `usage === 0x02`
3. Some collection has an output report with `reportId === 0x13`
4. Ideally, an input report with `reportId === 0x13`

Do not match on `productName` alone. Do not match on VID/PID alone. If the
vendor collection is missing, return `null` and explain that the Bluetooth
personality does not expose the configuration channel.

Priority in `pickControlDevice()`:

1. Wired (`258A:010C`) — lossless, full feature set.
2. 2.4 GHz receiver (`3554:FA09`) — faster and less lossy than Bluetooth.
3. Bluetooth (`3554:FA07`) — last resort, read-only.

If both the dongle and Bluetooth are connected, prefer the dongle. If the cable
is connected, prefer the cable. This is consistent with the existing comment in
`pickControlDevice()` and with upstream's "cable wins" rule.

### 5.4 Controller and UI changes

The controller currently branches on `transport.kind === 'wireless'` in several
places. A new `'bluetooth'` value requires an audit:

| Location | Current behaviour | Needed for Bluetooth |
| :--- | :--- | :--- |
| `startBatteryPolling()` | polls only for `'wireless'` | Either allow `'bluetooth'` with a long interval, or require a manual refresh |
| `requireOnline()` | probes only for `'wireless'` | Add a Bluetooth probe, or skip and let the read fail |
| `readMatrixData()` | reads Table 1 only for `'wireless'` | Read Table 1 only if `capabilities.table1`; do not assume |
| `writeMatrixData()` | writes Table 1 only for `'wireless'` | Disable writes entirely for Bluetooth |
| `connect()` wake prompt | only for `'wireless'` | Add a Bluetooth "wake the keyboard and keep it awake" prompt |
| `writeKeyRemap*` / `surgicalFnRecovery` | calls `writeBlock()` | Must fail fast with a user-facing "read-only over Bluetooth" message |
| `rgbService` writes | calls lighting/palette/per-key writes | Must fail fast; read-only previews can still work |
| Diagnostics capture | currently wired-only | Could allow read-only Bluetooth captures, but only if it does not imply write support |
| Link badge | `'wired'` / `'wireless'` | Add a `'bluetooth'` badge and a read-only banner |

The UI should make the limitation explicit. A Bluetooth connection that silently
disables the Apply button is worse than a banner that says "Bluetooth is
read-only in this version."

### 5.5 Read/write mapping

| Transport method | Bluetooth behaviour | Rationale |
| :--- | :--- | :--- |
| `open()` | Open HID device, attach `inputreport` listener | Same as dongle |
| `close()` | Remove listener, close device | Same as dongle |
| `isOnline()` | Probe with a known read; retry/wait for keypress | Link can sleep; exact probe unknown |
| `waitOnline()` | Prompt user to wake the keyboard | Same UX as dongle |
| `readBlock(0)` | `0x41` + robust multi-burst reassembly | Core read path |
| `readBlock(1)` | `0x41` sub=1 if firmware answers; otherwise throw | Table 1 over Bluetooth unverified |
| `writeBlock()` | Throw `Bluetooth is read-only` | Bricking risk |
| `readBattery()` | `0x4A`, first byte level; `null` on incomplete | Same as dongle; verify charging byte |
| `readLightingBlock()` | `0x44` | Read-only settings/knob/OS mode |
| `writeLightingBlock()` | Throw | Bricking risk |
| `readPerKeyColors()` | `0x42` | Backup/diff |
| `writePerKeyColors()` | Throw | Bricking risk |
| `readPalettes()` | `0x49` | Backup/diff |
| `writePalettes()` | Throw | Bricking risk |

### 5.6 Keymap length is not settled

OpenAula's dongle transport asserts a **512-byte** keymap reply and parses 128
four-byte records. Upstream's wireless keymap is described as **504 bytes** (126
records). It is not clear whether the keyboard pads the reply to 512, whether
different firmware versions differ, or whether upstream simply stops at 504.

**Do not hard-code 512 for Bluetooth without measuring.** A robust read path
should:

- Accept the length the device reports (packet count × chunk length).
- Validate that the length is a multiple of 4 and at least 504.
- Parse only the records that are present.
- Treat a 504-byte reply as Table 0 without a 128th record, not as a truncated
  512-byte reply.

This may also require a small change in the shared controller, because
`readMatrixData()` currently indexes 128 records unconditionally.

### 5.7 Reassembly pseudocode

The following is a design sketch, not production code:

```ts
async function readAllBluetooth(cmd: number, sub = 0, tries = 15): Promise<Uint8Array> {
  const parts = new Map<number, Uint8Array>();
  let total: number | null = null;

  for (let attempt = 0; attempt < tries; attempt++) {
    await waitForIdle();
    drainInputQueue();
    await sleep(Math.random() * 50);

    await send(buildPacket(cmd | 0x40, 1, 0, sub, new Uint8Array(0)));

    const deadline = performance.now() + 2000;
    let lastPacketAt = 0;

    while (performance.now() < deadline) {
      const packet = await recv(cmd | 0x40, 50);
      if (!packet) {
        if (lastPacketAt && performance.now() - lastPacketAt > 250) break;
        continue;
      }
      if (packet.error) throw new Error(`Keyboard rejected read 0x${cmd.toString(16)}`);
      total = packet.total;
      parts.set(packet.index, packet.data);
      lastPacketAt = performance.now();
      if (total !== null && parts.size === total) {
        return concat(parts, total);
      }
    }
  }

  if (total === null) throw new Error('Keyboard did not answer (asleep or out of range)');
  const missing = [...Array(total).keys()].filter((i) => !parts.has(i));
  throw new Error(`Incomplete Bluetooth read; missing packets: ${missing.join(', ')}`);
}
```

Important details:

- Do **not** clear `parts` between attempts.
- Do **not** trust the index in the request to select a single packet; the
  keyboard resends the whole reply.
- Do **not** return a short buffer. A partial read must fail loudly, because the
  controller uses read-back verification for writes.
- Bound the total time. Fifteen attempts × 2 s is already 30 s; show progress and
  allow cancellation.

---

## 6. Feasibility verdict

| Capability | Linux | Windows | macOS | ChromeOS |
| :--- | :--- | :--- | :--- | :--- |
| WebHID sees the Bluetooth HID device | **Expected yes** | **Likely** | **Expected yes** | **Expected yes** |
| Vendor collection `0xFF02/0x13` reachable | **Expected yes** (upstream Linux proof) | **Unknown until probed** | **Unknown until probed** | **Expected yes** |
| Read 128-byte lighting block | **Expected** | **Unknown** | **Doubtful** (upstream reports consistent reply loss) | **Expected** |
| Read 504/512-byte keymap | **Expected, slow** | **Unknown** | **Doubtful** | **Expected** |
| Read battery via `0x4A` | **Expected** | **Unknown** | **Doubtful** | **Expected** |
| Write keymap / lighting / palettes | **Not recommended** | **Not recommended** | **Not recommended** | **Not recommended** |
| Live lighting stream | **No** | **No** | **No** | **No** |
| Pair / select slot from the page | **No** | **No** | **No** | **No** |
| Full parity with wired | **No** | **No** | **No** | **No** |

**Bottom line:**

- **Read-only Bluetooth support via WebHID is conditionally feasible.** Start
  with a probe, not a transport. Prove the vendor collection and repeatable reads
  on at least Linux and Windows before writing product code.
- **macOS is the gating platform.** If Chromium's macOS WebHID path exhibits the
  same reply truncation that upstream `hidapi` sees, read-only support will not
  work there. Measure before promising it.
- **Writes are out of scope for the browser.** The community evidence of a
  bricked F75 after a radio write is sufficient reason to keep Bluetooth
  read-only. A future native bridge could revisit this with a recovery path, but
  not in the web app.
- **A native bridge is the only path to full support.** It is also the only way
  to get reliable Bluetooth reads on macOS if the HID stack drops replies.

---

## 7. Risks

| Risk | Severity | Mitigation |
| :--- | :--- | :--- |
| **Bricking the keyboard with a radio write** | Critical | Keep Bluetooth read-only. Never send `0x06` reset, bootloader/ISP commands, or speculative vendor GATT writes. |
| **Dropped key release → stuck auto-repeat** | High | Do not run background commands while typing; require idle; provide a "release all keys" prompt; keep operations short. |
| **Incomplete read treated as valid data** | High | Fail loudly; never write from a partial read; validate lengths and checksums. |
| **macOS drops the same reply parts** | High | Probe macOS first; if it fails, mark macOS Bluetooth unsupported in the UI rather than shipping a flaky path. |
| **Wrong device matched (`3554:FA07` is shared)** | High | Require the `0xFF02/0x02` vendor collection and report `0x13`; do not trust VID/PID or product name alone. |
| **Vendor collection absent on some units** | Medium | Probe the descriptor; report "unsupported Bluetooth interface" instead of falling back to protected keyboard reports. |
| **Report-ID collision with a protected collection** | Medium | Verify report `0x13` is not used by keyboard/mouse/system-control collections; if it is, WebHID will block it. |
| **OS pairing / permission friction** | Medium | Document pairing steps; detect "device not found" and explain; provide a Linux udev rule. |
| **Bluetooth link sleeps or disconnects** | Medium | Wake prompt; retry; listen for `disconnect`; do not assume the device stays open. |
| **Battery reading is stale or charging** | Low | Use the same `1–100` / `0x10 charging` semantics as the dongle; show "charging" without a percentage when appropriate. |
| **Browser API changes / blocklist changes** | Low | Pin behaviour to feature detection; keep the native bridge option open. |
| **XSS in the web app grants vendor HID access** | Medium | Treat WebHID as a powerful permission; keep the app static, avoid untrusted third-party scripts, and do not add a backend that widens the attack surface. |

---

## 8. Platform caveats

### Linux

- Chromium enumerates `hidraw` nodes and maps `BUS_BLUETOOTH`.
- The browser user needs read/write access to the Bluetooth `hidraw` node. A udev
  rule is usually required. Example shape (adjust for your distro and group):

  ```
  KERNEL=="hidraw*", ATTRS{idVendor}=="3554", ATTRS{idProduct}=="fa07", MODE="0660", GROUP="plugdev"
  ```

  `plugdev` is a common choice; some distributions use `input`. The user must be
  in the group and must re-login or re-plug.
- Pair with `bluetoothctl` or the desktop Bluetooth settings first. The kernel's
  Bluetooth HID driver creates the `hidraw` node.
- `hidraw` exposes the HID report descriptor and report I/O. The vendor
  collection is usually a separate node on the dongle; over Bluetooth it may be
  the same node as the keyboard collections. WebHID handles either, subject to
  protected collections.
- The upstream Linux implementation is the best reference for detection and
  retry behaviour.

### macOS

- Chromium uses IOHIDManager. Bluetooth HID devices appear once macOS lists them.
- The browser may need **Input Monitoring** permission for keyboard devices.
  Upstream macOS documentation calls this out for `hidapi`.
- **Known blocker:** upstream reports that macOS consistently loses the same
  parts of every Bluetooth reply, so `aula info` fails over Bluetooth on macOS
  while typing works. This is a property of the macOS Bluetooth HID path, not of
  the AULA protocol. Chromium's WebHID path is expected to inherit it; this must
  be measured.
- CoreBluetooth would give direct GATT access, but the keyboard is already
  connected to the OS as a HID device; a second GATT connection may not be
  possible. Do not assume it is a workaround.

### Windows

- Chromium enumerates HID class devices via SetupAPI and opens them with
  `CreateFile`/`HidD_*`. Bluetooth HID devices are exposed by the HID class
  driver after pairing in Windows Settings.
- Chromium's bus-type detection is still a TODO (`// TODO(crbug.com/40398791):
  Detect Bluetooth.`), so a Bluetooth device may report `busType: USB`. This
  affects metadata, not access.
- The OS may hold the keyboard collection exclusively. WebHID should still be
  able to open the vendor collection; whether the vendor collection is merged
  with the keyboard collection on Windows is **Unknown** and must be probed.
- Windows may split one physical device into several `HIDDevice` objects, one per
  top-level collection. `pickControlDevice()` must consider all of them.

### ChromeOS

- Uses the Linux udev/`hidraw` backend. Expect the same behaviour as Linux,
  subject to ChromeOS device permissions (which the user cannot change as
  easily). Treat ChromeOS as "expected, not verified".

### Android / iOS

- WebHID is not available. Android has Web Bluetooth, but the HID service
  (`0x1812`) is blocklisted and the vendor HID reports are not GATT
  characteristics. There is no browser path to configuration on mobile.
- Do not advertise mobile Bluetooth configuration support.

---

## 9. Phased implementation plan

Implementation is deferred. If the project decides to proceed, the following
order minimizes risk and avoids building a transport on unverified assumptions.

### Phase 0 — Probe and measure (no product code)

Goal: prove what the browser can actually see and read on each platform.

1. Add a development-only probe page (or a temporary `console` snippet) that
   calls `navigator.hid.requestDevice()` with the Bluetooth filter and logs:
   - `vendorId`, `productId`, `productName`, `opened`
   - every collection: `usagePage`, `usage`, `collectionType`
   - every input/output/feature report: `reportId`, item count, byte lengths
   - whether report `0x13` appears in an input and an output report
   - whether the vendor collection is present and not protected
2. Open the device and read, with the robust reassembly loop:
   - `0x4A` (battery/profile), 10 times
   - `0x44` (128-byte lighting block), 10 times
   - `0x42` (378-byte per-key), 5 times
   - `0x49` (490-byte palettes), 5 times
   - `0x41` layer 0, 10 times
   - `0x41` layer 1, 5 times
3. Record per attempt: success/failure, missing packet indices, elapsed time,
   number of retries, whether a key was held, and whether the link disconnected.
4. Repeat on Linux, Windows and macOS (at minimum Linux + one other).
5. Test with the keyboard on each pairing slot, and after a slot switch.
6. Test with the official AULA software closed. Test with the dongle also
   plugged in (to verify device priority).
7. Do **not** send any write command in Phase 0.

**Exit criteria:** at least one platform reads the 128-byte lighting block and
the layer-0 keymap 10/10 times with no partial buffers, and the descriptor dump
is stable across reconnects. Document the missing-packet distribution and the
worst-case latency.

### Phase 1 — Read-only transport

Goal: ship backup, diff, battery and diagnostics over Bluetooth, with no write
path.

1. Extract the shared 20-byte packet codec from `DongleTransport` (build,
   checksum, parse, error bit) into a small module.
2. Add `BluetoothTransport` implementing `KeyboardTransport`:
   - robust multi-burst reads
   - `capabilities.write = false`, `capabilities.streaming = false`
   - `readBattery()` via `0x4A`
   - every write method throws a clear, user-facing error
3. Add `BLUETOOTH_FILTER`, `isBluetoothInterface()`, and priority in
   `pickControlDevice()`.
4. Add `'bluetooth'` to `LinkKind` and audit every `kind === 'wireless'` branch.
5. UI:
   - Bluetooth link badge
   - read-only banner
   - disable Apply / Restore / RGB write / Stream controls with an explanation
   - allow matrix read, backup export, diff, battery refresh, diagnostics
6. Tests:
   - unit tests for packet reassembly with simulated loss (drop every other
     packet, drop the first three, reorder, duplicate, error bit, partial)
   - unit tests for checksum and length validation
   - a fake transport test for the controller's read-only gating
7. Documentation: pairing steps, Linux udev rule, macOS caveat, what is
   read-only and why.

**Exit criteria:** a user can pair the keyboard, connect over Bluetooth, read
the current keymap, export a backup, compare two backups, and see the battery
level. No write control is reachable. The app never returns a partial buffer as
valid data.

### Phase 2 — Guarded writes (only if justified by new evidence)

This phase should not start until Phase 0/1 have produced a large, repeatable
read success record and the community has a recovery path for a failed radio
write.

1. Keep wired as the default and preferred link for all writes.
2. Add an explicit "Enable experimental Bluetooth writes" opt-in, off by default,
   with a warning that a failed radio write can require a firmware reflash.
3. Restrict writes to known, non-destructive commands:
   - keymap `0x01`
   - lighting block `0x04`
   - per-key `0x02`
   - palettes `0x09`
4. Never send `0x06` (reset), bootloader/ISP commands, or real-time `0x88`.
5. Read-modify-write with a full read-back verification. If the initial read is
   incomplete, refuse to write.
6. Add a recovery document and a "restore from backup over cable" path.
7. Test on a sacrificial unit, on every platform, with the keyboard on battery
   and on USB power.

**Exit criteria:** 100 consecutive verified writes per command per platform, no
brick, no stuck keys, and a documented recovery procedure. If any of these fail,
stay read-only.

### Phase 3 — Native bridge (optional, for full parity)

Only if there is demand for Bluetooth writes or macOS Bluetooth reads.

1. Build a small native helper:
   - Linux: `hidraw`
   - macOS: `hidapi` or IOHIDManager
   - Windows: HID class driver / `hidapi`
2. Expose a narrow, authenticated localhost API to the existing web UI:
   - `listDevices()`
   - `readBlock(layer)`
   - `readLightingBlock()`
   - `readBattery()`
   - optional `writeBlock()` behind the same safety gates as Phase 2
3. Do not expose arbitrary HID report send/receive; keep the API at the
   OpenAula operation level.
4. Protect the bridge against DNS rebinding/CSRF: bind to loopback, require a
   per-session token, check `Origin`, and do not enable CORS `*`.
5. Ship per-platform binaries with signed installers.
6. Keep the browser-only path as the default; the bridge is an optional add-on.

**Exit criteria:** the bridge reads reliably on macOS and can be removed without
affecting the browser-only experience.

---

## 10. Open questions

These must be answered by measurement before implementation:

1. Does the standard F75 expose the `0xFF02/0x02` vendor collection on **every**
   OS, or only on Linux?
2. Does Chromium's macOS WebHID path lose Bluetooth reply packets the same way
   upstream `hidapi` does?
3. Does Windows merge the vendor collection with the keyboard collection, and
   does that affect WebHID access?
4. Is report `0x13` ever used by a protected collection on any firmware variant?
5. Is the Bluetooth keymap reply 504 bytes, 512 bytes, or firmware-dependent?
6. Which command is the best liveness probe over Bluetooth: `0x07` or `0x4A`?
   Does `0x07` answer at all over Bluetooth?
7. Is battery exposed through the vendor `0x4A` command, the standard BLE
   `0x180F`/`0x2A19`, or both? Is the standard F75's GATT layout the same as the
   F75 Max's? (Do not assume.)
8. Does the Bluetooth descriptor contain any feature report?
9. Are settings shared across Bluetooth slots and across links?
10. Does switching slots preserve the current HID connection to the old host, or
    does it always disconnect?
11. Can the host query the active slot or the firmware version over Bluetooth?
    If so, with which command? (Do not guess.)
12. Do F75 variants with the same `3554:FA07` (F87, F99 Pro, OEM T100) expose the
    same vendor channel? At least one F87 report says no.

---

## 11. References

### OpenAula and upstream protocol work

- OpenAula repository — <https://github.com/fried0onion/openaula>
- OpenAula transport abstraction — <https://github.com/fried0onion/openaula/blob/main/src/services/transport.ts>
- `bakiakyol/aula-f75-hub` — <https://github.com/bakiakyol/aula-f75-hub>
  - Bluetooth/wireless protocol notes — <https://github.com/bakiakyol/aula-f75-hub/blob/main/docs/protocol.md>
  - Linux backend and Bluetooth detection — <https://github.com/bakiakyol/aula-f75-hub/blob/main/aula/backends/linux.py>
  - Device/retry logic — <https://github.com/bakiakyol/aula-f75-hub/blob/main/aula/device.py>
  - macOS Bluetooth caveat — <https://github.com/bakiakyol/aula-f75-hub/blob/port-macos/docs/macos.md>
- `raghavt20/aula-f75-macos` — <https://github.com/raghavt20/aula-f75-macos>
  - README with Bluetooth `3554:FA07`, ~33 packets/s, macOS reply loss —
    <https://github.com/raghavt20/aula-f75-macos/blob/main/README.md>
- `mohin7/aula-f75max` (F75 **Max**, different model) —
  <https://github.com/mohin7/aula-f75max>
  - Hardware/protocol notes, BLE GATT table, battery service, `0xFEE0` warning —
    <https://github.com/mohin7/aula-f75max/blob/main/Docs/Hardware-Protocol-Notes.md>
- `deepan-alve/womier-l65-linux` — <https://github.com/deepan-alve/womier-l65-linux>
  - L65 protocol reference — <https://github.com/deepan-alve/womier-l65-linux/blob/main/docs/L65-protocol.md>
- `ushineko/sanshoku` — <https://github.com/ushineko/sanshoku>
  - Device/support notes (AULA F75 battery, lighting) —
    <https://github.com/ushineko/sanshoku/blob/main/docs/devices.md>
- `ohackercego/F87-exploits` — <https://github.com/ohackercego/F87-exploits>
  - F87 Bluetooth exposes only standard HID input collections on the tested
    unit; shares `3554:FA07`.
- `hoobnn/macos-keyboard-logo-fix` — <https://github.com/hoobnn/macos-keyboard-logo-fix>
  - `3554:FA07` shared with SCC100 / T100 OEM keyboards.

### AULA documentation

- AULA F75 manual (PDF) — <https://www.aulastar.com/uploads/soft/20241113/1-241113162Z3364.pdf>
- AULA F75 manual (Chinese PDF) — <https://www.aulastar.com/uploads/soft/20241107/1-24110G42339614.pdf>
- AULA F75 FAQ: Bluetooth pairing — <https://aulastar.com/faq/496.html>
- AULA F75 English manual (AliExpress mirror) —
  <https://ae-pic-a1.aliexpress-media.com/kf/Sacc672ee50b24a619b84b66613cd7867C.pdf>
- AULA F75 manual (Manuals+) —
  <https://manuals.plus/aula/f75-wireless-mechanical-keyboard-manual>

### WebHID

- MDN WebHID API — <https://developer.mozilla.org/en-US/docs/Web/API/WebHID_API>
- MDN `HID.requestDevice()` (secure context, user activation) —
  <https://developer.mozilla.org/en-US/docs/Web/API/HID/requestDevice>
- MDN `Navigator.hid` (secure context, permissions policy) —
  <https://developer.mozilla.org/en-US/docs/Web/API/Navigator/hid>
- Chrome for Developers: Connect to uncommon HID devices —
  <https://developer.chrome.com/docs/capabilities/hid>
- WebHID specification — <https://wicg.github.io/webhid/>
- WHATWG HID specification — <https://hid.spec.whatwg.org/>
- WebHID issue: "Question on HID over Bluetooth" (BLE HID enumerated on macOS) —
  <https://github.com/WICG/webhid/issues/75>
- WebHID blocklist —
  <https://github.com/WICG/webhid/blob/main/blocklist.txt>
- Chromium Linux HID service (Bluetooth bus handling) —
  <https://github.com/chromium/chromium/blob/main/services/device/hid/hid_service_linux.cc>
- Chromium Windows HID service (Bluetooth bus detection TODO) —
  <https://github.com/chromium/chromium/blob/main/services/device/hid/hid_service_win.cc>
- Chromium HID blocklist implementation —
  <https://github.com/chromium/chromium/blob/main/services/device/public/cpp/hid/hid_blocklist.cc>
- Chromium protected-report logic —
  <https://github.com/chromium/chromium/blob/main/services/device/public/cpp/hid/hid_report_utils.cc>
- Chromium HID service selection by platform —
  <https://github.com/chromium/chromium/blob/main/services/device/hid/hid_service.cc>

### Web Bluetooth and GATT

- Web Bluetooth GATT blocklist (HID `0x1812` blocked) —
  <https://github.com/WebBluetoothCG/registries/blob/master/gatt_blocklist.txt>
- Web Bluetooth specification — <https://webbluetoothcg.github.io/web-bluetooth/>
- Bluetooth SIG Assigned Numbers (HID service `0x1812`, Battery `0x180F`) —
  <https://www.bluetooth.com/specifications/assigned-numbers/>

### Linux and platform HID references

- Linux `hidraw` documentation —
  <https://docs.kernel.org/hid/hidraw.html>
- Linux hardware probe entry for `3554:FA07` (AULA F75 5.0 KB) —
  <https://linux-hardware.org/?id=ps%2F2%3A3554-fa07-aula-f75-5-0-kb-keyboard>
- macOS IOHIDManager documentation —
  <https://developer.apple.com/documentation/iokit/iohidmanager>
- Windows HID API documentation —
  <https://learn.microsoft.com/en-us/windows-hardware/drivers/hid/hid-api-basics>
