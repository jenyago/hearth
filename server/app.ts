/** HTTP layer: security headers, limits, auth, validation, routes, static files. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import {
  checkInReplySchema,
  checkInRequestSchema,
  createCircleSchema,
  createInviteSchema,
  createPlaceSchema,
  locationSchema,
  previewInviteSchema,
  redeemInviteSchema,
  renameCircleSchema,
  sharingSchema,
  updateMemberSchema,
  updatePlaceSchema,
} from "../shared/schemas.ts";
import { securityHeaders } from "../shared/security.ts";
import type { Database } from "./db.ts";
import { ApiError } from "./errors.ts";
import { createLimiter, DEFAULT_LIMITS, type Limit, type RateLimits } from "./ratelimit.ts";
import type { MemberRow } from "./rows.ts";
import { createService } from "./service.ts";

export interface AppOptions {
  readonly db: Database;
  readonly now?: () => number;
  readonly limits?: RateLimits;
  readonly corsOrigins?: readonly string[];
  readonly trustProxy?: boolean;
  readonly staticDir?: string;
  readonly logError?: (error: unknown) => void;
}

type Env = { Variables: { me: MemberRow } };

async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  if (!c.req.header("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new ApiError(400, "invalid_request", "Send a JSON body.");
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ApiError(400, "invalid_json", "The request body is not valid JSON.");
    }
    throw error;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".") || "body");
    throw new ApiError(400, "invalid_request", `Invalid value for: ${[...new Set(fields)].join(", ")}.`);
  }
  return parsed.data;
}

const intQuery = z.coerce.number().int().min(0).optional().catch(undefined);

export function createApp(options: AppOptions): Hono<Env> {
  const now = options.now ?? Date.now;
  const limits = options.limits ?? DEFAULT_LIMITS;
  const limiter = createLimiter(now);
  const service = createService(options.db, now);
  const app = new Hono<Env>();

  function clientAddress(c: Context): string {
    if (options.trustProxy) {
      // The right-most entry is the one appended by our own proxy.
      const forwarded = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
      if (forwarded) return forwarded;
    }
    // There is no socket when the app is driven directly, as in tests.
    return c.env && "incoming" in c.env ? (getConnInfo(c).remote.address ?? "unknown") : "local";
  }

  function throttle(c: Context, key: string, limit: Limit): void {
    const wait = limiter(key, limit);
    if (!wait) return;
    c.header("Retry-After", String(wait));
    throw new ApiError(429, "rate_limited", "Too many requests. Try again shortly.");
  }

  const perAddress = (name: "create" | "invite") =>
    createMiddleware<Env>(async (c, next) => {
      throttle(c, `${name}:${clientAddress(c)}`, limits[name]);
      await next();
    });

  app.use("*", async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(securityHeaders())) c.res.headers.set(name, value);
  });

  const origins = options.corsOrigins ?? [];
  if (origins.length > 0) {
    app.use(
      "/api/*",
      cors({
        origin: [...origins],
        allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
        allowHeaders: ["Authorization", "Content-Type"],
        exposeHeaders: ["Retry-After"],
        maxAge: 600,
      }),
    );
  }

  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    throttle(c, `ip:${clientAddress(c)}`, limits.ip);
    await next();
  });
  app.use(
    "/api/*",
    bodyLimit({
      maxSize: 16 * 1024,
      onError: () => {
        throw new ApiError(413, "too_large", "Request body is too large.");
      },
    }),
  );

  app.get("/api/health", (c) => c.json({ status: "ok", time: now() }));

  app.post("/api/circles", perAddress("create"), async (c) =>
    c.json(service.createCircle(await body(c, createCircleSchema)), 201),
  );
  app.post("/api/invites/preview", perAddress("invite"), async (c) =>
    c.json(service.previewInvite((await body(c, previewInviteSchema)).code)),
  );
  app.post("/api/invites/redeem", perAddress("invite"), async (c) =>
    c.json(service.redeemInvite(await body(c, redeemInviteSchema)), 201),
  );

  const auth = createMiddleware<Env>(async (c, next) => {
    const token = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(c.req.header("authorization") ?? "")?.[1];
    const me = token ? service.authenticate(token) : undefined;
    if (!me) throw new ApiError(401, "unauthorized", "Sign in to this circle again.");
    // Another circle answers exactly like a circle that does not exist.
    if (c.req.param("circleId") !== me.circle_id) {
      throw new ApiError(404, "not_found", "Circle not found.");
    }
    throttle(c, `member:${me.id}`, limits.member);
    c.set("me", me);
    await next();
  });

  const circle = new Hono<Env>();
  circle.use("*", auth);
  const done = { ok: true } as const;

  circle.get("/", (c) => {
    const me = c.get("me");
    const since = intQuery.parse(c.req.query("since"));
    const version = service.version(me.circle_id);
    if (since === version) return c.json({ version, unchanged: true as const });
    return c.json(service.snapshot(me));
  });
  circle.patch("/", async (c) => {
    service.renameCircle(c.get("me"), (await body(c, renameCircleSchema)).name);
    return c.json(done);
  });
  circle.get("/events", (c) => {
    const limit = Math.min(100, Math.max(1, intQuery.parse(c.req.query("limit")) ?? 50));
    const before = intQuery.parse(c.req.query("before"));
    return c.json({ events: service.events(c.get("me"), limit, before) });
  });

  circle.get("/invites", (c) => c.json({ invites: service.invites(c.get("me")) }));
  circle.post("/invites", async (c) =>
    c.json(service.createInvite(c.get("me"), await body(c, createInviteSchema)), 201),
  );
  circle.delete("/invites/:inviteId", (c) => {
    service.revokeInvite(c.get("me"), c.req.param("inviteId"));
    return c.json(done);
  });

  circle.get("/members", (c) => c.json({ members: service.members(c.get("me")) }));
  circle.patch("/members/:memberId", async (c) => {
    const patch = await body(c, updateMemberSchema);
    service.updateMember(c.get("me"), c.req.param("memberId"), patch);
    return c.json(done);
  });
  circle.delete("/members/:memberId", (c) => {
    service.removeMember(c.get("me"), c.req.param("memberId"));
    return c.json(done);
  });

  // Location and sharing have no member id: you can only write your own.
  circle.put("/location", async (c) => {
    service.updateLocation(c.get("me"), await body(c, locationSchema));
    return c.json(done);
  });
  circle.put("/sharing", async (c) => {
    service.setSharing(c.get("me"), (await body(c, sharingSchema)).sharing);
    return c.json(done);
  });

  circle.post("/places", async (c) =>
    c.json(service.createPlace(c.get("me"), await body(c, createPlaceSchema)), 201),
  );
  circle.patch("/places/:placeId", async (c) => {
    const patch = await body(c, updatePlaceSchema);
    service.updatePlace(c.get("me"), c.req.param("placeId"), patch);
    return c.json(done);
  });
  circle.delete("/places/:placeId", (c) => {
    service.removePlace(c.get("me"), c.req.param("placeId"));
    return c.json(done);
  });

  circle.post("/checkins", async (c) => {
    service.askCheckIn(c.get("me"), (await body(c, checkInRequestSchema)).memberId);
    return c.json(done, 201);
  });
  circle.post("/checkins/:checkInId/reply", async (c) => {
    const { note } = await body(c, checkInReplySchema);
    service.replyCheckIn(c.get("me"), c.req.param("checkInId"), note);
    return c.json(done);
  });
  circle.post("/ping", (c) => {
    service.ping(c.get("me"));
    return c.json(done);
  });

  app.route("/api/circles/:circleId", circle);

  app.all("/api/*", (c) => c.json({ error: { code: "not_found", message: "Not found." } }, 404));

  if (options.staticDir && existsSync(join(options.staticDir, "index.html"))) {
    const root = options.staticDir;
    const index = join(root, "index.html");
    app.use("*", async (c, next) => {
      await next();
      const immutable = c.req.path.startsWith("/assets/") && c.res.ok;
      c.res.headers.set(
        "Cache-Control",
        immutable ? "public, max-age=31536000, immutable" : "no-cache",
      );
    });
    app.get("/_headers", (c) => c.notFound());
    app.use("*", serveStatic({ root }));
    // SPA fallback for deep links such as /join/<code>; missing files stay 404.
    app.get("*", (c) => (/\.[a-z0-9]+$/i.test(c.req.path) ? c.notFound() : c.html(readFileSync(index, "utf8"))));
  }

  app.notFound((c) => c.json({ error: { code: "not_found", message: "Not found." } }, 404));
  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json({ error: { code: error.code, message: error.message } }, error.status);
    }
    (options.logError ?? console.error)(error);
    return c.json({ error: { code: "internal", message: "Something went wrong." } }, 500);
  });

  return app;
}
