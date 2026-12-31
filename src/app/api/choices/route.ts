import { NextResponse, type NextRequest } from "next/server";
import { NO_STORE, readJson, requestAccess } from "@/server/auth/http";
import { getChoices, parseChoices, saveChoices } from "@/server/db/queries/choices";

export const dynamic = "force-dynamic";

const signedOut = () => NextResponse.json({ code: "signed_out", message: "Sign in to continue." }, { status: 401, headers: NO_STORE });

/** What the person signed in chose to look at. The same on every device. */
export function GET(request: NextRequest) {
  const access = requestAccess(request);
  if (!access) return signedOut();
  return NextResponse.json({ choices: getChoices(access) }, { headers: NO_STORE });
}

/** `{ choices: { key: value | null } }`. With `?new=1`, only those not chosen yet. */
export async function PUT(request: NextRequest) {
  const access = requestAccess(request);
  if (!access) return signedOut();
  const { choices } = await readJson(request);
  if (!choices || typeof choices !== "object" || Array.isArray(choices)) {
    return NextResponse.json({ message: "Send { choices }." }, { status: 400, headers: NO_STORE });
  }
  saveChoices(access, parseChoices(choices as Record<string, unknown>), request.nextUrl.searchParams.get("new") === "1");
  return NextResponse.json({ choices: getChoices(access) }, { headers: NO_STORE });
}
