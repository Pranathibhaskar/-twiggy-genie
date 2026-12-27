import { randomBytes } from "crypto";
import type { User } from "@prisma/client";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";

export const SESSION_COOKIE = "twiggy_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

function jwtSecret(): Uint8Array {
  const configured = process.env.JWT_SECRET?.trim();
  if (!configured && process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET environment variable must be set in production");
  }
  const secret = configured || "twiggy-genie-dev-jwt-secret-key-32b!";
  return new TextEncoder().encode(secret);
}

export function toPublicUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    city: user.city,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    diet: user.diet,
    allergens: user.allergens,
    budget: user.budget,
    isEvalUser: user.isEvalUser,
  };
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(
  password: string,
  passwordHash: string,
): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

export function newApiToken(): string {
  return `twg_${randomBytes(24).toString("hex")}`;
}

export async function signSession(userId: string): Promise<string> {
  return new SignJWT({ sub: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(jwtSecret());
}

async function userFromCredential(token: string): Promise<User | null> {
  const byApiToken = await prisma.user.findUnique({
    where: { apiToken: token },
  });
  if (byApiToken) return byApiToken;

  try {
    const { payload } = await jwtVerify(token, jwtSecret());
    const userId = typeof payload.sub === "string" ? payload.sub : null;
    if (!userId) return null;
    return prisma.user.findUnique({ where: { id: userId } });
  } catch {
    return null;
  }
}

export async function getAuthenticatedUser(
  req: NextRequest,
): Promise<User | null> {
  const header = req.headers.get("authorization");
  if (header) {
    const match = /^Bearer\s+(\S+)/i.exec(header.trim());
    if (!match?.[1]) return null;
    return userFromCredential(match[1]);
  }

  const requestCookie = req.cookies.get(SESSION_COOKIE)?.value;
  if (requestCookie) return userFromCredential(requestCookie);

  try {
    const jar = await cookies();
    const session = jar.get(SESSION_COOKIE)?.value;
    if (!session) return null;
    return userFromCredential(session);
  } catch {
    return null;
  }
}

export function applySessionCookie(response: NextResponse, jwt: string) {
  response.cookies.set(SESSION_COOKIE, jwt, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return response;
}

export function clearSessionCookie(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}

export async function sessionJson(user: User) {
  const jwt = await signSession(user.id);
  const response = NextResponse.json({
    token: user.apiToken,
    user: toPublicUser(user),
  });
  return applySessionCookie(response, jwt);
}
