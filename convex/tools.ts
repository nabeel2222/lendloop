import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

async function requireUser(ctx: any) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Unauthorized");
  const user = await ctx.db
    .query("users")
    .withIndex("by_clerkId", (q: any) => q.eq("clerkId", identity.subject))
    .unique();
  if (!user) throw new Error("User profile not initialized");
  return user;
}

/**
 * Public read-only list: strictly minimizes data (no owner details).
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db.query("tools").collect();
    return tools
      .filter((t) => t.available)
      .map((t) => ({
        _id: t._id,
        name: t.name,
        category: t.category,
      }));
  },
});

/**
 * Authenticated catalog: includes availability, condition, and trusted-lender badge.
 */
export const listAuthenticated = query({
  args: { category: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireUser(ctx);
    const all = args.category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", args.category!))
          .collect()
      : await ctx.db.query("tools").collect();

    return Promise.all(
      all.map(async (t) => {
        const owner = await ctx.db.get(t.ownerId);
        return {
          ...t,
          ownerName: owner?.name ?? "Neighbor",
          trustedLender: owner?.trustedLender ?? false,
        };
      })
    );
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    category: v.string(),
    condition: v.string(),
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    return ctx.db.insert("tools", {
      ownerId: user._id,
      name: args.name.trim(),
      category: args.category.trim(),
      condition: args.condition.trim(),
      description: args.description.trim(),
      available: true,
      createdAt: Date.now(),
    });
  },
});

export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const tool = await ctx.db.get(args.toolId);
    if (!tool) throw new Error("Tool not found");
    if (user.role !== "admin" && tool.ownerId !== user._id) {
      throw new Error("Forbidden: only the owner or an admin can delete this tool");
    }
    await ctx.db.delete(args.toolId);
  },
});

export const markTrustedLender = mutation({
  args: { targetUserId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, args) => {
    const actor = await requireUser(ctx);
    if (actor.role !== "admin") {
      throw new Error("Forbidden: admin role required");
    }
    await ctx.db.patch(args.targetUserId, { trustedLender: args.trusted });
  },
});
