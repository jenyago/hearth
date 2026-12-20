import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { renderHeadersFile, securityHeaders } from "../../shared/security.ts";
import { makeServer } from "../helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "hearth-static-"));
mkdirSync(join(dir, "assets"));
writeFileSync(join(dir, "index.html"), "<!doctype html><title>shell</title>");
writeFileSync(join(dir, "assets", "app.js"), "export {};");
writeFileSync(join(dir, "_headers"), "/*");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("security headers", () => {
  it.each([
    "/api/health",
    "/api/missing",
    "/",
    "/join/ABC",
    "/assets/app.js",
    "/nope.png",
  ])("are set on %s", async (path) => {
    const s = makeServer({ staticDir: dir });
    const res = await s.app.request(path);
    for (const [name, value] of Object.entries(securityHeaders())) {
      expect(res.headers.get(name), name).toBe(value);
    }
  });

  it("are set on refused and failed requests", async () => {
    const s = makeServer({ logError: () => undefined });
    const refused = await s.app.request("/api/circles/x");
    s.db.close();
    const failed = await s.app.request("/api/circles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ circleName: "A", memberName: "B", role: "parent" }),
    });
    expect([refused.status, failed.status]).toEqual([401, 500]);
    for (const res of [refused, failed]) {
      for (const [name, value] of Object.entries(securityHeaders())) {
        expect(res.headers.get(name), name).toBe(value);
      }
    }
  });

  it("use a strict content policy", () => {
    const headers = securityHeaders();
    const csp = headers["Content-Security-Policy"] ?? "";
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-");
    expect(headers["Strict-Transport-Security"]).toBe(
      "max-age=31536000; includeSubDomains; preload",
    );
    expect(headers["Permissions-Policy"]).toBe(
      "geolocation=(self), camera=(), microphone=(), payment=()",
    );
    expect(headers["X-Frame-Options"]).toBe("DENY");
  });

  it("match the static hosting file", () => {
    expect(readFileSync("public/_headers", "utf8")).toBe(renderHeadersFile());
  });

  it("allow a separate API origin when one is configured", () => {
    expect(renderHeadersFile("https://api.example.com")).toContain("https://api.example.com");
  });
});

describe("static hosting", () => {
  it("serves the shell for deep links and 404s missing files", async () => {
    const s = makeServer({ staticDir: dir });
    const join = await s.app.request("/join/ABCD");
    expect(join.status).toBe(200);
    expect(await join.text()).toContain("shell");
    expect(join.headers.get("cache-control")).toBe("no-cache");
    const asset = await s.app.request("/assets/app.js");
    expect(asset.headers.get("cache-control")).toContain("immutable");
    expect((await s.app.request("/nope.png")).status).toBe(404);
    expect((await s.app.request("/_headers")).status).toBe(404);
    expect((await s.app.request("/api/nope")).status).toBe(404);
  });

  it("never caches API responses", async () => {
    const res = await makeServer().app.request("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers CORS only for configured origins", async () => {
    const s = makeServer({ corsOrigins: ["https://app.example.com"] });
    const ask = (origin: string) => s.app.request("/api/health", { headers: { Origin: origin } });
    expect((await ask("https://app.example.com")).headers.get("access-control-allow-origin")).toBe(
      "https://app.example.com",
    );
    expect((await ask("https://evil.example")).headers.get("access-control-allow-origin")).toBeNull();
  });
});
