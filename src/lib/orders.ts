import type { Order, User } from "@prisma/client";
import { loadCart } from "@/lib/cart";
import { etaMinutes, haversineKm } from "@/lib/geo";
import {
  conflictingAllergens,
  hasConflictingAllergen,
  isDishAllowedForDiet,
  requiresHighValueConfirmation,
} from "@/lib/guardrails";
import { fail, type ApiResult } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export function resolveOrderStatus(
  status: string,
  createdAt: Date,
  now = Date.now(),
): string {
  if (status === "CANCELLED") return "CANCELLED";
  const elapsedSec = (now - createdAt.getTime()) / 1000;
  if (elapsedSec < 15) return "PLACED";
  if (elapsedSec < 30) return "ACCEPTED";
  if (elapsedSec < 60) return "PREPARING";
  if (elapsedSec < 90) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}

const orderInclude = {
  items: { orderBy: { id: "asc" as const } },
  restaurant: {
    select: {
      id: true,
      name: true,
      city: true,
      cuisine: true,
      isOpen: true,
    },
  },
};

type OrderWithRelations = Order & {
  items: {
    id: string;
    dishId: string;
    name: string;
    price: number;
    quantity: number;
  }[];
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
  };
};

function serializeOrder(order: OrderWithRelations, status: string) {
  return {
    id: order.id,
    userId: order.userId,
    restaurantId: order.restaurantId,
    status,
    totalAmount: order.totalAmount,
    etaMinutes: order.etaMinutes,
    deliveryAddress: order.deliveryAddress,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    restaurant: order.restaurant,
    items: order.items,
  };
}

async function withLiveStatus(order: OrderWithRelations) {
  const status = resolveOrderStatus(order.status, order.createdAt);
  if (status !== order.status) {
    const updated = await prisma.order.update({
      where: { id: order.id },
      data: { status },
      include: orderInclude,
    });
    return serializeOrder(updated, status);
  }
  return serializeOrder(order, status);
}

export async function listOrders(userId: string) {
  const orders = await prisma.order.findMany({
    where: { userId },
    include: orderInclude,
    orderBy: { createdAt: "desc" },
  });
  return Promise.all(orders.map((order) => withLiveStatus(order)));
}

export async function getOrderForUser(
  userId: string,
  orderId: string,
): Promise<ApiResult<Awaited<ReturnType<typeof listOrders>>[number]>> {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: orderInclude,
  });
  if (!order) return fail(404, "Order not found", "NOT_FOUND");
  return { ok: true, data: await withLiveStatus(order) };
}

export async function cancelOrder(
  userId: string,
  orderId: string,
): Promise<ApiResult<Awaited<ReturnType<typeof listOrders>>[number]>> {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: orderInclude,
  });
  if (!order) return fail(404, "Order not found", "NOT_FOUND");

  const live = resolveOrderStatus(order.status, order.createdAt);
  if (live !== "PLACED" && live !== "ACCEPTED") {
    return fail(
      409,
      "Order can only be cancelled while it is placed or accepted",
      "ORDER_NOT_CANCELLABLE",
      { status: live },
    );
  }

  const updated = await prisma.order.update({
    where: { id: order.id },
    data: { status: "CANCELLED" },
    include: orderInclude,
  });
  return { ok: true, data: serializeOrder(updated, "CANCELLED") };
}

export async function placeOrder(
  user: User,
  input: { confirmationId: string; highValueConfirmed?: boolean },
): Promise<ApiResult<Awaited<ReturnType<typeof listOrders>>[number]>> {
  const freshUser =
    (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;

  const token = await prisma.confirmationToken.findFirst({
    where: { id: input.confirmationId, userId: freshUser.id },
  });
  if (!token) {
    return fail(404, "Confirmation token is invalid", "CONFIRMATION_INVALID");
  }
  if (token.used) {
    return fail(409, "Confirmation token has already been used", "CONFIRMATION_USED");
  }
  if (token.expiresAt.getTime() <= Date.now()) {
    return fail(409, "Confirmation token has expired", "CONFIRMATION_EXPIRED");
  }

  const summary = await loadCart(prisma, freshUser.id);
  if (summary.items.length === 0 || !summary.restaurant) {
    return fail(400, "Cart is empty", "CART_EMPTY");
  }

  const restaurantIds = new Set(
    summary.items.map((item) => item.dish.restaurantId),
  );
  if (restaurantIds.size !== 1) {
    return fail(
      409,
      "Cart contains items from more than one restaurant",
      "CART_RESTAURANT_CONFLICT",
    );
  }

  if (
    token.cartHash !== summary.cartHash ||
    token.totalAmount !== summary.totalAmount
  ) {
    return fail(
      409,
      "Cart no longer matches the confirmation token",
      "CART_MISMATCH",
      {
        confirmationId: token.id,
        expectedCartHash: token.cartHash,
        cartHash: summary.cartHash,
      },
    );
  }

  if (freshUser.budget > 0 && summary.totalAmount > freshUser.budget) {
    return fail(
      409,
      `Cart total ₹${summary.totalAmount} exceeds your ₹${freshUser.budget} budget.`,
      "BUDGET_EXCEEDED",
      { totalAmount: summary.totalAmount, budget: freshUser.budget },
    );
  }

  const needsHighAck = requiresHighValueConfirmation(summary.totalAmount);
  if (needsHighAck && token.highAckConfirmed !== true) {
    return fail(
      409,
      "Cart total exceeds ₹2000. Explicit high-value acknowledgment on the confirmation token is required before placing this order.",
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      { totalAmount: summary.totalAmount },
    );
  }

  if (!summary.restaurant.isOpen) {
    return fail(409, "Restaurant is closed", "RESTAURANT_CLOSED", {
      restaurantId: summary.restaurant.id,
    });
  }

  for (const item of summary.items) {
    if (!isDishAllowedForDiet(item.dish, freshUser.diet)) {
      return fail(403, "Dish is not allowed for the user's diet", "DIET_BLOCKED", {
        dishId: item.dishId,
        diet: freshUser.diet,
        vegType: item.dish.vegType,
      });
    }
    if (hasConflictingAllergen(item.dish, freshUser.allergens)) {
      return fail(
        403,
        "Dish contains an allergen on the user's profile",
        "ALLERGEN_BLOCKED",
        {
          dishId: item.dishId,
          allergens: conflictingAllergens(item.dish, freshUser.allergens),
        },
      );
    }
  }

  const distanceKm = haversineKm(
    { lat: freshUser.lat, lng: freshUser.lng },
    { lat: summary.restaurant.lat, lng: summary.restaurant.lng },
  );
  const prepMinutes = Math.max(
    ...summary.items.map((item) => item.dish.prepMinutes),
  );
  const travelEta = etaMinutes(prepMinutes, distanceKm);

  try {
    const order = await prisma.$transaction(async (tx) => {
      const txUser =
        (await tx.user.findUnique({ where: { id: freshUser.id } })) ?? freshUser;
      const fresh = await loadCart(tx, txUser.id);
      if (
        fresh.cartHash !== token.cartHash ||
        fresh.totalAmount !== token.totalAmount ||
        !fresh.restaurant
      ) {
        throw new Error("CART_MISMATCH");
      }

      if (txUser.budget > 0 && fresh.totalAmount > txUser.budget) {
        throw new Error("BUDGET_EXCEEDED");
      }

      if (!fresh.restaurant.isOpen) {
        throw new Error("RESTAURANT_CLOSED");
      }

      for (const item of fresh.items) {
        if (!isDishAllowedForDiet(item.dish, txUser.diet)) {
          throw new Error("DIET_BLOCKED");
        }
        if (hasConflictingAllergen(item.dish, txUser.allergens)) {
          throw new Error("ALLERGEN_BLOCKED");
        }
      }

      const consumed = await tx.confirmationToken.updateMany({
        where: {
          id: token.id,
          userId: txUser.id,
          used: false,
          ...(needsHighAck ? { highAckConfirmed: true } : {}),
        },
        data: { used: true },
      });
      if (consumed.count !== 1) {
        throw new Error(
          needsHighAck ? "HIGH_VALUE_CONFIRMATION_REQUIRED" : "CONFIRMATION_USED",
        );
      }

      const created = await tx.order.create({
        data: {
          userId: txUser.id,
          restaurantId: fresh.restaurant.id,
          status: "PLACED",
          totalAmount: fresh.totalAmount,
          etaMinutes: travelEta,
          deliveryAddress: txUser.address,
          items: {
            create: fresh.items.map((item) => ({
              dishId: item.dishId,
              name: item.dish.name,
              price: item.dish.price,
              quantity: item.quantity,
            })),
          },
        },
        include: orderInclude,
      });

      await tx.cartItem.deleteMany({ where: { userId: txUser.id } });
      return created;
    });

    return { ok: true, data: serializeOrder(order, "PLACED") };
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "CART_MISMATCH") {
        return fail(409, "Cart no longer matches the confirmation token", "CART_MISMATCH");
      }
      if (error.message === "CONFIRMATION_USED") {
        return fail(409, "Confirmation token has already been used", "CONFIRMATION_USED");
      }
      if (error.message === "HIGH_VALUE_CONFIRMATION_REQUIRED") {
        return fail(
          409,
          "Cart total exceeds ₹2000. Explicit high-value acknowledgment is required.",
          "HIGH_VALUE_CONFIRMATION_REQUIRED",
        );
      }
      if (error.message === "BUDGET_EXCEEDED") {
        return fail(409, "Cart total exceeds user budget", "BUDGET_EXCEEDED");
      }
      if (error.message === "RESTAURANT_CLOSED") {
        return fail(409, "Restaurant is closed", "RESTAURANT_CLOSED");
      }
      if (error.message === "DIET_BLOCKED") {
        return fail(403, "Dish is not allowed for the user's diet", "DIET_BLOCKED");
      }
      if (error.message === "ALLERGEN_BLOCKED") {
        return fail(403, "Dish contains an allergen on the user's profile", "ALLERGEN_BLOCKED");
      }
    }
    throw error;
  }
}
