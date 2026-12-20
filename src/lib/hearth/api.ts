/** Typed HTTP client. Every response is validated before the app uses it. */
import type { z } from "zod";
import { errorSchema } from "@shared/schemas";

const BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
const TIMEOUT_MS = 10_000;

/** The server could not be reached; the request is worth retrying. */
export class NetworkError extends Error {
  constructor(cause?: unknown) {
    super("Can’t reach Hearth. Check your connection.", { cause });
    this.name = "NetworkError";
  }
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }

  get retryable(): boolean {
    // A ping cooldown is a refusal of that ping, not a reason to hold the queue.
    if (this.code === "ping_cooldown") return false;
    return this.status === 429 || this.status >= 500;
  }
}

export interface ApiRequest {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  token?: string;
}

async function send({ method, path, body, token }: ApiRequest): Promise<unknown> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  let response: Response;
  try {
    response = await fetch(`${BASE}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new NetworkError(error);
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch (error) {
    // A proxy or static host answered instead of the API.
    if (response.ok) throw new NetworkError(error);
    data = null;
  }
  if (!response.ok) {
    const parsed = errorSchema.safeParse(data);
    throw new HttpError(
      response.status,
      parsed.success ? parsed.data.error.code : "http_error",
      parsed.success ? parsed.data.error.message : "The server could not handle that.",
    );
  }
  return data;
}

export async function request<T>(req: ApiRequest, schema: z.ZodType<T>): Promise<T> {
  const data = await send(req);
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new HttpError(502, "bad_response", "The server sent an odd reply.");
  return parsed.data;
}

export async function command(req: ApiRequest): Promise<void> {
  await send(req);
}
