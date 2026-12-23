import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedUser, toPublicUser } from "@/lib/auth";
import { ensureDynamic, jsonError } from "@/lib/http";

export async function GET(req: NextRequest) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");
  return NextResponse.json({ user: toPublicUser(user) });
}
