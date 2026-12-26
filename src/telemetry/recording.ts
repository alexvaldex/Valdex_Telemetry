import type { TelemetryFrameV1 as Frame } from "./types";
import { verifyAndStrip } from "./crc";
import { applyAutoHeaderMap, createFileParser } from "./deviceProfiles";
import { applyFieldMap } from "./fieldMap";
import { normalizeTelemetryFrame } from "./schema";
import { isTelemetryFrameV1 } from "./validate";
import { sanitizeFrame } from "./ingest";

/** Import an external file or pre-1.2 archive. No arrival-time fabrication,
 * live counters, pad-origin updates or global header changes during replay. */
export function flightToFrames(lines: string[]): Frame[] {
  const parse = createFileParser();
  const frames: Frame[] = [];
  for (const line of lines) {
    const { payload, crc } = verifyAndStrip(line.trim());
    if (crc === "bad" || !payload) continue;
    const row = parse(payload);
    if (!row) continue;
    const raw = applyAutoHeaderMap(applyFieldMap(row));
    const frame = normalizeTelemetryFrame(raw);
    if (!isTelemetryFrameV1(frame) || !Number.isFinite(frame.t_ms)) continue;
    sanitizeFrame(frame);
    frames.push(frame);
  }
  return frames.sort((a, b) => a.t_ms - b.t_ms);
}

export type Recording = { rawLines: string[]; frames?: Frame[]; droppedLines?: number };
export const MAX_SESSION_LINES = 200_000;

export function recordedFrames(record: Recording): Frame[] {
  return record.frames ?? flightToFrames(record.rawLines);
}

/** Retain raw lines and the exact normalized samples accepted at capture.
 * A bounded circular buffer keeps header rows and rejected lines aligned
 * with the optional sample for each input, even after the buffer wraps. */
export class SessionRecording {
  private raw: string[] = [];
  private samples: (Frame | undefined)[] = [];
  total = 0;
  constructor(private readonly limit = MAX_SESSION_LINES) {}

  get dropped() {
    return Math.max(0, this.total - this.limit);
  }
  get size() {
    return this.raw.length;
  }

  push(line: string, frame?: Frame) {
    const at = this.total++ % this.limit;
    this.raw[at] = line;
    this.samples[at] = frame;
  }

  private ordered<T>(values: T[]) {
    const start = this.dropped % this.limit;
    return start ? values.slice(start).concat(values.slice(0, start)) : values.slice();
  }

  rawLines() {
    return this.ordered(this.raw);
  }

  frames() {
    return this.ordered(this.samples).filter((f): f is Frame => f !== undefined);
  }

  snapshot(): Recording {
    return { rawLines: this.rawLines(), frames: this.frames(), droppedLines: this.dropped };
  }
}
