import type { Dish, Restaurant, User } from "@prisma/client";
import { etaMinutes, haversineKm, roundKm } from "@/lib/geo";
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
  return haversineKm(
    { lat: user.lat, lng: user.lng },
    { lat: restaurant.lat, lng: restaurant.lng },
  );
}

export async function searchRestaurants(user: User, filters: RestaurantFilters) {
  const restaurants = await prisma.restaurant.findMany({
    where: {
      ...(filters.city
        ? { city: { equals: filters.city, mode: "insensitive" } }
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
                description: { contains: filters.query, mode: "insensitive" },
              },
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
): Promise<
  | {
      restaurant: ReturnType<typeof restaurantCore>;
      dishes: ReturnType<typeof annotateDish>[];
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
  return {
    restaurant: restaurantCore(restaurant, distanceKm),
    dishes: restaurant.dishes.map((dish) =>
      annotateDish(dish, user, distanceKm),
    ),
  };
}
