import { Prisma } from "@prisma/client";
import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  hashPassword,
  newApiToken,
  sessionJson,
} from "@/lib/auth";
import { DIETS } from "@/lib/guardrails";
import { ensureDynamic, readJsonBody, validationError, jsonError } from "@/lib/http";
import { normalizeAllergens } from "@/lib/guardrails";
import { prisma } from "@/lib/prisma";

const registerSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(8).max(200),
  name: z.string().trim().min(1).max(80).optional(),
  city: z.string().trim().min(1).max(80).optional(),
  address: z.string().trim().min(1).max(300).optional(),
  lat: z.number().gte(-90).lte(90).optional(),
  lng: z.number().gte(-180).lte(180).optional(),
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  budget: z.number().int().nonnegative().max(1_000_000).optional(),
});

export async function POST(req: NextRequest) {
  await ensureDynamic();
  const body = await readJsonBody(req);
  if (!body.ok) return body.response;

  const parsed = registerSchema.safeParse(body.value);
  if (!parsed.success) return validationError(parsed.error);

  const email = parsed.data.email.toLowerCase();
  try {
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hashPassword(parsed.data.password),
        apiToken: newApiToken(),
        name: parsed.data.name ?? "Twiggy User",
        ...(parsed.data.city ? { city: parsed.data.city } : {}),
        ...(parsed.data.address ? { address: parsed.data.address } : {}),
        ...(parsed.data.lat != null ? { lat: parsed.data.lat } : {}),
        ...(parsed.data.lng != null ? { lng: parsed.data.lng } : {}),
        ...(parsed.data.diet ? { diet: parsed.data.diet } : {}),
        ...(parsed.data.allergens
          ? { allergens: normalizeAllergens(parsed.data.allergens) }
          : {}),
        ...(parsed.data.budget != null ? { budget: parsed.data.budget } : {}),
      },
    });
    return sessionJson(user);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return jsonError(409, "Email is already registered", "EMAIL_IN_USE");
    }
    throw error;
  }
}
