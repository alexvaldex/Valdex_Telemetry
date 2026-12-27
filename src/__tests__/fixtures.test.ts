/** Synthetic import files with known answers. See fixtures/README.md. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { getFlight, saveFlight } from "../telemetry/flightLog";
import { resetCsvHeader } from "../telemetry/deviceProfiles";
import { ingestLineInPlace } from "../telemetry/ingest";
import { flightToFrames } from "../telemetry/recording";
import { initialTelemetryState } from "../telemetry/store";
import { buildReplayHTML, toShareFlight } from "../telemetry/shareFlight";
import demo from "../../examples/replay-demo.csv?raw";

const files = import.meta.glob("./fixtures/*", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const lines = (text: string) => text.trimEnd().split("\n");
const fixture = (name: string) => lines(files[`./fixtures/${name}`]);
const heights = (name: string) => flightToFrames(fixture(name)).map((f) => [f.t_ms, f.alt_m]);

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});
afterEach(() => vi.unstubAllGlobals());

test("sample recording: seven readings, 1.5 s, 4.5 m at 0.75 s", () => {
  const frames = flightToFrames(lines(demo));
  expect(frames.map((f) => [f.t_ms, f.alt_m])).toEqual([
    [0, 0], [250, 2.1], [500, 3.7], [750, 4.5], [1000, 3.6], [1250, 1.9], [1500, 0],
  ]);
  expect(frames.map((f) => f.event).filter(Boolean)).toEqual(["START", "Review, highest reading", "END"]);
});

test("a missing sample is not filled in", () => {
  expect(heights("missing-middle.csv")).toEqual([
    [0, 0], [250, 2.1], [500, 3.7], [1000, 3.6], [1250, 1.9], [1500, 0],
  ]);
});

test("blank and invalid cells stay missing, and rows without a time are skipped", () => {
  const frames = flightToFrames(fixture("blank-and-invalid.csv"));
  expect(frames.map((f) => [f.t_ms, f.alt_m, f.batt_v])).toEqual([
    [0, undefined, 8.1], [1000, undefined, 8.0], [2000, 3, undefined],
  ]);
});

test("imperial columns convert to metric", () => {
  const frame = flightToFrames(fixture("imperial-units.csv"))[1];
  expect(frame.alt_m).toBeCloseTo(30.48, 6);
  expect(frame.vel_mps).toBeCloseTo(15.24, 6);
  expect(frame.temp_c).toBeCloseTo(10, 6);
  expect(frame.pressure_pa).toBeCloseTo(100000, 6);
});

test("lines with a bad checksum or cut-off JSON are skipped", () => {
  expect(heights("checksums.ndjson")).toEqual([[0, 0], [200, 20]]);
});

test("key=value lines convert feet and leave empty values missing", () => {
  const frames = flightToFrames(fixture("key-value.txt"));
  expect(frames).toHaveLength(2);
  expect(frames[1].alt_m).toBeCloseTo(30.48, 6);
  expect(frames.map((f) => f.batt_v)).toEqual([8.2, undefined]);
});

test("the flight log returns the original lines unchanged", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  for (const name of ["blank-and-invalid.csv", "checksums.ndjson", "text-row.csv"]) {
    const rawLines = fixture(name);
    const saved = await saveFlight({ rawLines }, 1);
    expect((await getFlight(saved.id))?.rawLines).toEqual(rawLines);
  }
});

test("markup in an event label cannot add elements to a shared replay", () => {
  const flight = toShareFlight("<b>Name</b>", flightToFrames(fixture("hostile-label.csv")));
  const html = buildReplayHTML(flight);
  expect(flight.events).toHaveLength(2);
  expect(html).not.toContain("<img src=x");
  expect(html).not.toContain("<b>Name</b>");
  expect(html.match(/<\/script>/g)).toHaveLength(1);
});

test("Velocity (ft/s) converts to m/s", () => {
  expect(flightToFrames(fixture("feet-per-second.csv"))[1].vel_mps).toBeCloseTo(15.24, 6);
});

test("feet per second is recognized however it is written, and only there", () => {
  const speed = (column: string) => flightToFrames([`time_s,${column}`, "1,100"])[0].vel_mps;
  for (const column of ["velocity_fps", "Velocity (ft/s)", "Speed ft/sec", "vel_ft_s", "Speed (feet per second)"]) {
    expect(speed(column), column).toBeCloseTo(30.48, 6);
  }
  for (const column of ["Velocity (m/s)", "vel_mps", "drift speed (m/s)", "Shift speed"]) {
    expect(speed(column), column).toBe(100);
  }
});

test("a text row does not discard the readings after it", () => {
  expect(heights("text-row.csv")).toEqual([[0, 0], [1000, 5], [2000, 9]]);
});

test("a real second header still takes effect", () => {
  const frames = flightToFrames(["time_s,height_m", "0,1", "time_s,batt_v,height_m", "1,8,2"]);
  expect(frames.map((f) => [f.t_ms, f.alt_m, f.batt_v])).toEqual([[0, 1, undefined], [1000, 2, 8]]);
});

test("text before the header does not stop the header being read", () => {
  expect(flightToFrames(["Logger,export", "time_s,height_m", "1,5"]).map((f) => f.alt_m)).toEqual([5]);
});

test("a live stream without a time column handles stray text and new headers", () => {
  resetCsvHeader();
  const state = initialTelemetryState();
  for (const line of ["height_m,batt_v", "1,8", "sensor,restart", "2,7", "batt_v,height_m", "6,3"]) {
    ingestLineInPlace(state, line);
  }
  resetCsvHeader();
  expect(state.frames.map((f) => [f.alt_m, f.batt_v])).toEqual([[1, 8], [2, 7], [3, 6]]);
});

test("an empty JSON string is missing, not zero", () => {
  const [frame] = flightToFrames(fixture("empty-value.ndjson"));
  expect(frame.alt_m).toBeUndefined();
  expect(frame.batt_v).toBe(8);
});

test("a null or empty field does not reject the rest of the line", () => {
  const frames = flightToFrames(fixture("null-value.ndjson"));
  expect(frames).toEqual([{ v: 1, t_ms: 0, batt_v: 8 }, { v: 1, t_ms: 100, alt_m: 0, batt_v: 7 }]);
});
