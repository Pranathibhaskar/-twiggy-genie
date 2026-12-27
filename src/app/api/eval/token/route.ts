import { randomBytes } from "crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { hashPassword, newApiToken, sessionJson } from "@/lib/auth";
import { defaultCoordsForCity, normalizeCityName } from "@/lib/geo";
import { DIETS, normalizeAllergens } from "@/lib/guardrails";
import {
  ensureDynamic,
  jsonError,
  readJsonBody,
  validationError,
} from "@/lib/http";
import { prisma } from "@/lib/prisma";

const evalSchema = z.object({
  email: z.string().trim().email().max(200).optional(),
  city: z.string().trim().min(1).max(80).optional(),
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  budget: z.number().int().nonnegative().max(1_000_000).optional(),
  address: z.string().trim().min(1).max(300).optional(),
  lat: z.number().gte(-90).lte(90).optional(),
  lng: z.number().gte(-180).lte(180).optional(),
});

export async function POST(req: NextRequest) {
  await ensureDynamic();
  const body = await readJsonBody(req);
  if (!body.ok) return body.response;

  const parsed = evalSchema.safeParse(body.value);
  if (!parsed.success) return validationError(parsed.error);

  const input = parsed.data;
  const email = (
    input.email ??
    `eval-${randomBytes(8).toString("hex")}@twiggy.eval`
  ).toLowerCase();

  const city = normalizeCityName(input.city ?? "Bengaluru");
  const defaultCoords = defaultCoordsForCity(city);

  const profile = {
    city,
    address: input.address ?? `Central ${city}`,
    lat: input.lat ?? defaultCoords.lat,
    lng: input.lng ?? defaultCoords.lng,
    diet: input.diet ?? "veg",
    allergens: normalizeAllergens(input.allergens ?? []),
    budget: input.budget ?? 500,
    name: "Eval User",
    isEvalUser: true,
    apiToken: newApiToken(),
    passwordHash: await hashPassword(randomBytes(24).toString("hex")),
  };

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing && !existing.isEvalUser) {
    return jsonError(409, "Email is already registered", "EMAIL_IN_USE");
  }

  const user = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: profile,
      })
    : await prisma.user.create({
        data: { email, ...profile },
      });

  await prisma.cartItem.deleteMany({ where: { userId: user.id } });
  await prisma.confirmationToken.deleteMany({ where: { userId: user.id } });

  return sessionJson(user);
}
