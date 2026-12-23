import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  ensureDynamic,
  fromFailure,
  jsonError,
  readJsonBody,
  validationError,
} from "@/lib/http";
import { listOrders, placeOrder } from "@/lib/orders";

const placeSchema = z.object({
  confirmationId: z.string().trim().min(1),
  highValueConfirmed: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");
  const orders = await listOrders(user.id);
  return NextResponse.json({ orders });
}

export async function POST(req: NextRequest) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");

  const body = await readJsonBody(req);
  if (!body.ok) return body.response;

  const parsed = placeSchema.safeParse(body.value);
  if (!parsed.success) return validationError(parsed.error);

  const result = await placeOrder(user, parsed.data);
  if (!result.ok) return fromFailure(result);
  return NextResponse.json({ order: result.data }, { status: 201 });
}
