import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/auth";
import { ensureDynamic } from "@/lib/http";

export async function POST() {
  await ensureDynamic();
  const response = NextResponse.json({ ok: true });
  return clearSessionCookie(response);
}
