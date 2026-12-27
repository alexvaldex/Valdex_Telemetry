# VX Telemetry

**Ground station software for rocketry telemetry.** Read JSON, CSV or key=value
data from a serial port, or open a recording, and see it on a live dashboard.

Built for hobbyist and student rocketry teams. VX displays and records data. It
is not a certified safety system. Do not use it as the only basis for launch,
arming or recovery decisions.

No specific flight computer, altimeter, GPS or radio has been verified yet. See
[what has been tested](docs/COMPATIBILITY.md).

## Try a recording in one minute

Download the [desktop release](https://github.com/alexvaldex/Valdex_Telemetry/releases/latest)
and [sample CSV](examples/replay-demo.csv). Open **Load Log**, select the sample
and scrub through seven readings. The maximum is 4.5 m at 0.75 seconds.
Use **Export → Replayable frames** and reopen that JSONL to check the round trip.

**Recording limits** — The chart keeps a 6,000-frame window. Session
exports use up to the last 200,000 input lines. VX flags partial sessions.
JSONL contains normalized frames for the selected view. **Raw source** saves the
retained text from all vehicles. Both can contain location information.
Back up important recordings. Local storage can fill up or be cleared.

Older recordings and imports need numeric timestamps such as `t_ms` (milliseconds)
or `time_s` (seconds). Use a header for CSV and one record per line. Rows with no
usable timestamp or a bad checksum are skipped. Older raw files may need the
original field map. New local archives preserve accepted readings directly.

## Features

- **Live mission-control dashboard** — mission clock (T±), flight-phase track
  (PAD → BOOST → COAST → APOGEE → DROGUE → MAIN → LANDED), GO/NO-GO board,
  peak readouts, drag-aware apogee prediction during ascent, touchdown ETA
  during descent.
- **Widgets** — altitude / velocity (with Mach) / battery, artificial-horizon
  attitude, IMU, environment (temp/baro/humidity), offline GPS range map with
  recovery bearing + distance, pyro continuity panel, flight summary,
  pre-flight checklist, raw console with TX command line.
- **3D vehicle** — upload your own rocket CAD (`.glb`/`.stl`/`.obj`); it flies
  live from telemetry attitude and animates stage separation, drogue/main
  deploy, and boost through the actual flight events. Single or two-stage.
- **Alerts** — master-caution alarm (audio + flashing banner + ACK),
  custom alert rules on any field, voice callouts for flight events.
- **Data** — session auto-archive (IndexedDB flight log) with replay/scrub,
  JSONL/CSV/KML/GPX export, print-ready mission report (PDF via browser print),
  flight-event markers on every plot.
- **Flexible input** — a documented NDJSON format, recognized aliases and an
  in-app Field Map for renaming other fields. Check units before relying on them.
- **Simulator** — a full scripted flight (with GPS drift, attitude, pyro
  events) built in, so you can try the dashboard with nothing plugged in.
  Its results are estimates and have not been validated against real flights.

## Quick start

```sh
npm install
npm run dev      # open http://localhost:5173 in Chrome or Edge
```

Pick **Simulator** → **Connect** and watch a full flight. For real hardware,
pick **Serial**, choose your baud rate, and hit Connect (Web Serial requires
Chrome/Edge). `npm run build` produces a static `dist/` you can host anywhere.

## Telemetry contract

One JSON object per line (NDJSON), `t_ms` required, everything else optional:

```json
{"v":1,"t_ms":123456,"alt_m":102.4,"vel_mps":58.1,"batt_v":7.9,"lat":28.6,"lon":-80.6,"ax":0.1,"ay":0.0,"az":9.8,"q_w":1,"q_x":0,"q_y":0,"q_z":0,"temp_c":21.2,"pressure_pa":98120,"event":"LIFTOFF","pyro_main_cont":1,"pyro_drogue_cont":1}
```

Common aliases (`alt`, `altitude_ft`, `vz_fps`, `temp_f`, `pressure_hpa`, …)
map automatically; anything else can be mapped in-app via **Field Map**.

**Thrust vector control** (optional): send `tvc_pitch_deg` / `tvc_yaw_deg` for
the commanded gimbal angles, plus `tvc_pitch_fb_deg` / `tvc_yaw_fb_deg` for
servo feedback and `tvc_enabled` (0/1). The **TVC Test** widget plots deflection
against the mechanical limit and computes RMS tracking error — the number you
tune a gimbal loop against. Aliases: `gimbal_pitch`, `servo_yaw`, and friends.

**Canard fins** (optional): send `canard_1_deg`..`canard_4_deg` for per-fin
deflection and `roll_rate_dps` for the roll rate the fins are damping (plus
optional `canard_enabled`). The **Canard Fins** widget shows the fins working
from a nose-on view and flags when roll authority is lost. Aliases: `fin1`..
`fin4`, `roll_rate`.

**Air brakes** (optional): send `airbrake_pct` (0–100 deployment), optionally
`airbrake_fb_pct` (actuator feedback), and `airbrake_target_apogee_m` /
`airbrake_pred_apogee_m` for the apogee tracker. The **Air Brakes** widget shows
deployment and whether the predicted apogee is converging on the target — the
core loop for altitude-targeting competitions. Aliases: `speedbrake_pct`,
`target_apogee_m`, `pred_apogee_m` (`*_ft` variants convert).

Every widget has an **info (i) button** with wiring and troubleshooting help.

## Ingest formats & sharing

VX isn't limited to its own NDJSON. Pick a **data format** (Serial toolbar):
NDJSON, **CSV** (recognized column names are mapped from the header row), or
**key=value**. Use **Field Map** to rename other columns. It does not convert
units, and some units in CSV headers are read incorrectly. Check the
[known import problems](docs/COMPATIBILITY.md#known-import-problems).

**Events are estimated from the data.** Liftoff is accelerometer-gated, apogee is a
debounced fused-velocity zero-crossing, and a baro+accel Kalman filter estimates
smoothed altitude and velocity. These have been tested with synthetic data only.

**Share a flight.** From the Flight Log, **Share** produces a self-contained
HTML replay (interactive and offline) or, on a hosted website, a compact link
that carries the flight in its own URL and opens straight into playback. No
server, nothing uploaded. Shared replays are sampled previews. GPS coordinates
are optional and off by default. Review event labels and names before sharing.

**Real motor curves.** In **Sim Setup**, import a RASP `.eng` or RockSim `.rse`
motor file (from thrustcurve.org) and the simulator uses its thrust curve
instead of a flat average. A `.ork`
importer pulls diameter/mass/motor from an OpenRocket design as a starting
point.

**Templates.** First launch opens a template picker (HPR dual-deploy, TVC test
stand, canard, airbrake, competition) so you start on a populated dashboard.
Reachable anytime from Settings → Display.

**Spectator mode (shared big screen).** One machine receives the radio and
rebroadcasts the NDJSON over a WebSocket; every phone/laptop on the same Wi-Fi
opens VX → transport **Spectator (WebSocket)** → `ws://<host>:<port>` and
watches the same flight live. A dependency-free bridge is included:

```sh
<your serial reader> | node tools/vx-ws-bridge.mjs 8787
# then, on each device: Spectator → ws://<this-machine-ip>:8787 → Connect
```

Hit **Present** in the header for a fullscreen, chrome-free view for the pad's
big screen.

Optional wire integrity: append an NMEA-style checksum — `{...}*1A2B` where
the hex digits are **CRC-16/CCITT-FALSE** over the UTF-8 JSON text before the
`*`. Corrupt lines are dropped and counted (Link Quality widget). Optional
`seq` packet counters give true loss statistics.

## Architecture

Strictly layered, one direction only — the UI never touches hardware:

```
Transport (serial/sim) → Ingest (parse, normalize, validate) → Store (ring buffer) → UI (widgets subscribe @ ~16 Hz)
```

`Transport` is an interface (`src/transport/types.ts`) with `WebSerialConnection`
and `SimulatorConnection`, a native desktop `TauriSerialConnection`, and
a spectator `WebSocketConnection`. See [DISTRIBUTION.md](DISTRIBUTION.md)
for the desktop-app packaging plan.

## License

ISC © Valdex
