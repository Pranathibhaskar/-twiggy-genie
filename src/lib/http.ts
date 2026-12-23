import { connection, NextResponse } from "next/server";
import { z } from "zod";

export async function ensureDynamic(): Promise<void> {
  await connection();
}

export function jsonError(
  status: number,
  error: string,
  code: string,
  extra?: Record<string, unknown>,
) {
  return NextResponse.json({ error, code, ...extra }, { status });
}

export async function readJsonBody(
  req: Request,
): Promise<
  { ok: true; value: unknown } | { ok: false; response: NextResponse }
> {
  const text = await req.text();
  if (!text.trim()) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      response: jsonError(400, "Invalid JSON", "VALIDATION_ERROR"),
    };
  }
}

export function validationError(error: z.ZodError) {
  return jsonError(400, "Validation failed", "VALIDATION_ERROR", {
    issues: error.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    })),
  });
}

export type ApiFailure = {
  ok: false;
  status: number;
  error: string;
  code: string;
  extra?: Record<string, unknown>;
};

export type ApiSuccess<T> = {
  ok: true;
  data: T;
};

export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

export function fail(
  status: number,
  error: string,
  code: string,
  extra?: Record<string, unknown>,
): ApiFailure {
  return { ok: false, status, error, code, extra };
}

export function fromFailure(result: ApiFailure) {
  return jsonError(result.status, result.error, result.code, result.extra);
}
