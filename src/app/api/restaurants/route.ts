import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { searchRestaurants, type RestaurantFilters } from "@/lib/catalog";
import { ensureDynamic, jsonError } from "@/lib/http";

function readNumber(
  value: string | null,
  label: string,
): { ok: true; value?: number } | { ok: false; error: string } {
  if (value == null || value === "") return { ok: true, value: undefined };
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return { ok: false, error: `${label} must be a number` };
  }
  return { ok: true, value: parsed };
}

export async function GET(req: NextRequest) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");

  const params = req.nextUrl.searchParams;
  const minRating = readNumber(params.get("minRating"), "minRating");
  if (!minRating.ok) {
    return jsonError(400, minRating.error, "VALIDATION_ERROR");
  }
  const maxPriceBand = readNumber(params.get("maxPriceBand"), "maxPriceBand");
  if (!maxPriceBand.ok) {
    return jsonError(400, maxPriceBand.error, "VALIDATION_ERROR");
  }
  if (
    maxPriceBand.value != null &&
    (!Number.isInteger(maxPriceBand.value) || maxPriceBand.value < 1)
  ) {
    return jsonError(
      400,
      "maxPriceBand must be a positive integer",
      "VALIDATION_ERROR",
    );
  }

  let isOpen: boolean | undefined;
  const isOpenParam = params.get("isOpen");
  if (isOpenParam != null && isOpenParam !== "") {
    if (isOpenParam === "true" || isOpenParam === "1") isOpen = true;
    else if (isOpenParam === "false" || isOpenParam === "0") isOpen = false;
    else {
      return jsonError(400, "isOpen must be true or false", "VALIDATION_ERROR");
    }
  }

  const filters: RestaurantFilters = {
    city: params.get("city")?.trim() || undefined,
    cuisine: params.get("cuisine")?.trim() || undefined,
    query: params.get("query")?.trim() || undefined,
    minRating: minRating.value,
    maxPriceBand: maxPriceBand.value,
    isOpen,
  };

  const restaurants = await searchRestaurants(user, filters);
  return NextResponse.json({ restaurants });
}
