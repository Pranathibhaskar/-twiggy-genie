import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth";
import { confirmCart } from "@/lib/cart";
import {
  ensureDynamic,
  fromFailure,
  jsonError,
  readJsonBody,
  validationError,
} from "@/lib/http";

const confirmSchema = z.object({
  highValueConfirmed: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  await ensureDynamic();
  const user = await getAuthenticatedUser(req);
  if (!user) return jsonError(401, "Authentication required", "UNAUTHORIZED");

  const body = await readJsonBody(req);
  if (!body.ok) return body.response;

  const parsed = confirmSchema.safeParse(body.value);
  if (!parsed.success) return validationError(parsed.error);

  const result = await confirmCart(user, parsed.data);
  if (!result.ok) return fromFailure(result);
  return NextResponse.json(result.data);
}
