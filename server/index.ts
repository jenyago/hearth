/** Production and development entry point for the API (and the built web app). */
import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { z } from "zod";
import { createApp } from "./app.ts";
import { openDatabase } from "./db.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const env = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(8787),
    HOST: z.string().min(1).default("127.0.0.1"),
    DB_PATH: z.string().min(1).default("./data/hearth.db"),
    CORS_ORIGINS: z.string().default(""),
    TRUST_PROXY: z.enum(["0", "1"]).default("0"),
    STATIC_DIR: z.string().default("./dist"),
  })
  .parse(process.env);

const db = openDatabase(env.DB_PATH);
const app = createApp({
  db,
  staticDir: env.STATIC_DIR,
  trustProxy: env.TRUST_PROXY === "1",
  corsOrigins: env.CORS_ORIGINS.split(",")
    .map((o) => o.trim())
    .filter(Boolean),
});

const server = serve({ fetch: app.fetch, port: env.PORT, hostname: env.HOST }, (info) => {
  console.log(`Hearth listening on http://${env.HOST}:${info.port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
