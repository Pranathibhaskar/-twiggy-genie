import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { removeFromCart } from "@/lib/cart";
import { ensureDynamic, fromFailure, jsonError } from "@/lib/http";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ dishId: string }> },
) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");

  const { dishId } = await context.params;
  const result = await removeFromCart(user, decodeURIComponent(dishId));
  if (!result.ok) return fromFailure(result);
  return NextResponse.json(result.data);
}
