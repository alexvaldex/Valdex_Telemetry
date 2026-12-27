// src/widgets/renderers.tsx
import React, { useMemo } from "react";
import type { WidgetId } from "./registry";
import type { TelemetryFrameV1 } from "../telemetry/types";
import type { UnitSystem } from "../units";
import { getCrcStats } from "../telemetry/ingest";
import { getGhost, getGhostVersion } from "../telemetry/ghost";

import { lazy, Suspense, useState, useRef, useEffect } from "react";

// Heavy three.js viewer, code-split so it downloads only when a 3D widget shows.
const RocketViewer = lazy(() => import("./RocketViewer"));

/** --------- Pre-flight checklist (L3-style) --------- */
type ChecklistItem = { id: string; text: string; done: boolean };

const DEFAULT_CHECKLIST = [
  "Motor assembled per manufacturer spec",
  "Recovery harness secured & inspected",
  "Drogue packed, chute protector in place",
  "Main packed, chute protector in place",
  "Ejection charges sized & installed",
  "Altimeter armed — continuity verified",
  "GPS tracker on — fix acquired",
  "Rail buttons / launch lugs secured",
  "CG verified against CP (stable margin)",
  "Igniter installed at the pad only",
  "RSO / LCO clearance — range is GO",
];

function loadChecklist(): ChecklistItem[] {
  try {
    const raw = localStorage.getItem("vx.checklist");
    if (raw) return JSON.parse(raw) as ChecklistItem[];
  } catch {
    // fall through to defaults
  }
  return DEFAULT_CHECKLIST.map((text, i) => ({ id: `c${i}`, text, done: false }));
}

function ChecklistPanel() {
  const [items, setItems] = useState<ChecklistItem[]>(loadChecklist);
  const [newText, setNewText] = useState("");

  function persist(next: ChecklistItem[]) {
    setItems(next);
    localStorage.setItem("vx.checklist", JSON.stringify(next));
  }

  const done = items.filter((i) => i.done).length;
  const allGo = items.length > 0 && done === items.length;

  return (
    <div style={{ display: "grid", gridTemplateRows: "auto auto 1fr auto", gap: 10, height: "100%", minHeight: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <span className="vx-num" style={{ fontSize: 13, color: "var(--vx-fg-dim)" }}>{done}/{items.length}</span>
        <span
          style={{
            fontFamily: "var(--vx-font-display)", fontWeight: 700, fontSize: 13, letterSpacing: "0.12em",
            color: allGo ? "var(--vx-go)" : "var(--vx-caution)",
          }}
        >
          {allGo ? "● ALL SYSTEMS GO" : "● HOLD — ITEMS OPEN"}
        </span>
      </div>

      <div style={{ height: 6, borderRadius: 3, background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
        <div
          style={{
            width: `${items.length ? (done / items.length) * 100 : 0}%`, height: "100%",
            background: allGo ? "var(--vx-go)" : "var(--vx-accent)", transition: "width 0.25s ease",
          }}
        />
      </div>

      <div style={{ overflow: "auto", minHeight: 0, display: "grid", gap: 4, alignContent: "start" }}>
        {items.map((item) => (
          <label
            key={item.id}
            style={{
              display: "flex", gap: 10, alignItems: "center", padding: "7px 9px", borderRadius: 3,
              border: "1px solid var(--vx-line)", background: item.done ? "rgba(36,224,138,0.06)" : "rgba(20, 20, 23,0.5)",
              cursor: "pointer", fontSize: 13,
              color: item.done ? "var(--vx-fg-dim)" : "var(--vx-fg)",
              textDecoration: item.done ? "line-through" : "none",
            }}
          >
            <input
              type="checkbox"
              checked={item.done}
              onChange={() => persist(items.map((i) => (i.id === item.id ? { ...i, done: !i.done } : i)))}
            />
            <span style={{ flex: 1 }}>{item.text}</span>
            <button
              onClick={(e) => { e.preventDefault(); persist(items.filter((i) => i.id !== item.id)); }}
              style={{ background: "none", border: "none", color: "var(--vx-fg-faint)", cursor: "pointer", fontSize: 14 }}
              title="Remove item"
            >
              ×
            </button>
          </label>
        ))}
      </div>

      <div style={{ display: "flex", gap: 6 }}>
        <input
          className="vx-input"
          style={{ flex: 1 }}
          placeholder="Add checklist item…"
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && newText.trim()) {
              persist([...items, { id: `c${Date.now()}`, text: newText.trim(), done: false }]);
              setNewText("");
            }
          }}
        />
        <button
          className="vx-btn"
          onClick={() => persist(loadChecklistDefaults())}
          title="Reset all items to unchecked defaults"
        >
          Reset
        </button>
      </div>
    </div>
  );
}

function loadChecklistDefaults(): ChecklistItem[] {
  return DEFAULT_CHECKLIST.map((text, i) => ({ id: `c${i}`, text, done: false }));
}

import { FlightSummaryWidget } from "./flightSummary";
import { RangeMapWidget } from "./rangeMap";
import { PyroPanelWidget } from "./pyroPanel";
import { TvcPanelWidget } from "./tvcPanel";
import { CanardPanelWidget } from "./canardPanel";
import { AirbrakePanelWidget } from "./airbrakePanel";
import { tiltDegFromQuat } from "../telemetry/attitude";
import { fuseAltVel } from "../telemetry/fusion";



/** --------- unit helpers (local, minimal) --------- */
function mToFt(m: number) { return m * 3.280839895; }
function mpsToFps(v: number) { return v * 3.280839895; }

function fmt(n: number | undefined, digits = 2): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return n.toFixed(digits);
}

/** --------- shared instrument primitives --------- */
function seriesStats(frames: TelemetryFrameV1[], key: string, xform?: (v: number) => number) {
  let min = Infinity, max = -Infinity, n = 0;
  for (const f of frames) {
    const raw = (f as any)[key];
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    const v = xform ? xform(raw) : raw;
    if (v < min) min = v;
    if (v > max) max = v;
    n++;
  }
  return n ? { min, max } : null;
}

function BigReadout(props: {
  value: string;
  unit: string;
  accent?: string;
  sub?: React.ReactNode;
  stats?: { min: number; max: number } | null;
  statFmt?: (v: number) => string;
}) {
  const sf = props.statFmt ?? ((v: number) => v.toFixed(0));
  return (
    <div style={{ display: "grid", gap: 10, height: "100%", alignContent: "center" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span
          style={{
            fontFamily: "var(--vx-font-mono)",
            fontVariantNumeric: "tabular-nums",
            fontWeight: 800,
            // Scales with the widget (container query units), clamped for sanity.
            fontSize: "clamp(26px, min(13cqw, 26cqh), 72px)",
            lineHeight: 1,
            color: props.accent ?? "var(--vx-fg)",
          }}
        >
          {props.value}
        </span>
        <span style={{ fontSize: "clamp(11px, 4cqw, 16px)", color: "var(--vx-fg-dim)", textTransform: "uppercase", letterSpacing: "0.1em" }}>
          {props.unit}
        </span>
      </div>

      {props.stats ? (
        <div style={{ display: "flex", gap: 16, fontSize: 11 }}>
          <span style={{ color: "var(--vx-fg-dim)", letterSpacing: "0.12em", textTransform: "uppercase" }}>
            MIN <b style={{ fontFamily: "var(--vx-font-mono)", color: "var(--vx-fg)" }}>{sf(props.stats.min)}</b>
          </span>
          <span style={{ color: "var(--vx-fg-dim)", letterSpacing: "0.12em", textTransform: "uppercase" }}>
            PK <b style={{ fontFamily: "var(--vx-font-mono)", color: "var(--vx-accent-bright)" }}>{sf(props.stats.max)}</b>
          </span>
        </div>
      ) : null}

      {props.sub ? <div style={{ fontSize: 11, color: "var(--vx-fg-dim)", letterSpacing: "0.06em" }}>{props.sub}</div> : null}
    </div>
  );
}

function GaugeBar(props: { pct: number; accent?: string }) {
  const pct = Math.max(0, Math.min(1, props.pct));
  return (
    <div style={{ height: 10, borderRadius: 2, border: "1px solid var(--vx-line)", background: "rgba(0,0,0,0.35)", overflow: "hidden" }}>
      <div style={{ width: `${pct * 100}%`, height: "100%", background: props.accent ?? "var(--vx-accent)", boxShadow: "0 0 10px var(--vx-accent-glow)" }} />
    </div>
  );
}

/** --------- plotting (interactive SVG) ---------
 * Time-domain plot with mission-control interactions:
 *   wheel        zoom around the cursor
 *   drag         pan through history (auto re-pins to LIVE at the right edge)
 *   double-click reset to full range
 *   hover        crosshair with value + time readout
 * Y auto-fits to the visible window. Data is downsampled when a window holds
 * more points than pixels can show.
 */
type PlotWindow = { span: number; end: number | "live" } | null;

function PlotLine(props: {
  frames: TelemetryFrameV1[];
  yKey: string;
  yLabel: string;
  color?: string;
  height?: number;
  fill?: boolean; // fill the available height instead of a fixed px height
  transformY?: (v: number) => number;
}) {
  const h = props.height ?? 160;
  const plotRef = useRef<HTMLDivElement | null>(null);
  const [win, setWin] = useState<PlotWindow>(null);
  const [hover, setHover] = useState<{ frac: number; t: number; y: number } | null>(null);
  const dragRef = useRef<{ startX: number; endAtStart: number; moved: boolean } | null>(null);

  // Series in time domain.
  const series = useMemo(() => {
    const pts: Array<{ t: number; y: number }> = [];
    for (const f of props.frames as any[]) {
      const yRaw = f?.[props.yKey];
      const t = f?.t_ms;
      if (typeof yRaw !== "number" || !Number.isFinite(yRaw) || typeof t !== "number") continue;
      pts.push({ t, y: props.transformY ? props.transformY(yRaw) : yRaw });
    }
    return pts;
  }, [props.frames, props.yKey, props.transformY]);

  const tMin = series.length ? series[0].t : 0;
  const tMax = series.length ? series[series.length - 1].t : 1;
  const fullSpan = Math.max(1, tMax - tMin);

  const t1 = win ? (win.end === "live" ? tMax : win.end) : tMax;
  const t0 = win ? Math.max(tMin, t1 - win.span) : tMin;
  const winSpan = Math.max(1, t1 - t0);

  const ghostVersion = getGhostVersion();

  const view = useMemo(() => {
    if (series.length < 2) return null;

    // Visible slice (with one point of margin each side so lines reach the edges).
    let lo = series.findIndex((p) => p.t >= t0);
    if (lo < 0) lo = series.length - 1;
    lo = Math.max(0, lo - 1);
    let hi = series.length - 1;
    for (let i = lo; i < series.length; i++) {
      if (series[i].t > t1) { hi = i; break; }
    }
    const slice = series.slice(lo, hi + 1);
    if (slice.length < 2) return null;

    // Downsample to ~1200 points.
    const stride = Math.max(1, Math.ceil(slice.length / 1200));
    const pts = stride === 1 ? slice : slice.filter((_, i) => i % stride === 0 || i === slice.length - 1);

    // Comparison overlay: same field from the reference flight, already
    // liftoff-aligned. Included in the y-fit so both traces stay on scale.
    const ghost = getGhost();
    let ghostPts: Array<{ t: number; y: number }> = [];
    if (ghost) {
      for (const f of ghost.frames as any[]) {
        const yRaw = f?.[props.yKey];
        const t = f?.t_ms;
        if (typeof yRaw !== "number" || !Number.isFinite(yRaw) || typeof t !== "number") continue;
        if (t < t0 || t > t1) continue;
        ghostPts.push({ t, y: props.transformY ? props.transformY(yRaw) : yRaw });
      }
      const gStride = Math.max(1, Math.ceil(ghostPts.length / 1200));
      if (gStride > 1) ghostPts = ghostPts.filter((_, i) => i % gStride === 0);
    }

    let yMin = Infinity, yMax = -Infinity;
    for (const p of pts) {
      if (p.y < yMin) yMin = p.y;
      if (p.y > yMax) yMax = p.y;
    }
    for (const p of ghostPts) {
      if (p.y < yMin) yMin = p.y;
      if (p.y > yMax) yMax = p.y;
    }
    const pad = (yMax - yMin || 1) * 0.06;
    yMin -= pad; yMax += pad;
    const ySpan = yMax - yMin || 1;

    const W = 1000, H = 1000;
    const path = pts
      .map((p, i) => {
        const px = ((p.t - t0) / winSpan) * W;
        const py = H - ((p.y - yMin) / ySpan) * H;
        return `${i === 0 ? "M" : "L"} ${px.toFixed(1)} ${py.toFixed(1)}`;
      })
      .join(" ");

    const ghostPath = ghostPts.length >= 2
      ? ghostPts
          .map((p, i) => {
            const px = ((p.t - t0) / winSpan) * W;
            const py = H - ((p.y - yMin) / ySpan) * H;
            return `${i === 0 ? "M" : "L"} ${px.toFixed(1)} ${py.toFixed(1)}`;
          })
          .join(" ")
      : null;

    // Event markers inside the window.
    const markers: Array<{ frac: number; label: string }> = [];
    const seen = new Set<string>();
    for (const f of props.frames as any[]) {
      const ev = f?.event;
      if (typeof ev !== "string" || !ev.trim() || typeof f.t_ms !== "number") continue;
      const label = ev.trim().toUpperCase();
      if (seen.has(label)) continue;
      seen.add(label);
      if (f.t_ms < t0 || f.t_ms > t1) continue;
      markers.push({ frac: (f.t_ms - t0) / winSpan, label });
    }

    return { path, ghostPath, yMin: yMin + pad, yMax: yMax - pad, markers, pts };
  }, [series, props.frames, t0, t1, winSpan, ghostVersion]);

  // Wheel zoom needs a non-passive listener (React's synthetic wheel can't
  // preventDefault). Attached ONCE; live values flow through a ref so we don't
  // re-attach at the UI tick rate.
  const zoomRef = useRef({ t0, winSpan, fullSpan, tMin, tMax, hasData: series.length >= 2 });
  zoomRef.current = { t0, winSpan, fullSpan, tMin, tMax, hasData: series.length >= 2 };
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { t0, winSpan, fullSpan, tMin, tMax, hasData } = zoomRef.current;
      if (!hasData) return;
      const rect = el.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const cursorT = t0 + frac * winSpan;
      const factor = e.deltaY > 0 ? 1.3 : 1 / 1.3;
      const newSpan = Math.max(400, Math.min(fullSpan, winSpan * factor));
      if (newSpan >= fullSpan * 0.999) { setWin(null); return; }
      const newT1 = Math.min(tMax, Math.max(tMin + newSpan, cursorT + (1 - frac) * newSpan));
      setWin({ span: newSpan, end: newT1 >= tMax - fullSpan * 0.005 ? "live" : newT1 });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    dragRef.current = { startX: e.clientX, endAtStart: t1, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const el = plotRef.current;
    if (!el || series.length < 2) return;
    const rect = el.getBoundingClientRect();

    const drag = dragRef.current;
    if (drag) {
      const dx = e.clientX - drag.startX;
      if (Math.abs(dx) > 3) drag.moved = true;
      if (drag.moved && win) {
        const dt = (dx / rect.width) * winSpan;
        const newT1 = Math.max(tMin + winSpan, Math.min(tMax, drag.endAtStart - dt));
        setWin({ span: winSpan, end: newT1 >= tMax - fullSpan * 0.005 ? "live" : newT1 });
      }
      return;
    }

    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const tCursor = t0 + frac * winSpan;
    const pts = view?.pts;
    if (!pts?.length) return;
    let best = pts[0], bd = Infinity;
    for (const p of pts) {
      const d = Math.abs(p.t - tCursor);
      if (d < bd) { bd = d; best = p; }
    }
    setHover({ frac: (best.t - t0) / winSpan, t: best.t, y: best.y });
  }
  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ok */ }
  }

  const scrubbing = win !== null && win.end !== "live";

  return (
    <div
      style={{
        borderRadius: 3, border: "1px solid var(--vx-line)", background: "rgba(10, 10, 11,0.6)", padding: 10,
        ...(props.fill ? { flex: 1, minHeight: 0, display: "flex", flexDirection: "column" } : {}),
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8, flex: "0 0 auto", gap: 8 }}>
        <div className="vx-label" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{props.yLabel}</div>
        <div style={{ display: "flex", gap: 8, alignItems: "baseline", flex: "0 0 auto" }}>
          {view && (
            <span style={{ fontSize: 11, color: "var(--vx-fg-dim)", fontFamily: "var(--vx-font-mono)" }}>
              {view.yMin.toFixed(1)} / {view.yMax.toFixed(1)}
            </span>
          )}
          <span
            style={{
              fontSize: 11, letterSpacing: "0.12em", padding: "2px 6px", borderRadius: 2, cursor: scrubbing ? "pointer" : "default",
              color: scrubbing ? "var(--vx-caution)" : "var(--vx-go)",
              border: `1px solid ${scrubbing ? "var(--vx-caution)" : "rgba(36,224,138,0.4)"}`,
            }}
            title={scrubbing ? "Viewing history — double-click plot (or click here) to return to live" : win ? "Zoomed, following live" : "Full range, live"}
            onClick={() => scrubbing && setWin(null)}
          >
            {scrubbing ? "◄ SCRUB" : "● LIVE"}
          </span>
        </div>
      </div>

      <div
        ref={plotRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => { setHover(null); dragRef.current = null; }}
        onDoubleClick={() => setWin(null)}
        style={{
          position: "relative",
          cursor: dragRef.current?.moved ? "grabbing" : win ? "grab" : "crosshair",
          touchAction: "none",
          userSelect: "none",
          ...(props.fill ? { flex: 1, minHeight: 60 } : {}),
        }}
      >
        <svg viewBox="0 0 1000 1000" width="100%" height={props.fill ? "100%" : h} preserveAspectRatio="none" style={{ display: "block", ...(props.fill ? { position: "absolute", inset: 0 } : {}) }}>
          {view?.ghostPath && (
            <path
              d={view.ghostPath}
              fill="none"
              stroke="var(--vx-fg-dim)"
              strokeWidth={5}
              strokeDasharray="14 10"
              strokeLinejoin="round"
              opacity={0.55}
              vectorEffect="non-scaling-stroke"
            />
          )}
          <path
            d={view?.path ?? ""}
            fill="none"
            stroke={props.color ?? "var(--vx-accent-bright)"}
            strokeWidth={8}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={0.95}
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {!view && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontSize: 11, color: "var(--vx-fg-faint)", letterSpacing: "0.14em" }}>
            NO DATA
          </div>
        )}

        {/* Event markers */}
        {view?.markers.map((m) => (
          <div
            key={m.label}
            style={{
              position: "absolute", top: 0, bottom: 0,
              left: `${(m.frac * 100).toFixed(2)}%`,
              borderLeft: "1px dashed var(--vx-caution)", opacity: 0.7, pointerEvents: "none",
            }}
          >
            <span
              style={{
                position: "absolute", top: 2,
                left: m.frac > 0.85 ? "auto" : 3, right: m.frac > 0.85 ? 3 : "auto",
                fontSize: 11, letterSpacing: "0.08em", fontFamily: "var(--vx-font-mono)",
                color: "var(--vx-caution)", background: "rgba(10, 10, 11,0.75)",
                padding: "1px 3px", borderRadius: 2, whiteSpace: "nowrap",
              }}
            >
              {m.label}
            </span>
          </div>
        ))}

        {/* Hover crosshair + readout */}
        {hover && view && !dragRef.current?.moved && (
          <div style={{ position: "absolute", top: 0, bottom: 0, left: `${(hover.frac * 100).toFixed(2)}%`, borderLeft: "1px solid rgba(198, 201, 207,0.55)", pointerEvents: "none" }}>
            <span
              style={{
                position: "absolute", bottom: 2,
                left: hover.frac > 0.7 ? "auto" : 5, right: hover.frac > 0.7 ? 5 : "auto",
                fontSize: 11, fontFamily: "var(--vx-font-mono)",
                color: "var(--vx-fg)", background: "rgba(10, 10, 11,0.9)",
                border: "1px solid var(--vx-line-strong)",
                padding: "2px 6px", borderRadius: 2, whiteSpace: "nowrap",
              }}
            >
              {hover.y.toFixed(2)} @ {(hover.t / 1000).toFixed(1)}s
            </span>
          </div>
        )}
      </div>

      <div style={{ marginTop: 6, fontSize: 11, color: "var(--vx-fg-faint)", letterSpacing: "0.08em", flex: "0 0 auto" }}>
        WHEEL ZOOM · DRAG PAN · DBL-CLICK RESET{win ? ` · WINDOW ${(winSpan / 1000).toFixed(1)}s` : ""}
      </div>
    </div>
  );
}

/** Re-exported so existing importers (and the test suite) keep working; the
    implementation lives in telemetry/attitude.ts to avoid an import cycle. */
export { tiltDegFromQuat };

/** --------- quaternion -> euler --------- */
function quatToEuler(qw?: number, qx?: number, qy?: number, qz?: number) {
  if (![qw, qx, qy, qz].every((n) => typeof n === "number" && Number.isFinite(n))) {
    return null;
  }
  const w = qw as number, x = qx as number, y = qy as number, z = qz as number;

  // roll (x-axis rotation)
  const sinr_cosp = 2 * (w * x + y * z);
  const cosr_cosp = 1 - 2 * (x * x + y * y);
  const roll = Math.atan2(sinr_cosp, cosr_cosp);

  // pitch (y-axis rotation)
  const sinp = 2 * (w * y - z * x);
  let pitch: number;
  if (Math.abs(sinp) >= 1) pitch = Math.sign(sinp) * (Math.PI / 2);
  else pitch = Math.asin(sinp);

  // yaw (z-axis rotation)
  const siny_cosp = 2 * (w * z + x * y);
  const cosy_cosp = 1 - 2 * (y * y + z * z);
  const yaw = Math.atan2(siny_cosp, cosy_cosp);

  const rad2deg = 180 / Math.PI;
  return { roll: roll * rad2deg, pitch: pitch * rad2deg, yaw: yaw * rad2deg };
}

/** --------- attitude instrument (SVG artificial horizon) --------- */
function ArtificialHorizon(props: { rollDeg?: number; pitchDeg?: number }) {
  const roll = Number.isFinite(props.rollDeg as number) ? (props.rollDeg as number) : 0;
  const pitch = Number.isFinite(props.pitchDeg as number) ? (props.pitchDeg as number) : 0;

  // scale pitch into pixels
  const pitchPx = (-pitch / 45) * 80; // 45deg -> 80px
  const cx = 160, cy = 110;
  const r = 96;

  return (
    <div style={{ borderRadius: 12, border: "1px solid rgba(255,255,255,0.10)", background: "rgba(0,0,0,0.12)", padding: 10 }}>
      <div style={{ fontWeight: 900, marginBottom: 8 }}>Artificial Horizon</div>

      <svg width="100%" viewBox="0 0 320 240" style={{ display: "block" }}>
        <defs>
          <clipPath id="clip">
            <circle cx={cx} cy={cy} r={r} />
          </clipPath>
        </defs>

        {/* outer ring */}
        <circle cx={cx} cy={cy} r={r + 10} fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="8" />

        {/* clipped horizon */}
        <g clipPath="url(#clip)">
          <g transform={`translate(${cx},${cy}) rotate(${roll}) translate(${-cx},${-cy})`}>
            {/* sky */}
            <rect x="0" y="0" width="320" height="240" fill="rgba(168, 171, 177,0.25)" />
            {/* ground */}
            <rect x="0" y={cy + pitchPx} width="320" height="240" fill="rgba(255,190,90,0.22)" />
            {/* horizon line */}
            <line
              x1="0"
              y1={cy + pitchPx}
              x2="320"
              y2={cy + pitchPx}
              stroke="rgba(255,255,255,0.75)"
              strokeWidth="3"
            />

            {/* pitch ladder */}
            {[-30, -20, -10, 10, 20, 30].map((p) => {
              const y = cy + pitchPx + (-p / 45) * 80;
              const w = p % 20 === 0 ? 120 : 80;
              return (
                <g key={p} opacity={0.8}>
                  <line x1={cx - w / 2} y1={y} x2={cx + w / 2} y2={y} stroke="rgba(255,255,255,0.5)" strokeWidth="2" />
                  <text x={cx + w / 2 + 10} y={y + 4} fontSize="12" fill="rgba(255,255,255,0.65)">
                    {p}
                  </text>
                </g>
              );
            })}
          </g>
        </g>

        {/* fixed aircraft symbol */}
        <g>
          <line x1={cx - 50} y1={cy} x2={cx - 10} y2={cy} stroke="rgba(255,255,255,0.8)" strokeWidth="4" />
          <line x1={cx + 10} y1={cy} x2={cx + 50} y2={cy} stroke="rgba(255,255,255,0.8)" strokeWidth="4" />
          <line x1={cx - 10} y1={cy} x2={cx + 10} y2={cy} stroke="rgba(255,255,255,0.95)" strokeWidth="6" />
          <line x1={cx} y1={cy} x2={cx} y2={cy + 18} stroke="rgba(255,255,255,0.85)" strokeWidth="4" />
        </g>

        {/* roll ticks */}
        {[ -60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60 ].map((a) => {
          const ang = (a - 90) * (Math.PI / 180);
          const r1 = r + 2;
          const r2 = r + (a % 30 === 0 ? 18 : 10);
          const x1 = cx + r1 * Math.cos(ang);
          const y1 = cy + r1 * Math.sin(ang);
          const x2 = cx + r2 * Math.cos(ang);
          const y2 = cy + r2 * Math.sin(ang);
          return <line key={a} x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(255,255,255,0.35)" strokeWidth="3" />;
        })}
      </svg>
    </div>
  );
}

/** --------- 3D rocket (quaternion-driven) --------- */

/** --------- renderer entry --------- */
export function renderWidget(args: {
  widgetId: WidgetId;
  latest?: TelemetryFrameV1;
  telemetry: { frames: TelemetryFrameV1[]; rawLines: string[] };
  unitSystem: UnitSystem;
  view: "card" | "instrument" | "plot";
}) {
  const { widgetId, latest, telemetry, unitSystem, view } = args;
  const frames = telemetry.frames ?? [];

  if (widgetId === "altitude.card") {
    const altM = latest?.alt_m;
    const v = typeof altM === "number" ? (unitSystem === "imperial" ? mToFt(altM) : altM) : undefined;
    const u = unitSystem === "imperial" ? "ft" : "m";

    if (view === "plot") {
      return <PlotLine fill frames={frames} yKey="alt_m" yLabel={`Altitude (${u})`} transformY={(m) => (unitSystem === "imperial" ? mToFt(m) : m)} />;
    }

    if (view === "instrument") {
      const value = typeof v === "number" ? v : NaN;
      const pct = Number.isFinite(value) ? Math.max(0, Math.min(1, value / (unitSystem === "imperial" ? 5000 : 1500))) : 0;
      return (
        <div style={{ display: "grid", gap: 12, alignContent: "center", height: "100%" }}>
          <BigReadout value={fmt(v, 0)} unit={u} />
          <GaugeBar pct={pct} />
          <div className="vx-label">Full scale ~{unitSystem === "imperial" ? "5000 ft" : "1500 m"}</div>
        </div>
      );
    }

    const gpsAlt = latest?.gps_alt_m;
    return (
      <BigReadout
        value={fmt(v, 1)}
        unit={u}
        stats={seriesStats(frames, "alt_m", (m) => (unitSystem === "imperial" ? mToFt(m) : m))}
        sub={
          typeof gpsAlt === "number" ? (
            <span>
              GPS <b className="vx-num" style={{ color: "var(--vx-fg)" }}>{fmt(unitSystem === "imperial" ? mToFt(gpsAlt) : gpsAlt, 0)} {u}</b>
              <span style={{ opacity: 0.7 }}> MSL</span>
              {typeof altM === "number" && <> · Δ <b className="vx-num">{fmt(unitSystem === "imperial" ? mToFt(gpsAlt - altM) : gpsAlt - altM, 0)} {u}</b></>}
            </span>
          ) : (
            `MET ${fmt(latest?.t_ms, 0)} ms`
          )
        }
      />
    );
  }

  if (widgetId === "velocity.card") {
    // Prefer the transmitted velocity; if the flight computer doesn't send one,
    // fall back to the baro+accel fusion estimate so the widget still works.
    let vel = latest?.vel_mps;
    let velFused = false;
    if (typeof vel !== "number" && frames.length > 4) {
      const { velF } = fuseAltVel(frames.slice(-400));
      const vf = velF[velF.length - 1];
      if (Number.isFinite(vf)) { vel = vf; velFused = true; }
    }
    const v = typeof vel === "number" ? (unitSystem === "imperial" ? mpsToFps(vel) : vel) : undefined;
    const u = unitSystem === "imperial" ? "ft/s" : "m/s";

    if (view === "plot") {
      return <PlotLine fill frames={frames} yKey="vel_mps" yLabel={`Velocity (${u})`} transformY={(mps) => (unitSystem === "imperial" ? mpsToFps(mps) : mps)} />;
    }

    if (view === "instrument") {
      const value = typeof v === "number" ? v : NaN;
      const max = unitSystem === "imperial" ? 2000 : 600;
      const pct = Number.isFinite(value) ? Math.max(0, Math.min(1, Math.abs(value) / max)) : 0;
      const accent = Number.isFinite(value) && value < 0 ? "var(--vx-caution)" : "var(--vx-accent-bright)";
      return (
        <div style={{ display: "grid", gap: 12, alignContent: "center", height: "100%" }}>
          <BigReadout value={fmt(v, 1)} unit={u} accent={accent} />
          <GaugeBar pct={pct} accent={accent} />
          <div className="vx-label">Full scale ~{max} {u}</div>
        </div>
      );
    }

    const ascending = typeof vel === "number" && vel >= 0;
    // Mach from local speed of sound: a = sqrt(γ·R·T), T from onboard temp when present.
    const tempC = typeof latest?.temp_c === "number" ? latest.temp_c : 15;
    const mach = typeof vel === "number" ? Math.abs(vel) / Math.sqrt(1.4 * 287.05 * (tempC + 273.15)) : undefined;
    const dirText = typeof vel === "number" ? (ascending ? "▲ ASCENDING" : "▼ DESCENDING") : "+ up / − down";
    const fusedTag = velFused ? <span style={{ color: "var(--vx-fg-faint)" }}> · fused</span> : null;
    return (
      <BigReadout
        value={fmt(v, 1)}
        unit={u}
        accent={typeof vel === "number" ? (ascending ? "var(--vx-fg)" : "var(--vx-caution)") : undefined}
        stats={velFused ? null : seriesStats(frames, "vel_mps", (mps) => (unitSystem === "imperial" ? mpsToFps(mps) : mps))}
        sub={
          mach !== undefined && mach >= 0.3 ? (
            <span>
              {dirText} · <b style={{ color: mach >= 1 ? "var(--vx-caution)" : "var(--vx-accent-bright)", fontFamily: "var(--vx-font-mono)" }}>MACH {mach.toFixed(2)}</b>{fusedTag}
            </span>
          ) : (
            <span>{dirText}{fusedTag}</span>
          )
        }
      />
    );
  }

  if (widgetId === "battery.card") {
    const bv = latest?.batt_v;

    if (view === "plot") {
      return <PlotLine fill frames={frames} yKey="batt_v" yLabel={`Battery (V)`} transformY={(v) => v} />;
    }

    if (view === "instrument") {
      const v = typeof bv === "number" ? bv : NaN;
      const pct = Number.isFinite(v) ? Math.max(0, Math.min(1, (v - 3.2) / (4.2 - 3.2))) : 0;
      const accent = pct < 0.15 ? "var(--vx-crit)" : pct < 0.35 ? "var(--vx-caution)" : "var(--vx-go)";
      return (
        <div style={{ display: "grid", gap: 12, alignContent: "center", height: "100%" }}>
          <BigReadout value={fmt(bv, 2)} unit="V" accent={accent} />
          <GaugeBar pct={pct} accent={accent} />
          <div className="vx-label">Per-cell scale 3.2–4.2 V · Settings for pack %</div>
        </div>
      );
    }

    const amps = latest?.current_a;
    return (
      <BigReadout
        value={fmt(bv, 2)}
        unit="V"
        stats={seriesStats(frames, "batt_v")}
        statFmt={(x) => x.toFixed(2)}
        sub={
          typeof amps === "number" ? (
            <span>
              DRAW <b className="vx-num" style={{ color: "var(--vx-fg)" }}>{amps.toFixed(2)} A</b>
              {typeof bv === "number" && <> · <b className="vx-num">{(amps * bv).toFixed(1)} W</b></>}
            </span>
          ) : (
            "Set battery profile in Settings for pack % + alerts"
          )
        }
      />
    );
  }

  if (widgetId === "attitude.card") {
    const e = quatToEuler(latest?.q_w, latest?.q_x, latest?.q_y, latest?.q_z);

    if (view === "plot") {
      // build pseudo-frames with derived roll/pitch/yaw in custom renderer
      const rollFrames = frames.map((f) => ({ ...f, __roll: quatToEuler(f.q_w, f.q_x, f.q_y, f.q_z)?.roll } as any));
      const pitchFrames = frames.map((f) => ({ ...f, __pitch: quatToEuler(f.q_w, f.q_x, f.q_y, f.q_z)?.pitch } as any));
      const yawFrames = frames.map((f) => ({ ...f, __yaw: quatToEuler(f.q_w, f.q_x, f.q_y, f.q_z)?.yaw } as any));

      return (
        <div style={{ display: "grid", gap: 10 }}>
          <PlotLine frames={rollFrames as any} yKey="__roll" yLabel="Roll (deg)" />
          <PlotLine frames={pitchFrames as any} yKey="__pitch" yLabel="Pitch (deg)" />
          <PlotLine frames={yawFrames as any} yKey="__yaw" yLabel="Yaw (deg)" />
        </div>
      );
    }

    if (view === "instrument") {
      return (
        <div style={{ display: "grid", gap: 10 }}>
          <ArtificialHorizon rollDeg={e?.roll} pitchDeg={e?.pitch} />
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, opacity: 0.85, border: "1px solid rgba(255,255,255,0.10)", padding: "6px 10px", borderRadius: 999 }}>
              Roll {e ? e.roll.toFixed(1) : "—"}°
            </span>
            <span style={{ fontSize: 12, opacity: 0.85, border: "1px solid rgba(255,255,255,0.10)", padding: "6px 10px", borderRadius: 999 }}>
              Pitch {e ? e.pitch.toFixed(1) : "—"}°
            </span>
            <span style={{ fontSize: 12, opacity: 0.85, border: "1px solid rgba(255,255,255,0.10)", padding: "6px 10px", borderRadius: 999 }}>
              Yaw {e ? e.yaw.toFixed(1) : "—"}°
            </span>
          </div>
        </div>
      );
    }

    return (
      <div style={{ display: "grid", gap: 10 }}>
        <div style={{ fontSize: 12, opacity: 0.8 }}>Attitude (Euler derived)</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
          <div style={{ borderRadius: 12, border: "1px solid rgba(255,255,255,0.10)", padding: 10, background: "rgba(0,0,0,0.10)" }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Roll</div>
            <div style={{ fontWeight: 900, fontSize: 24 }}>{e ? e.roll.toFixed(1) : "—"}°</div>
          </div>
          <div style={{ borderRadius: 12, border: "1px solid rgba(255,255,255,0.10)", padding: 10, background: "rgba(0,0,0,0.10)" }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Pitch</div>
            <div style={{ fontWeight: 900, fontSize: 24 }}>{e ? e.pitch.toFixed(1) : "—"}°</div>
          </div>
          <div style={{ borderRadius: 12, border: "1px solid rgba(255,255,255,0.10)", padding: 10, background: "rgba(0,0,0,0.10)" }}>
            <div style={{ fontSize: 12, opacity: 0.7 }}>Yaw</div>
            <div style={{ fontWeight: 900, fontSize: 24 }}>{e ? e.yaw.toFixed(1) : "—"}°</div>
          </div>
        </div>
        <div style={{ fontSize: 12, opacity: 0.7 }}>Driven from q_w/q_x/q_y/q_z.</div>
      </div>
    );
  }

  if (widgetId === "vehicle.3d") {
    const qOk =
      typeof latest?.q_w === "number" &&
      typeof latest?.q_x === "number" &&
      typeof latest?.q_y === "number" &&
      typeof latest?.q_z === "number";

    const q = qOk ? { w: latest!.q_w!, x: latest!.q_x!, y: latest!.q_y!, z: latest!.q_z! } : null;

    if (view === "plot") {
      // for this widget, plot view is just euler
      const e = quatToEuler(latest?.q_w, latest?.q_x, latest?.q_y, latest?.q_z);
      return (
        <div style={{ display: "grid", gap: 10 }}>
          <div style={{ fontWeight: 900 }}>3D Orientation Source</div>
          <div style={{ fontSize: 12, opacity: 0.8 }}>
            q={q ? `${q.w.toFixed(3)}, ${q.x.toFixed(3)}, ${q.y.toFixed(3)}, ${q.z.toFixed(3)}` : "—"}
          </div>
          <div style={{ fontSize: 12, opacity: 0.8 }}>
            roll/pitch/yaw={e ? `${e.roll.toFixed(1)}°, ${e.pitch.toFixed(1)}°, ${e.yaw.toFixed(1)}°` : "—"}
          </div>
          <div style={{ fontSize: 12, opacity: 0.65 }}>Switch to Instrument view for 3D.</div>
        </div>
      );
    }

    if (view === "card") {
      const e = quatToEuler(latest?.q_w, latest?.q_x, latest?.q_y, latest?.q_z);
      return (
        <div style={{ display: "grid", gap: 8 }}>
          <div style={{ fontSize: 12, opacity: 0.8 }}>3D Vehicle</div>
          <div style={{ fontWeight: 900, fontSize: 18 }}>{q ? "Quaternion OK" : "No quaternion"}</div>
          <div style={{ fontSize: 12, opacity: 0.75 }}>
            {e ? `R ${e.roll.toFixed(1)}° / P ${e.pitch.toFixed(1)}° / Y ${e.yaw.toFixed(1)}°` : "—"}
          </div>
          <div style={{ fontSize: 12, opacity: 0.65 }}>Use Instrument view to see the 3D model.</div>
        </div>
      );
    }

    return (
      <div style={{ height: "calc(100% - 4px)", display: "grid", gridTemplateRows: "auto 1fr", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
          <div style={{ fontWeight: 900 }}>3D Rocket</div>
          <div style={{ fontSize: 12, opacity: 0.75 }}>{q ? "LIVE orientation" : "Waiting for q_w/x/y/z"}</div>
        </div>
        <Suspense fallback={<div style={{ display: "grid", placeItems: "center", height: "100%", color: "var(--vx-fg-dim)", fontSize: 12, letterSpacing: "0.14em" }}>LOADING 3D…</div>}>
          <RocketViewer q={q} frames={frames} tMs={latest?.t_ms ?? 0} />
        </Suspense>
      </div>
    );
  }

  if (widgetId === "flight.summary") {
    return <FlightSummaryWidget frames={frames} unitSystem={unitSystem} />;
  }

  if (widgetId === "tvc.panel") {
    return <TvcPanelWidget frames={frames} latest={latest} />;
  }

  if (widgetId === "canard.panel") {
    return <CanardPanelWidget frames={frames} latest={latest} />;
  }

  if (widgetId === "airbrake.panel") {
    return <AirbrakePanelWidget frames={frames} latest={latest} unitSystem={unitSystem} />;
  }

  if (widgetId === "pyro.panel") {
    return <PyroPanelWidget frames={frames} latest={latest} />;
  }

  // GPS: offline range map + recovery bearing/distance (with a fix header)
  if (widgetId === "gps.map") {
    const fix = latest?.gps_fix;
    const sats = latest?.gps_sats;
    const fixState = typeof fix === "number" ? (fix >= 3 ? "var(--vx-go)" : fix >= 1 ? "var(--vx-caution)" : "var(--vx-crit)") : "var(--vx-fg-faint)";

    if (view === "card") {
      return (
        <div style={{ display: "grid", gap: 12, height: "100%", alignContent: "start" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <StatTile label="LATITUDE" value={fmt(latest?.lat, 6)} unit="°" />
            <StatTile label="LONGITUDE" value={fmt(latest?.lon, 6)} unit="°" />
            <StatTile label="FIX" value={fix !== undefined ? String(fix) : "—"} accent={fixState} />
            <StatTile label="SATS" value={sats !== undefined ? String(sats) : "—"} />
          </div>
          <div className="vx-label">Switch to Instrument/Plot view for the range map</div>
        </div>
      );
    }

    return <RangeMapWidget frames={frames} latest={latest} unitSystem={unitSystem} />;
  }

  if (widgetId === "imu.card") {
    const accMag =
      typeof latest?.ax === "number" && typeof latest?.ay === "number" && typeof latest?.az === "number"
        ? Math.sqrt(latest.ax ** 2 + latest.ay ** 2 + latest.az ** 2) / 9.80665
        : undefined;
    return (
      <div style={{ display: "grid", gap: 12, height: "100%", alignContent: "start" }}>
        <BigReadout value={accMag !== undefined ? accMag.toFixed(2) : "—"} unit="g total" accent="var(--vx-accent-bright)" />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          <StatTile label="AX" value={fmt(latest?.ax, 2)} />
          <StatTile label="AY" value={fmt(latest?.ay, 2)} />
          <StatTile label="AZ" value={fmt(latest?.az, 2)} />
          <StatTile label="GX" value={fmt(latest?.gx, 2)} />
          <StatTile label="GY" value={fmt(latest?.gy, 2)} />
          <StatTile label="GZ" value={fmt(latest?.gz, 2)} />
        </div>
      </div>
    );
  }

  if (widgetId === "env.card") {
    const tc = latest?.temp_c;
    const pa = latest?.pressure_pa;
    const rh = latest?.humidity_pct;

    const tVal = typeof tc === "number" ? (unitSystem === "imperial" ? (tc * 9) / 5 + 32 : tc) : undefined;
    const tUnit = unitSystem === "imperial" ? "°F" : "°C";
    const hpa = typeof pa === "number" ? pa / 100 : undefined;
    const psi = typeof pa === "number" ? pa * 0.00014503773773 : undefined;

    if (view === "plot") {
      return (
        <div style={{ display: "grid", gap: 10 }}>
          <PlotLine frames={frames} yKey="temp_c" yLabel={`Temperature (${tUnit})`} transformY={(c) => (unitSystem === "imperial" ? (c * 9) / 5 + 32 : c)} />
          <PlotLine frames={frames} yKey="pressure_pa" yLabel="Pressure (hPa)" transformY={(p) => p / 100} color="var(--vx-go)" />
        </div>
      );
    }

    return (
      <div style={{ display: "grid", gap: 12, height: "100%", alignContent: "start" }}>
        <BigReadout value={tVal !== undefined ? tVal.toFixed(1) : "—"} unit={tUnit} accent="var(--vx-accent-bright)" />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          <StatTile label="PRESS hPa" value={hpa !== undefined ? hpa.toFixed(1) : "—"} />
          <StatTile label="PRESS psi" value={psi !== undefined ? psi.toFixed(2) : "—"} />
          <StatTile label="HUMIDITY" value={typeof rh === "number" ? `${rh.toFixed(0)}%` : "—"} />
        </div>
      </div>
    );
  }

  if (widgetId === "checklist.panel") {
    return <ChecklistPanel />;
  }

  if (widgetId === "tilt.spin") {
    const tilt = tiltDegFromQuat(latest?.q_w, latest?.q_x, latest?.q_y, latest?.q_z);
    const spin = typeof latest?.gy === "number" ? Math.abs(latest.gy) : undefined;

    if (view === "plot") {
      const tiltFrames = frames.map((f) => ({ ...f, __tilt: tiltDegFromQuat(f.q_w, f.q_x, f.q_y, f.q_z) ?? undefined } as any));
      return (
        <div style={{ display: "grid", gap: 10, height: "100%", gridTemplateRows: "1fr 1fr", minHeight: 0 }}>
          <PlotLine fill frames={tiltFrames as any} yKey="__tilt" yLabel="Tilt (°)" color="var(--vx-caution)" />
          <PlotLine fill frames={frames} yKey="gy" yLabel="Roll rate (°/s)" />
        </div>
      );
    }

    const accent = tilt == null ? undefined : tilt < 5 ? "var(--vx-go)" : tilt < 20 ? "var(--vx-caution)" : "var(--vx-crit)";
    let maxTilt = -Infinity;
    for (const f of frames) {
      const t = tiltDegFromQuat(f.q_w, f.q_x, f.q_y, f.q_z);
      if (t != null && t > maxTilt) maxTilt = t;
    }
    return (
      <div style={{ display: "grid", gap: 12, height: "100%", alignContent: "start" }}>
        <BigReadout
          value={tilt != null ? tilt.toFixed(1) : "—"}
          unit="° tilt"
          accent={accent}
          sub={
            <span>
              SPIN <b className="vx-num" style={{ color: "var(--vx-fg)" }}>{spin !== undefined ? `${spin.toFixed(0)}°/s` : "—"}</b>
              {Number.isFinite(maxTilt) ? <> · MAX <b className="vx-num" style={{ color: "var(--vx-accent-bright)" }}>{maxTilt.toFixed(1)}°</b></> : null}
            </span>
          }
        />
        <GaugeBar pct={tilt != null ? Math.min(1, tilt / 45) : 0} accent={accent} />
        <div className="vx-label">GO &lt;5° · caution &lt;20° · scale 45°</div>
      </div>
    );
  }

  if (widgetId === "link.quality") {
    const rssi = latest?.rssi_dbm;
    const snr = latest?.snr_db;
    const crcStats = getCrcStats(); // session wire-integrity counters

    // Frame rate + gap heuristic from recent frame spacing.
    let rateHz: number | undefined, gapPct: number | undefined;
    const ts: number[] = [];
    for (let i = Math.max(0, frames.length - 60); i < frames.length; i++) {
      const t = frames[i]?.t_ms;
      if (typeof t === "number") ts.push(t);
    }
    if (ts.length > 5) {
      const dts: number[] = [];
      for (let i = 1; i < ts.length; i++) dts.push(ts[i] - ts[i - 1]);
      const med = [...dts].sort((a, b) => a - b)[Math.floor(dts.length / 2)];
      if (med > 0) {
        rateHz = 1000 / med;
        gapPct = Math.round((dts.filter((d) => d > med * 1.8).length / dts.length) * 100);
      }
    }

    // True packet loss from sequence numbers when the firmware sends them.
    let lossPct: number | undefined;
    const seqs: number[] = [];
    for (let i = Math.max(0, frames.length - 300); i < frames.length; i++) {
      const s = frames[i]?.seq;
      if (typeof s === "number") seqs.push(s);
    }
    if (seqs.length > 10) {
      const expected = seqs[seqs.length - 1] - seqs[0] + 1;
      if (expected > 0 && expected >= seqs.length) {
        lossPct = Math.round(((expected - seqs.length) / expected) * 1000) / 10;
      }
    }

    if (view === "plot") {
      const hasSnr = frames.some((f) => typeof f.snr_db === "number");
      return (
        <div style={{ display: "grid", gap: 10, height: "100%", gridTemplateRows: hasSnr ? "1fr 1fr" : "1fr", minHeight: 0 }}>
          <PlotLine fill frames={frames} yKey="rssi_dbm" yLabel="RSSI (dBm)" />
          {hasSnr && <PlotLine fill frames={frames} yKey="snr_db" yLabel="SNR (dB)" color="var(--vx-go)" />}
        </div>
      );
    }

    const accent = typeof rssi === "number" ? (rssi < -110 ? "var(--vx-crit)" : rssi < -100 ? "var(--vx-caution)" : "var(--vx-go)") : undefined;
    return (
      <div style={{ display: "grid", gap: 12, height: "100%", alignContent: "start" }}>
        <BigReadout value={typeof rssi === "number" ? String(Math.round(rssi)) : "—"} unit="dBm RSSI" accent={accent} />
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${crcStats.ok + crcStats.bad > 0 ? 4 : 3}, 1fr)`, gap: 8 }}>
          <StatTile label="SNR" value={typeof snr === "number" ? snr.toFixed(1) : "—"} unit="dB" />
          <StatTile label="RATE" value={rateHz !== undefined ? rateHz.toFixed(1) : "—"} unit="Hz" />
          {lossPct !== undefined ? (
            <StatTile
              label="LOSS"
              value={lossPct.toFixed(1)}
              unit="%"
              accent={lossPct > 10 ? "var(--vx-crit)" : lossPct > 3 ? "var(--vx-caution)" : "var(--vx-go)"}
            />
          ) : (
            <StatTile label="GAPS" value={gapPct !== undefined ? String(gapPct) : "—"} unit="%" />
          )}
          {crcStats.ok + crcStats.bad > 0 && (
            <StatTile
              label="CRC ERR"
              value={String(crcStats.bad)}
              accent={crcStats.bad > 0 ? "var(--vx-caution)" : "var(--vx-go)"}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ fontSize: 12, opacity: 0.75 }}>
      No renderer for <code>{widgetId}</code>
    </div>
  );
}

function StatTile(props: { label: string; value: string; unit?: string; accent?: string }) {
  return (
    <div style={{ border: "1px solid var(--vx-line)", borderRadius: 3, background: "rgba(20, 20, 23,0.5)", padding: "8px 10px", display: "grid", gap: 4 }}>
      <span className="vx-label" style={{ fontSize: 11 }}>{props.label}</span>
      <span style={{ fontFamily: "var(--vx-font-mono)", fontVariantNumeric: "tabular-nums", fontWeight: 700, fontSize: 18, color: props.accent ?? "var(--vx-fg)" }}>
        {props.value}
        {props.unit ? <span style={{ fontSize: 11, color: "var(--vx-fg-dim)", marginLeft: 2 }}>{props.unit}</span> : null}
      </span>
    </div>
  );
}