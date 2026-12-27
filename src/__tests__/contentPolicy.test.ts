import { describe, expect, it } from "vitest";
import tauriConfig from "../../src-tauri/tauri.conf.json";

const sources = import.meta.glob("../**/*.{ts,tsx,css}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const appSources = Object.entries(sources).filter(([path]) => !path.includes("__tests__") && !path.startsWith("./"));

describe("desktop content policy", () => {
  const csp = tauriConfig.app.security.csp as Record<string, string>;

  it("only runs scripts shipped with the app", () => {
    expect(csp["default-src"]).toBe("'self'");
    expect(csp["script-src"]).toBe("'self'");
    expect(csp["object-src"]).toBe("'none'");
    expect(csp["frame-src"]).toBe("'none'");
  });

  it("does not load fonts or styles from the internet", () => {
    expect(appSources.length).toBeGreaterThan(20);
    for (const [path, text] of appSources) {
      expect(text, path).not.toMatch(/fonts\.(googleapis|gstatic)\.com|@import\s+(url\()?["']?https?:/);
    }
  });

  it("has no inline click handlers, which the policy would block", () => {
    for (const [path, text] of appSources) expect(text, path).not.toMatch(/\sonclick="/);
  });
});
