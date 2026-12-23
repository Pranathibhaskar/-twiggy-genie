import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { ensureDynamic, fromFailure, jsonError } from "@/lib/http";
import { cancelOrder } from "@/lib/orders";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");

  const { id } = await context.params;
  const result = await cancelOrder(user.id, decodeURIComponent(id));
  if (!result.ok) return fromFailure(result);
  return NextResponse.json({ order: result.data });
}
