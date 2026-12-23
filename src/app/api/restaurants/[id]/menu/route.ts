import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getRestaurantMenu } from "@/lib/catalog";
import { ensureDynamic, jsonError } from "@/lib/http";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");

  const { id } = await context.params;
  const menu = await getRestaurantMenu(user, decodeURIComponent(id));
  if (!menu) return jsonError(404, "Restaurant not found", "NOT_FOUND");
  return NextResponse.json(menu);
}
