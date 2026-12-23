import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth";
import { addToCart, loadCart, serializeCart } from "@/lib/cart";
import {
  ensureDynamic,
  fromFailure,
  jsonError,
  readJsonBody,
  validationError,
} from "@/lib/http";
import { prisma } from "@/lib/prisma";

const addSchema = z.object({
  dishId: z.string().trim().min(1).max(32),
  quantity: z.number().int().min(1).max(50).default(1),
  replaceCart: z.boolean().optional().default(false),
});

export async function GET(req: NextRequest) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");
  const summary = await loadCart(prisma, user.id);
  return NextResponse.json(serializeCart(summary, user));
}

export async function POST(req: NextRequest) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");

  const body = await readJsonBody(req);
  if (!body.ok) return body.response;

  const parsed = addSchema.safeParse(body.value);
  if (!parsed.success) return validationError(parsed.error);

  const result = await addToCart(user, parsed.data);
  if (!result.ok) return fromFailure(result);
  return NextResponse.json(result.data);
}
