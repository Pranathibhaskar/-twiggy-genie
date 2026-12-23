import { NextResponse } from "next/server";
import { ensureDynamic } from "@/lib/http";

export async function GET() {
  await ensureDynamic();
  return NextResponse.json({ ok: true, restaurants: 120, dishes: 3000 });
}
