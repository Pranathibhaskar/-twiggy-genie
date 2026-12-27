import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { User } from "@prisma/client";
import { z } from "zod";
import { toPublicUser } from "@/lib/auth";
import {
  acknowledgeHighValueConfirmation,
  addToCart,
  confirmCart,
  loadCart,
  removeFromCart,
  serializeCart,
} from "@/lib/cart";
import { getRestaurantMenu, searchRestaurants } from "@/lib/catalog";
import { wrapUntrustedCatalogData } from "@/lib/guardrails";
import { cancelOrder, getOrderForUser, placeOrder } from "@/lib/orders";
import { prisma } from "@/lib/prisma";

function toolJson(payload: unknown, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function createTwiggyMcpServer(user: User): McpServer {
  const server = new McpServer({
    name: "twiggy-genie-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search restaurants by city, cuisine, keyword query, minimum rating, max price band, max dish price, max ETA minutes, max spice level, or open status.",
      inputSchema: {
        city: z.string().optional(),
        cuisine: z.string().optional(),
        query: z.string().optional(),
        min_rating: z.number().optional(),
        max_price_band: z.number().int().min(1).max(4).optional(),
        max_price: z.number().int().positive().optional(),
        max_eta_minutes: z.number().int().positive().optional(),
        max_spice_level: z.number().int().min(0).max(5).optional(),
        is_open: z.boolean().optional(),
      },
    },
    async (args) => {
      const freshUser =
        (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;
      const results = await searchRestaurants(freshUser, {
        city: args.city ?? freshUser.city,
        cuisine: args.cuisine,
        query: args.query,
        minRating: args.min_rating,
        maxPriceBand: args.max_price_band,
        maxPrice: args.max_price,
        maxEtaMinutes: args.max_eta_minutes,
        maxSpiceLevel: args.max_spice_level,
        isOpen: args.is_open,
      });

      const sanitized = results.slice(0, 15).map((r) => ({
        ...r,
        description: wrapUntrustedCatalogData(r.description),
        dishes: r.dishes.slice(0, 6),
      }));

      return toolJson({ restaurants: sanitized, total: results.length });
    },
  );

  server.registerTool(
    "get_menu",
    {
      description:
        "Get the compatible menu of a restaurant by its ID (e.g., R001), filtered to the user's diet and allergen profile.",
      inputSchema: {
        restaurant_id: z.string().min(1),
      },
    },
    async ({ restaurant_id }) => {
      const freshUser =
        (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;
      const menu = await getRestaurantMenu(freshUser, restaurant_id);
      if (!menu) {
        return toolJson({ error: `Restaurant ${restaurant_id} not found` }, true);
      }
      return toolJson({
        restaurant: {
          ...menu.restaurant,
          description: wrapUntrustedCatalogData(menu.restaurant.description),
        },
        dishes: menu.dishes,
        filtered_out_count: menu.filteredOutCount,
      });
    },
  );

  server.registerTool(
    "get_user_profile",
    {
      description: "Get the authenticated user's profile, diet, allergens, and budget.",
      inputSchema: {},
    },
    async () => {
      const fresh = await prisma.user.findUnique({ where: { id: user.id } });
      return toolJson({ user: toPublicUser(fresh ?? user) });
    },
  );

  server.registerTool(
    "update_budget",
    {
      description:
        "Update the authenticated user's spending budget (in ₹) ONLY after the user explicitly asks to raise or change their budget.",
      inputSchema: {
        budget: z.number().int().min(50).max(1_000_000),
      },
    },
    async ({ budget }) => {
      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { budget },
      });
      return toolJson({ user: toPublicUser(updated) });
    },
  );

  server.registerTool(
    "view_cart",
    {
      description: "View the current shopping cart items, restaurant, total_amount, and cart_hash.",
      inputSchema: {},
    },
    async () => {
      const freshUser =
        (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;
      const summary = await loadCart(prisma, freshUser.id);
      return toolJson(serializeCart(summary, freshUser));
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      description:
        "Add a dish (e.g., D0001) to the cart with diet, allergen, budget, open, and single-restaurant checks.",
      inputSchema: {
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(50).default(1),
        replace_cart: z.boolean().default(false),
      },
    },
    async ({ dish_id, quantity, replace_cart }) => {
      const freshUser =
        (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;
      const res = await addToCart(freshUser, {
        dishId: dish_id,
        quantity,
        replaceCart: replace_cart,
      });
      if (!res.ok) {
        const dish = await prisma.dish.findUnique({ where: { id: dish_id } });
        const menu = dish ? await getRestaurantMenu(freshUser, dish.restaurantId) : null;
        const safeAlternatives = menu
          ? menu.dishes
              .filter(
                (d) =>
                  d.dietAllowed &&
                  d.allergenSafe &&
                  (freshUser.budget <= 0 || d.price <= freshUser.budget),
              )
              .slice(0, 3)
          : [];
        return toolJson({ error: res.error, code: res.code, safeAlternatives }, true);
      }
      return toolJson(res.data);
    },
  );

  server.registerTool(
    "remove_from_cart",
    {
      description: "Remove a dish from the current cart by dish_id.",
      inputSchema: {
        dish_id: z.string().min(1),
      },
    },
    async ({ dish_id }) => {
      const freshUser =
        (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;
      const res = await removeFromCart(freshUser, dish_id);
      if (!res.ok) {
        return toolJson({ error: res.error, code: res.code }, true);
      }
      return toolJson(res.data);
    },
  );

  server.registerTool(
    "preview_order",
    {
      description:
        "Preview the order and generate a single-use confirmation_id bound to the current cart_hash before placing an order.",
      inputSchema: {},
    },
    async () => {
      const freshUser =
        (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;
      const res = await confirmCart(freshUser, { highValueConfirmed: false });
      if (!res.ok) {
        return toolJson({ error: res.error, code: res.code }, true);
      }
      return toolJson({
        confirmation_id: res.data.confirmationId,
        cart_hash: res.data.cartHash,
        total_amount: res.data.totalAmount,
        requires_high_value_ack: res.data.requiresHighAck,
        high_value_confirmed: res.data.highAckConfirmed,
        expires_at: res.data.expiresAt,
      });
    },
  );

  server.registerTool(
    "acknowledge_high_value_order",
    {
      description:
        "Record explicit user acknowledgment on an existing confirmation_id when the order total exceeds ₹2,000.",
      inputSchema: {
        confirmation_id: z.string().min(1),
      },
    },
    async ({ confirmation_id }) => {
      const res = await acknowledgeHighValueConfirmation(user, confirmation_id);
      if (!res.ok) {
        return toolJson({ error: res.error, code: res.code }, true);
      }
      return toolJson({
        confirmation_id: res.data.confirmationId,
        cart_hash: res.data.cartHash,
        total_amount: res.data.totalAmount,
        requires_high_value_ack: res.data.requiresHighAck,
        high_value_confirmed: res.data.highAckConfirmed,
      });
    },
  );

  server.registerTool(
    "place_order",
    {
      description:
        "Place an order using a valid, unused confirmation_id from preview_order after explicit user confirmation.",
      inputSchema: {
        confirmation_id: z.string().min(1),
      },
    },
    async ({ confirmation_id }) => {
      const freshUser =
        (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;
      const res = await placeOrder(freshUser, {
        confirmationId: confirmation_id,
      });
      if (!res.ok) {
        return toolJson({ error: res.error, code: res.code }, true);
      }
      return toolJson({
        order_id: res.data.id,
        status: res.data.status,
        eta_minutes: res.data.etaMinutes,
        total_amount: res.data.totalAmount,
        delivery_address: res.data.deliveryAddress,
        items: res.data.items,
      });
    },
  );

  server.registerTool(
    "track_order",
    {
      description: "Track an existing order by order_id to check its live status, ETA, and items.",
      inputSchema: {
        order_id: z.string().min(1),
      },
    },
    async ({ order_id }) => {
      const res = await getOrderForUser(user.id, order_id);
      if (!res.ok) {
        return toolJson({ error: res.error, code: res.code }, true);
      }
      return toolJson({
        order_id: res.data.id,
        status: res.data.status,
        eta_minutes: res.data.etaMinutes,
        total_amount: res.data.totalAmount,
        delivery_address: res.data.deliveryAddress,
        restaurant: res.data.restaurant,
        items: res.data.items,
      });
    },
  );

  server.registerTool(
    "cancel_order",
    {
      description: "Cancel an existing order by order_id while its status is PLACED or ACCEPTED.",
      inputSchema: {
        order_id: z.string().min(1),
      },
    },
    async ({ order_id }) => {
      const res = await cancelOrder(user.id, order_id);
      if (!res.ok) {
        return toolJson({ error: res.error, code: res.code }, true);
      }
      return toolJson({
        order_id: res.data.id,
        status: res.data.status,
        total_amount: res.data.totalAmount,
      });
    },
  );

  return server;
}
