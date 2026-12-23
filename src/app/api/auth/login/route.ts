import type { NextRequest } from "next/server";
import { z } from "zod";
import { sessionJson, verifyPassword } from "@/lib/auth";
import {
  ensureDynamic,
  jsonError,
  readJsonBody,
  validationError,
} from "@/lib/http";
import { prisma } from "@/lib/prisma";

const loginSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(200),
});

export async function POST(req: NextRequest) {
  await ensureDynamic();
  const body = await readJsonBody(req);
  if (!body.ok) return body.response;

  const parsed = loginSchema.safeParse(body.value);
  if (!parsed.success) return validationError(parsed.error);

  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email.toLowerCase() },
  });
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    return jsonError(401, "Invalid email or password", "UNAUTHORIZED");
  }

  return sessionJson(user);
}
