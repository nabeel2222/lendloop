import { v } from "convex/values";
import { internalAction, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";

async function signHmac(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const notifyN8nWebhook = internalAction({
  args: {
    requestId: v.id("borrowRequests"),
    event: v.string(),
    status: v.string(),
    toolName: v.string(),
  },
  handler: async (_ctx, args) => {
    const url = process.env.N8N_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_HMAC_SECRET;
    if (!url || !secret) return;

    const body = JSON.stringify({
      requestId: args.requestId,
      event: args.event,
      status: args.status,
      toolName: args.toolName,
      timestamp: Date.now(),
    });
    const signature = await signHmac(secret, body);

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-LendLoop-Signature": signature,
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`n8n webhook failed with status ${res.status}`);
    }
  },
});

export const createBorrowRequest = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");
    const borrower = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
      .unique();
    if (!borrower) throw new Error("User not found");

    const tool = await ctx.db.get(args.toolId);
    if (!tool || !tool.available) throw new Error("Tool unavailable");
    if (tool.ownerId === borrower._id) throw new Error("Cannot borrow your own tool");

    const requestId = await ctx.db.insert("borrowRequests", {
      toolId: tool._id,
      borrowerId: borrower._id,
      ownerId: tool.ownerId,
      startDate: args.startDate,
      endDate: args.endDate,
      status: "pending",
      createdAt: Date.now(),
    });

    await ctx.scheduler.runAfter(0, internal.requests.notifyN8nWebhook, {
      requestId,
      event: "request.created",
      status: "pending",
      toolName: tool.name,
    });

    return requestId;
  },
});

export const updateStatus = mutation({
  args: {
    requestId: v.id("borrowRequests"),
    status: v.union(v.literal("approved"), v.literal("declined"), v.literal("returned")),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");
    const actor = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
      .unique();
    if (!actor) throw new Error("User not found");

    const req = await ctx.db.get(args.requestId);
    if (!req) throw new Error("Request not found");
    if (actor.role !== "admin" && req.ownerId !== actor._id) {
      throw new Error("Forbidden: only tool owner or admin can update status");
    }

    await ctx.db.patch(args.requestId, { status: args.status });
    const tool = await ctx.db.get(req.toolId);
    if (tool) {
      if (args.status === "approved") await ctx.db.patch(tool._id, { available: false });
      if (args.status === "returned") await ctx.db.patch(tool._id, { available: true });
    }

    await ctx.scheduler.runAfter(0, internal.requests.notifyN8nWebhook, {
      requestId: args.requestId,
      event: "request.status_changed",
      status: args.status,
      toolName: tool?.name ?? "Tool",
    });
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
      .unique();
    if (!user) return { myRequests: [], incomingRequests: [], allLoans: [] };

    const myRequests = await ctx.db
      .query("borrowRequests")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", user._id))
      .collect();
    const incomingRequests = await ctx.db
      .query("borrowRequests")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .collect();
    const allLoans = user.role === "admin" ? await ctx.db.query("borrowRequests").collect() : [];

    return { myRequests, incomingRequests, allLoans };
  },
});
