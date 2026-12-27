import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser, toPublicUser } from "@/lib/auth";
import { defaultCoordsForCity, normalizeCityName } from "@/lib/geo";
import { DIETS, normalizeAllergens } from "@/lib/guardrails";
import {
  ensureDynamic,
  jsonError,
  readJsonBody,
  validationError,
} from "@/lib/http";
import { prisma } from "@/lib/prisma";

const profileSchema = z
  .object({
    city: z.string().trim().min(1).max(80).optional(),
    address: z.string().trim().min(1).max(300).optional(),
    lat: z.number().gte(-90).lte(90).optional(),
    lng: z.number().gte(-180).lte(180).optional(),
    diet: z.enum(DIETS).optional(),
    allergens: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    budget: z.number().int().nonnegative().max(1_000_000).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one profile field is required",
  });

export async function GET(req: NextRequest) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");
  return NextResponse.json({ user: toPublicUser(user) });
}

export async function PATCH(req: NextRequest) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");

  const body = await readJsonBody(req);
  if (!body.ok) return body.response;

  const parsed = profileSchema.safeParse(body.value);
  if (!parsed.success) return validationError(parsed.error);

  const data = parsed.data;
  const canonicalCity =
    data.city != null ? normalizeCityName(data.city) : undefined;
  const cityCoords =
    canonicalCity != null && data.lat == null && data.lng == null
      ? defaultCoordsForCity(canonicalCity)
      : null;

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      ...(canonicalCity != null ? { city: canonicalCity } : {}),
      ...(data.address != null ? { address: data.address } : {}),
      ...(data.lat != null
        ? { lat: data.lat }
        : cityCoords
          ? { lat: cityCoords.lat }
          : {}),
      ...(data.lng != null
        ? { lng: data.lng }
        : cityCoords
          ? { lng: cityCoords.lng }
          : {}),
      ...(data.diet != null ? { diet: data.diet } : {}),
      ...(data.allergens != null
        ? { allergens: normalizeAllergens(data.allergens) }
        : {}),
      ...(data.budget != null ? { budget: data.budget } : {}),
    },
  });

  return NextResponse.json({ user: toPublicUser(updated) });
}
