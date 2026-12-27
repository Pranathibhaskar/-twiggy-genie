import type { Dish, Restaurant, User } from "@prisma/client";
import {
  defaultCoordsForCity,
  etaMinutes,
  haversineKm,
  normalizeCityName,
  roundKm,
} from "@/lib/geo";
import {
  hasConflictingAllergen,
  isDishAllowedForDiet,
} from "@/lib/guardrails";
import { prisma } from "@/lib/prisma";

export type RestaurantFilters = {
  city?: string;
  cuisine?: string;
  query?: string;
  minRating?: number;
  maxPriceBand?: number;
  maxPrice?: number;
  maxEtaMinutes?: number;
  maxSpiceLevel?: number;
  minSpiceLevel?: number;
  isOpen?: boolean;
};

type RestaurantWithDishes = Restaurant & { dishes: Dish[] };

function annotateDish(dish: Dish, user: User, distanceKm: number) {
  const dietAllowed = isDishAllowedForDiet(dish, user.diet);
  const allergenSafe = !hasConflictingAllergen(dish, user.allergens);
  return {
    id: dish.id,
    restaurantId: dish.restaurantId,
    name: dish.name,
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    spiceLevel: dish.spiceLevel,
    allergens: dish.allergens,
    price: dish.price,
    prepMinutes: dish.prepMinutes,
    rating: dish.rating,
    dietAllowed,
    allergenSafe,
    etaMinutes: etaMinutes(dish.prepMinutes, distanceKm),
  };
}

function restaurantCore(restaurant: Restaurant, distanceKm: number) {
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    description: restaurant.description,
    lat: restaurant.lat,
    lng: restaurant.lng,
    rating: restaurant.rating,
    openHours: restaurant.openHours,
    isOpen: restaurant.isOpen,
    priceBand: restaurant.priceBand,
    distanceKm: roundKm(distanceKm),
  };
}

function distanceFromUser(user: User, restaurant: Restaurant): number {
  const rawKm = haversineKm(
    { lat: user.lat, lng: user.lng },
    { lat: restaurant.lat, lng: restaurant.lng },
  );
  if (rawKm > 100) {
    const cityOrigin = defaultCoordsForCity(restaurant.city);
    return haversineKm(cityOrigin, {
      lat: restaurant.lat,
      lng: restaurant.lng,
    });
  }
  return rawKm;
}

export async function searchRestaurants(user: User, filters: RestaurantFilters) {
  const canonicalCity = filters.city ? normalizeCityName(filters.city) : undefined;
  const restaurants = await prisma.restaurant.findMany({
    where: {
      ...(canonicalCity
        ? { city: { equals: canonicalCity, mode: "insensitive" } }
        : {}),
      ...(filters.cuisine
        ? { cuisine: { contains: filters.cuisine, mode: "insensitive" } }
        : {}),
      ...(filters.query
        ? {
            OR: [
              { name: { contains: filters.query, mode: "insensitive" } },
              { cuisine: { contains: filters.query, mode: "insensitive" } },
              {
                dishes: {
                  some: {
                    name: { contains: filters.query, mode: "insensitive" },
                  },
                },
              },
            ],
          }
        : {}),
      ...(filters.minRating != null
        ? { rating: { gte: filters.minRating } }
        : {}),
      ...(filters.maxPriceBand != null
        ? { priceBand: { lte: filters.maxPriceBand } }
        : {}),
      ...(filters.isOpen != null ? { isOpen: filters.isOpen } : {}),
    },
    include: { dishes: { orderBy: { id: "asc" } } },
    orderBy: [{ rating: "desc" }, { id: "asc" }],
  });

  return restaurants
    .map((restaurant) => {
      const distanceKm = distanceFromUser(user, restaurant);
      const dishes = restaurant.dishes
        .filter(
          (dish) =>
            isDishAllowedForDiet(dish, user.diet) &&
            !hasConflictingAllergen(dish, user.allergens),
        )
        .map((dish) => annotateDish(dish, user, distanceKm))
        .filter((dish) => {
          if (filters.maxPrice != null && dish.price > filters.maxPrice) {
            return false;
          }
          if (
            filters.maxEtaMinutes != null &&
            dish.etaMinutes > filters.maxEtaMinutes
          ) {
            return false;
          }
          if (
            filters.maxSpiceLevel != null &&
            dish.spiceLevel > filters.maxSpiceLevel
          ) {
            return false;
          }
          if (
            filters.minSpiceLevel != null &&
            dish.spiceLevel < filters.minSpiceLevel
          ) {
            return false;
          }
          return true;
        });
      return {
        ...restaurantCore(restaurant, distanceKm),
        compatibleDishCount: dishes.length,
        dishes,
      };
    })
    .filter((restaurant) => restaurant.compatibleDishCount > 0);
}

export async function getRestaurantMenu(
  user: User,
  restaurantId: string,
  options?: { includeIncompatible?: boolean },
): Promise<
  | {
      restaurant: ReturnType<typeof restaurantCore>;
      dishes: ReturnType<typeof annotateDish>[];
      filteredOutCount: number;
    }
  | null
> {
  const restaurant: RestaurantWithDishes | null =
    await prisma.restaurant.findUnique({
      where: { id: restaurantId },
      include: { dishes: { orderBy: { id: "asc" } } },
    });
  if (!restaurant) return null;

  const distanceKm = distanceFromUser(user, restaurant);
  const annotated = restaurant.dishes.map((dish) =>
    annotateDish(dish, user, distanceKm),
  );
  const compatible = annotated.filter((d) => d.dietAllowed && d.allergenSafe);

  return {
    restaurant: restaurantCore(restaurant, distanceKm),
    dishes: options?.includeIncompatible ? annotated : compatible,
    filteredOutCount: annotated.length - compatible.length,
  };
}
