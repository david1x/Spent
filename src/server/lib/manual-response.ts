import "server-only";

import { NextResponse } from "next/server";
import { ManualError } from "../db/queries/manual";

/** Runs a manual-entry change and turns what's wrong with the input into a 400 the client can translate. */
export function manualResponse(run: () => object | void): NextResponse {
  try {
    return NextResponse.json(run() ?? { success: true });
  } catch (err) {
    if (err instanceof ManualError) {
      return NextResponse.json({ code: err.code, message: err.message }, { status: err.code === "notFound" ? 404 : 400 });
    }
    throw err;
  }
}

/** The body as an object; anything else reads as empty and fails the field checks. */
export async function readBody<T extends object>(request: Request): Promise<Partial<T>> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Partial<T>) : {};
}
