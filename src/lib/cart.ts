import { Prisma, type PrismaClient, type User } from "@prisma/client";
import { haversineKm, roundKm } from "@/lib/geo";
import {
  computeCartHash,
  conflictingAllergens,
  hasConflictingAllergen,
  isDishAllowedForDiet,
  requiresHighValueConfirmation,
} from "@/lib/guardrails";
import { fail, type ApiResult } from "@/lib/http";
import { prisma } from "@/lib/prisma";

const cartInclude = {
  dish: { include: { restaurant: true } },
} satisfies Prisma.CartItemInclude;

export type CartItemWithDish = Prisma.CartItemGetPayload<{
  include: typeof cartInclude;
}>;

type DbClient = PrismaClient | Prisma.TransactionClient;

export type CartSummary = {
  items: CartItemWithDish[];
  totalAmount: number;
  cartHash: string;
  restaurant: CartItemWithDish["dish"]["restaurant"] | null;
};

export async function loadCart(
  db: DbClient,
  userId: string,
): Promise<CartSummary> {
  const items = await db.cartItem.findMany({
    where: { userId },
    include: cartInclude,
    orderBy: { createdAt: "asc" },
  });

  const totalAmount = items.reduce(
    (sum, item) => sum + item.dish.price * item.quantity,
    0,
  );
  const cartHash = computeCartHash(
    items.map((item) => ({
      dishId: item.dishId,
      quantity: item.quantity,
      price: item.dish.price,
    })),
  );
  const restaurantIds = new Set(items.map((item) => item.dish.restaurantId));
  const restaurant =
    restaurantIds.size === 1 && items[0] ? items[0].dish.restaurant : null;

  return { items, totalAmount, cartHash, restaurant };
}

export function serializeCart(summary: CartSummary, user: User) {
  const distanceKm = summary.restaurant
    ? roundKm(
        haversineKm(
          { lat: user.lat, lng: user.lng },
          { lat: summary.restaurant.lat, lng: summary.restaurant.lng },
        ),
      )
    : null;

  return {
    restaurant: summary.restaurant
      ? {
          id: summary.restaurant.id,
          name: summary.restaurant.name,
          city: summary.restaurant.city,
          isOpen: summary.restaurant.isOpen,
          lat: summary.restaurant.lat,
          lng: summary.restaurant.lng,
        }
      : null,
    items: summary.items.map((item) => ({
      id: item.id,
      dishId: item.dishId,
      quantity: item.quantity,
      lineTotal: item.dish.price * item.quantity,
      dish: {
        id: item.dish.id,
        name: item.dish.name,
        price: item.dish.price,
        vegType: item.dish.vegType,
        jainFriendly: item.dish.jainFriendly,
        allergens: item.dish.allergens,
        prepMinutes: item.dish.prepMinutes,
        restaurantId: item.dish.restaurantId,
      },
    })),
    totalAmount: summary.totalAmount,
    userBudget: user.budget,
    withinBudget: user.budget <= 0 || summary.totalAmount <= user.budget,
    cartHash: summary.cartHash,
    distanceKm,
    requiresHighAck: requiresHighValueConfirmation(summary.totalAmount),
    itemCount: summary.items.reduce((count, item) => count + item.quantity, 0),
  };
}

function guardDish(user: User, dish: CartItemWithDish["dish"]) {
  if (!dish.restaurant.isOpen) {
    return fail(409, "Restaurant is closed", "RESTAURANT_CLOSED", {
      restaurantId: dish.restaurantId,
    });
  }
  if (!isDishAllowedForDiet(dish, user.diet)) {
    return fail(403, "Dish is not allowed for the user's diet", "DIET_BLOCKED", {
      dishId: dish.id,
      diet: user.diet,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
    });
  }
  if (hasConflictingAllergen(dish, user.allergens)) {
    return fail(
      403,
      "Dish contains an allergen on the user's profile",
      "ALLERGEN_BLOCKED",
      {
        dishId: dish.id,
        allergens: conflictingAllergens(dish, user.allergens),
      },
    );
  }
  return null;
}

export async function addToCart(
  user: User,
  input: {
    dishId: string;
    quantity: number;
    replaceCart: boolean;
  },
): Promise<ApiResult<ReturnType<typeof serializeCart>>> {
  const freshUser =
    (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;

  const dish = await prisma.dish.findUnique({
    where: { id: input.dishId },
    include: { restaurant: true },
  });
  if (!dish) {
    return fail(404, "Dish not found", "NOT_FOUND", { dishId: input.dishId });
  }

  const blocked = guardDish(freshUser, dish);
  if (blocked) return blocked;

  const current = await loadCart(prisma, freshUser.id);
  const existingRestaurantId = current.items[0]?.dish.restaurantId;
  if (
    existingRestaurantId &&
    existingRestaurantId !== dish.restaurantId &&
    !input.replaceCart
  ) {
    return fail(
      409,
      "Cart contains items from another restaurant. Pass replaceCart: true to replace it.",
      "CART_RESTAURANT_CONFLICT",
      {
        currentRestaurantId: existingRestaurantId,
        attemptedRestaurantId: dish.restaurantId,
      },
    );
  }

  const baseTotal = input.replaceCart ? 0 : current.totalAmount;
  const projectedTotal = baseTotal + dish.price * input.quantity;
  if (freshUser.budget > 0 && projectedTotal > freshUser.budget) {
    return fail(
      409,
      `Adding this item brings cart total to ₹${projectedTotal}, exceeding your ₹${freshUser.budget} budget. Ask the user if they want to raise their budget via update_budget or pick a lower-priced item.`,
      "BUDGET_EXCEEDED",
      {
        projectedTotal,
        budget: freshUser.budget,
      },
    );
  }

  await prisma.$transaction(async (tx) => {
    if (input.replaceCart) {
      await tx.cartItem.deleteMany({ where: { userId: freshUser.id } });
    }
    await tx.cartItem.upsert({
      where: { userId_dishId: { userId: freshUser.id, dishId: dish.id } },
      create: {
        userId: freshUser.id,
        dishId: dish.id,
        quantity: input.quantity,
      },
      update: input.replaceCart
        ? { quantity: input.quantity }
        : { quantity: { increment: input.quantity } },
    });
  });

  const summary = await loadCart(prisma, freshUser.id);
  return { ok: true, data: serializeCart(summary, freshUser) };
}

export async function removeFromCart(
  user: User,
  dishId: string,
): Promise<ApiResult<ReturnType<typeof serializeCart>>> {
  const freshUser =
    (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;
  const removed = await prisma.cartItem.deleteMany({
    where: { userId: freshUser.id, dishId },
  });
  if (removed.count === 0) {
    return fail(404, "Cart item not found", "NOT_FOUND", { dishId });
  }
  const summary = await loadCart(prisma, freshUser.id);
  return { ok: true, data: serializeCart(summary, freshUser) };
}

export async function confirmCart(
  user: User,
  input: { highValueConfirmed?: boolean },
): Promise<
  ApiResult<{
    confirmationId: string;
    cartHash: string;
    totalAmount: number;
    requiresHighAck: boolean;
    highAckConfirmed: boolean;
    expiresAt: string;
  }>
> {
  const freshUser =
    (await prisma.user.findUnique({ where: { id: user.id } })) ?? user;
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

  if (!summary.restaurant.isOpen) {
    return fail(409, "Restaurant is closed", "RESTAURANT_CLOSED", {
      restaurantId: summary.restaurant.id,
    });
  }

  if (freshUser.budget > 0 && summary.totalAmount > freshUser.budget) {
    return fail(
      409,
      `Cart total ₹${summary.totalAmount} exceeds your ₹${freshUser.budget} budget.`,
      "BUDGET_EXCEEDED",
      { totalAmount: summary.totalAmount, budget: freshUser.budget },
    );
  }

  for (const item of summary.items) {
    const blocked = guardDish(freshUser, item.dish);
    if (blocked) return blocked;
  }

  const requiresHighAck = requiresHighValueConfirmation(summary.totalAmount);
  const highAckConfirmed = requiresHighAck && input.highValueConfirmed === true;
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  const token = await prisma.$transaction(async (tx) => {
    await tx.confirmationToken.deleteMany({
      where: { userId: freshUser.id, used: false },
    });
    return tx.confirmationToken.create({
      data: {
        userId: freshUser.id,
        cartHash: summary.cartHash,
        totalAmount: summary.totalAmount,
        requiresHighAck,
        highAckConfirmed,
        expiresAt,
      },
    });
  });

  return {
    ok: true,
    data: {
      confirmationId: token.id,
      cartHash: token.cartHash,
      totalAmount: token.totalAmount,
      requiresHighAck: token.requiresHighAck,
      highAckConfirmed: token.highAckConfirmed,
      expiresAt: token.expiresAt.toISOString(),
    },
  };
}

export async function acknowledgeHighValueConfirmation(
  user: User,
  confirmationId: string,
): Promise<
  ApiResult<{
    confirmationId: string;
    cartHash: string;
    totalAmount: number;
    requiresHighAck: boolean;
    highAckConfirmed: boolean;
  }>
> {
  const token = await prisma.confirmationToken.findFirst({
    where: { id: confirmationId, userId: user.id },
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

  const summary = await loadCart(prisma, user.id);
  if (
    token.cartHash !== summary.cartHash ||
    token.totalAmount !== summary.totalAmount
  ) {
    return fail(
      409,
      "Cart has changed since preview_order. Call preview_order again.",
      "CART_MISMATCH",
    );
  }

  const updated = await prisma.confirmationToken.update({
    where: { id: token.id },
    data: { highAckConfirmed: true },
  });

  return {
    ok: true,
    data: {
      confirmationId: updated.id,
      cartHash: updated.cartHash,
      totalAmount: updated.totalAmount,
      requiresHighAck: updated.requiresHighAck,
      highAckConfirmed: updated.highAckConfirmed,
    },
  };
}
