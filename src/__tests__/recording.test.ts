/** Archive and share fidelity regressions. Synthetic examples only. */
import { beforeEach, afterEach, test, expect, vi } from "vitest";
import { ingestLineInPlace } from "../telemetry/ingest";
import { initialTelemetryState } from "../telemetry/store";
import { summarizeRawLines } from "../telemetry/flightLog";
import { flightToFrames, toShareFlight } from "../telemetry/shareFlight";
import { setDeviceProfile } from "../telemetry/deviceProfiles";

import { IDBFactory } from "fake-indexeddb";
import { SessionRecording, recordedFrames } from "../telemetry/recording";
import { getLastCsvHeader, parseLine } from "../telemetry/deviceProfiles";
import {
  checkpointLiveFlight,
  saveFlight,
  getFlight,
  listFlights,
  recoverLiveFlight,
} from "../telemetry/flightLog";
import { encodeShareLink, withoutCoordinates, buildReplayHTML } from "../telemetry/shareFlight";

beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => m.set(k, String(v)),
    removeItem: (k: string) => m.delete(k),
  });
});
afterEach(() => {
  setDeviceProfile("vx");
  vi.unstubAllGlobals();
});
const samples = [
  { profile: "vx", lines: ['{"v":1,"t_ms":100,"alt_m":4}', '{"v":1,"t_ms":200,"alt_m":8}'] },
  { profile: "csv", lines: ["t_ms,alt_m", "100,4", "200,8"] },
  { profile: "keyval", lines: ["t_ms=100 alt_m=4", "t_ms=200 alt_m=8"] },
  { profile: "vx", lines: ['{"t_ms":100,"alt_m":4}', '{"t_ms":200,"alt_m":8}'] },
];
for (const { profile, lines } of samples) {
  test("Live, archive and share should agree for " + profile + " " + lines[0], () => {
    setDeviceProfile(profile);
    const state = initialTelemetryState();
    lines.forEach((line) => ingestLineInPlace(state, line));
    const expected = [
      [100, 4],
      [200, 8],
    ];
    expect(state.frames.map((f) => [f.t_ms, f.alt_m])).toEqual(expected);
    const meta = summarizeRawLines(lines);
    expect.soft(meta.frameCount).toBe(2);
    expect.soft(meta.apogeeM).toBe(8);
    expect.soft(flightToFrames(lines).map((f) => [f.t_ms, f.alt_m])).toEqual(expected);
  });
}
const history = Array.from({ length: 1200 }, (_, i) => ({
  v: 1 as const,
  t_ms: i * 50,
  alt_m: i === 501 ? 250 : 10,
}));
test("Share retains an isolated recorded maximum without an event label", () => {
  const points = toShareFlight("Example", history).pts;
  expect(Math.max(...points.map((p) => p.alt ?? -Infinity))).toBe(250);
});
test("Share retains the end of the original time range", () => {
  const points = toShareFlight("Example", history).pts;
  expect(points[points.length - 1].t).toBe(59950);
});

test("File loading isolates CSV headers, handles quotes and converts explicit seconds", () => {
  setDeviceProfile("csv");
  parseLine("t_ms,alt_m");
  const rows = flightToFrames(["time_s,height,Event", '1.25,9,"Review, ""again"""', "1.5,10,OK"]);
  expect(rows[0]).toMatchObject({ t_ms: 1250, alt_m: 9, event: 'Review, "again"' });
  expect(getLastCsvHeader()).toEqual(["t_ms", "alt_m"]);
  expect(flightToFrames(["10,51"])).toEqual([]);
  expect(flightToFrames(["height,batt_v", "99,8"])).toEqual([]);
});

test("New archives preserve the accepted sample even without source clock data", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  const log = new SessionRecording();
  log.push("alt_m=7", { v: 1, t_ms: 55, alt_m: 7 });
  await checkpointLiveFlight(20, log.snapshot());
  const saved = await saveFlight(log.snapshot(), 20);
  expect(await recoverLiveFlight()).toBeNull();
  const rec = await getFlight(saved.id);
  expect(recordedFrames(rec!)).toEqual(log.frames());
  expect(rec?.rawLines).toEqual(["alt_m=7"]);
  const list = await listFlights();
  expect(list).toHaveLength(1);
  expect(list[0]).not.toHaveProperty("frames");
  expect(list[0].frameCount).toBe(1);
});

test("Recovery preserves the latest bounded window and only runs once", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  const log = new SessionRecording(3);
  log.push("header");
  for (let i = 1; i <= 7; i++) log.push(String(i), i === 6 ? undefined : { v: 1, t_ms: i });
  expect(log.total).toBe(8);
  expect(log.rawLines()).toEqual(["5", "6", "7"]);
  expect(log.frames().map((f) => f.t_ms)).toEqual([5, 7]);
  await checkpointLiveFlight(1, log.snapshot());
  const recovered = await recoverLiveFlight();
  expect(recovered).toMatchObject({ frameCount: 2, rawCount: 3, droppedLines: 5 });
  expect((await getFlight(recovered!.id))?.rawLines).toEqual(["5", "6", "7"]);
  expect(await recoverLiveFlight()).toBeNull();
});

test("A late save leaves a newer session checkpoint intact", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  await checkpointLiveFlight(99, { rawLines: ["t_ms=12 alt_m=4"] });
  await saveFlight({ rawLines: ["t_ms=1 alt_m=1"] }, 42);
  expect(await recoverLiveFlight()).toMatchObject({ startedAt: 99, apogeeM: 4 });
  expect(await listFlights()).toHaveLength(2);
});

test("Capture is independent of the chart buffer up to the 200,000 line limit", () => {
  const log = new SessionRecording();
  for (let i = 0; i < 200002; i++) log.push(String(i), { v: 1, t_ms: i });
  expect(log.dropped).toBe(2);
  const snapshot = log.snapshot();
  expect(snapshot.frames).toHaveLength(200000);
  expect(snapshot.frames![0].t_ms).toBe(2);
  expect(snapshot.rawLines[199999]).toBe("200001");
});

test("Sampled replay retains signed speed extreme and event without coordinates by default", () => {
  const frames = history.map((f, i) => ({
    ...f,
    lat: 28.12345,
    lon: -81.12345,
    vel_mps: i === 19 ? -78.125 : 0,
    event: i === 21 ? "NOTE" : undefined,
  }));
  const sf = toShareFlight("Sample", frames, 5);
  expect(sf.pts.some((p) => p.vel === -78.125)).toBe(true);
  expect(sf.pts.some((p) => p.t === 1050)).toBe(true);
  expect(buildReplayHTML(sf)).not.toContain("28.12345");
  const full = toShareFlight("Sample", frames, 5, true);
  expect(full.pts[0].lat).toBe(28.12345);
  expect(withoutCoordinates(full)).toEqual(sf);
});

test("Do not give recipients a localhost link", async () => {
  vi.stubGlobal("location", { origin: "http://localhost:5180", pathname: "/" });
  await expect(encodeShareLink(toShareFlight("Test", history))).rejects.toThrow();
});

test("CSV clocks in seconds agree across live and file import", () => {
  setDeviceProfile("csv");
  const state = initialTelemetryState();
  const lines = ["Flight_Time_(s),height", "0.25,1", "1.75,2"];
  for (const line of lines) ingestLineInPlace(state, line);
  expect(state.frames.map((f) => f.t_ms)).toEqual([250, 1750]);
  expect(flightToFrames(lines).map((f) => f.t_ms)).toEqual([250, 1750]);
});
