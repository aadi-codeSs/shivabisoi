import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { secureEqual } from "./provider";
import { CheckoutError, digest, isSlug } from "./store";

const COOKIE_NAME = "event_guest";
const noStore = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: noStore });
}

function failure(error: unknown) {
  if (error instanceof CheckoutError) {
    return json({ error: error.message, code: error.code, ...error.extra }, error.status);
  }
  // Do not log provider payloads, secrets, or guest data from thrown exceptions.
  return json({ error: "Could not complete the request. Please try again.", code: "try_later" }, 503);
}

export async function rawBody(request: NextRequest, limit = 64 * 1024) {
  if (Number(request.headers.get("content-length")) > limit) {
    throw new CheckoutError("invalid_request", "Request is too large.", 413);
  }
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new CheckoutError("invalid_request", "Request is too large.", 413);
      }
      parts.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(parts, bytes);
}

export function parseBody(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // Return the same public error for malformed JSON and invalid request shapes.
  }
  throw new CheckoutError("invalid_request", "Invalid request.", 400);
}

export async function readBody(request: NextRequest) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new CheckoutError("invalid_request", "Expected a JSON request.", 415);
  }
  return parseBody((await rawBody(request, 8 * 1024)).toString("utf8"));
}

export function stringField(value: unknown, message = "Invalid request.") {
  if (typeof value !== "string" || !/^[a-z\d:_-]{1,160}$/i.test(value)) {
    throw new CheckoutError("invalid_request", message, 400);
  }
  return value;
}

export function slugField(value: unknown) {
  if (!isSlug(value)) throw new CheckoutError("invalid_request", "Invalid event.", 400);
  return value;
}

function requireSameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    throw new CheckoutError("invalid_request", "Invalid request origin.", 403);
  }
  const configuredSite = process.env.SITE_URL;
  const siteOrigin = configuredSite ? new URL(configuredSite).origin : request.nextUrl.origin;
  const localRequest = process.env.NODE_ENV !== "production" && origin === request.nextUrl.origin;
  if (origin && origin !== siteOrigin && !localRequest) {
    throw new CheckoutError("invalid_request", "Invalid request origin.", 403);
  }
}

export function clientRoute(handler: (request: NextRequest, sessionDigest: string) => Promise<unknown>) {
  return async (request: NextRequest) => {
    const fromCookie = request.cookies.get(COOKIE_NAME)?.value;
    const existing = fromCookie && /^[a-f\d]{64}$/.test(fromCookie);
    const session = existing ? fromCookie : randomBytes(32).toString("hex");
    let response: NextResponse;
    try {
      requireSameOrigin(request);
      response = json(await handler(request, digest(session)));
    } catch (error) {
      response = failure(error);
    }
    if (!existing && response.status !== 403) {
      response.cookies.set(COOKIE_NAME, session, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production" || request.nextUrl.protocol === "https:",
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 180,
      });
    }
    return response;
  };
}

export function serverRoute(handler: (request: NextRequest) => Promise<unknown>) {
  return async (request: NextRequest) => {
    try {
      return json(await handler(request));
    } catch (error) {
      return failure(error);
    }
  };
}

export function requireCron(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !secureEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    throw new CheckoutError("unauthorized", "Unauthorized.", 401);
  }
}
