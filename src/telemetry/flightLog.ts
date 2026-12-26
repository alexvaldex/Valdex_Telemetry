/** IndexedDB flight log. New records retain raw lines and normalized frames.
 * Older records are still readable without an IndexedDB migration. */
import { recordedFrames, type Recording } from "./recording";

export type FlightMeta = {
  id: string;
  name: string;
  savedAt: number; // epoch ms
  startedAt: number; // epoch ms (session start)
  frameCount: number;
  rawCount: number;
  droppedLines?: number;
  durationMs?: number; // last t_ms - first t_ms
  apogeeM?: number;
};

export type FlightRecord = FlightMeta & Recording;

const DB_NAME = "vx-telemetry";
const STORE = "flights";
const DB_VERSION = 1;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const store = t.objectStore(STORE);
        t.onabort = () => {
          db.close();
          reject(t.error ?? new Error("Flight storage transaction aborted"));
        };
        try {
          const req = fn(store);
          t.oncomplete = () => {
            db.close();
            resolve(req.result);
          };
        } catch (err) {
          t.abort();
          reject(err);
        }
      }),
  );
}

const LIVE_ID = "__live_session__";

function summarize(record: Recording) {
  const frames = recordedFrames(record);
  let apogeeM: number | undefined;
  for (const f of frames) {
    if (typeof f.alt_m === "number" && (apogeeM === undefined || f.alt_m > apogeeM)) apogeeM = f.alt_m;
  }
  return {
    frameCount: frames.length,
    apogeeM,
    durationMs: frames.length ? frames[frames.length - 1].t_ms - frames[0].t_ms : undefined,
  };
}

export function summarizeRawLines(rawLines: string[]) {
  return summarize({ rawLines });
}

function recordFor(session: Recording, startedAt: number, name?: string, live = false): FlightRecord {
  const savedAt = Date.now();
  return {
    ...session,
    ...summarize(session),
    startedAt,
    savedAt,
    rawCount: session.rawLines.length,
    name: name ?? new Date(startedAt).toLocaleString(),
    id: live ? LIVE_ID : `flt_${savedAt}_${Math.random().toString(36).slice(2, 7)}`,
  };
}

function metadata(record: FlightRecord): FlightMeta {
  const { rawLines, frames, ...meta } = record;
  if (!frames && !meta.frameCount) return { ...meta, ...summarize({ rawLines }) };
  return meta;
}

// Archive and clear this session's checkpoint in a single transaction.
// Another tab or a new session may already have started recording.
export async function saveFlight(session: Recording, startedAt: number, name?: string): Promise<FlightMeta> {
  const record = recordFor(session, startedAt, name);
  await tx("readwrite", (store) => {
    const previous = store.get(LIVE_ID);
    previous.onsuccess = () => {
      if (previous.result?.startedAt === startedAt) store.delete(LIVE_ID);
    };
    return store.put(record);
  });
  return metadata(record);
}

export async function listFlights(): Promise<FlightMeta[]> {
  // Walk records individually to avoid retaining every recording in memory.
  const flights: FlightMeta[] = [];
  await tx("readonly", (store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.key !== LIVE_ID) flights.push(metadata(cursor.value));
      cursor.continue();
    };
    return request;
  });
  return flights.sort((a, b) => b.savedAt - a.savedAt);
}

export async function getFlight(id: string): Promise<FlightRecord | undefined> {
  return tx("readonly", (store) => store.get(id));
}

export async function checkpointLiveFlight(startedAt: number, session: Recording): Promise<void> {
  const record = recordFor(session, startedAt, undefined, true);
  await tx("readwrite", (store) => store.put(record));
}

export async function recoverLiveFlight(): Promise<FlightMeta | null> {
  let recovered: FlightMeta | null = null;
  await tx("readwrite", (store) => {
    const req = store.get(LIVE_ID);
    req.onsuccess = () => {
      const old: FlightRecord | undefined = req.result;
      if (!old?.rawLines.length) return;
      const record = recordFor(old, old.startedAt, "Recovered · " + new Date(old.startedAt).toLocaleString());
      store.put(record);
      store.delete(LIVE_ID);
      recovered = metadata(record);
    };
    return req;
  });
  return recovered;
}

export async function deleteFlight(id: string): Promise<void> {
  await tx("readwrite", (store) => store.delete(id) as unknown as IDBRequest<undefined>);
}
