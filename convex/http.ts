import { httpRouter } from "convex/server";
import { httpAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";

async function verifyHmac(secret: string, body: string, signature: string | null): Promise<boolean> {
  if (!signature) return false;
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
  return expected === signature;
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
    const secret = process.env.LENDLOOP_HMAC_SECRET ?? "";
    const sig = request.headers.get("X-LendLoop-Signature");
    const todayIso = new Date().toISOString().slice(0, 10);
    if (!(await verifyHmac(secret, `GET:/overdue-loans:${todayIso}`, sig))) {
      return new Response("Invalid signature", { status: 401 });
    }
    const loans = await ctx.runQuery(internal.http.getOverdueLoansInternal, { todayIso });
    return new Response(JSON.stringify({ loans }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/overdue-reminders",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.LENDLOOP_HMAC_SECRET ?? "";
    const rawBody = await request.text();
    const sig = request.headers.get("X-LendLoop-Signature");
    if (!(await verifyHmac(secret, rawBody, sig))) {
      return new Response("Invalid signature", { status: 401 });
    }
    const { requestId, idempotencyKey } = JSON.parse(rawBody);
    const result = await ctx.runMutation(internal.http.recordReminderInternal, {
      requestId,
      idempotencyKey,
    });
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

export default http;
