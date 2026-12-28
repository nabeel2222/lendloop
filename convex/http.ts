import { httpRouter } from "convex/server";
import { httpAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { v } from "convex/values";

function timingSafeEqualHex(a: string, b: string): boolean {
  const normalizedA = a.trim().toLowerCase();
  const normalizedB = b.trim().toLowerCase();
  if (normalizedA.length !== normalizedB.length) return false;

  let diff = 0;
  for (let i = 0; i < normalizedA.length; i++) {
    diff |= normalizedA.charCodeAt(i) ^ normalizedB.charCodeAt(i);
  }
  return diff === 0;
}

function getWebhookSecret(): string | null {
  const secret = process.env.LENDLOOP_HMAC_SECRET?.trim();
  return secret ? secret : null;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function verifyHmac(secret: string, body: string, signature: string | null): Promise<boolean> {
  if (!secret || !signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  const expected = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return timingSafeEqualHex(expected, signature);
}

export const getOverdueLoansInternal = internalQuery({
  args: { todayIso: v.string() },
  handler: async (ctx, args) => {
    const approved = await ctx.db
      .query("borrowRequests")
      .withIndex("by_status", (q) => q.eq("status", "approved"))
      .collect();
    return approved
      .filter((r) => r.endDate < args.todayIso)
      .map((r) => ({
        requestId: r._id,
        endDate: r.endDate,
        lastReminderKey: r.lastReminderKey ?? null,
      }));
  },
});

export const recordReminderInternal = internalMutation({
  args: { requestId: v.id("borrowRequests"), idempotencyKey: v.string() },
  handler: async (ctx, args) => {
    const req = await ctx.db.get(args.requestId);
    if (!req) return { skipped: true, reason: "not_found" };
    if (req.lastReminderKey === args.idempotencyKey) {
      return { skipped: true, reason: "duplicate_key" };
    }
    await ctx.db.patch(args.requestId, {
      lastReminderAt: Date.now(),
      lastReminderKey: args.idempotencyKey,
    });
    return { skipped: false };
  },
});

const http = httpRouter();

http.route({
  path: "/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const secret = getWebhookSecret();
    if (!secret) {
      return jsonResponse({ error: "Webhook secret is not configured" }, 503);
    }

    const sig = request.headers.get("X-LendLoop-Signature");
    const todayIso = new Date().toISOString().slice(0, 10);
    if (!(await verifyHmac(secret, `GET:/overdue-loans:${todayIso}`, sig))) {
      return jsonResponse({ error: "Invalid signature" }, 401);
    }
    const loans = await ctx.runQuery(internal.http.getOverdueLoansInternal, { todayIso });
    return jsonResponse({ loans }, 200);
  }),
});

http.route({
  path: "/overdue-reminders",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = getWebhookSecret();
    if (!secret) {
      return jsonResponse({ error: "Webhook secret is not configured" }, 503);
    }

    const rawBody = await request.text();
    const sig = request.headers.get("X-LendLoop-Signature");
    if (!(await verifyHmac(secret, rawBody, sig))) {
      return jsonResponse({ error: "Invalid signature" }, 401);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }

    if (!parsed || typeof parsed !== "object") {
      return jsonResponse({ error: "Payload must be a JSON object" }, 400);
    }

    const { requestId, idempotencyKey } = parsed as Record<string, unknown>;
    if (
      typeof requestId !== "string" ||
      requestId.trim().length === 0 ||
      typeof idempotencyKey !== "string" ||
      idempotencyKey.trim().length === 0
    ) {
      return jsonResponse(
        { error: "requestId and idempotencyKey must be non-empty strings" },
        400
      );
    }

    const result = await ctx.runMutation(internal.http.recordReminderInternal, {
      requestId: requestId as Id<"borrowRequests">,
      idempotencyKey,
    });
    return jsonResponse(result, 200);
  }),
});

export default http;
