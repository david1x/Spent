import { NextResponse, type NextRequest } from "next/server";
import { beginKeySetup, listSecurityKeys, removeSecurityKey, renameSecurityKey } from "@/server/auth";
import {
  authErrorResponse,
  clientInfo,
  NO_STORE,
  pageOrigin,
  readJson,
  readProof,
  requestAccess,
  signedOut,
  str,
} from "@/server/auth/http";

export const dynamic = "force-dynamic";

/** The signed-in account's own security keys. */
export function GET(request: NextRequest) {
  const access = requestAccess(request);
  if (!access) return signedOut();
  return NextResponse.json({ keys: listSecurityKeys(access, pageOrigin(request)) }, { headers: NO_STORE });
}

/** Adding a key, step one: the password. */
export async function POST(request: NextRequest) {
  const access = requestAccess(request);
  if (!access) return signedOut();
  try {
    const body = await readJson(request);
    const setup = beginKeySetup(access, str(body.password), pageOrigin(request), clientInfo(request));
    return NextResponse.json(setup, { headers: NO_STORE });
  } catch (err) {
    return authErrorResponse(err, "key setup");
  }
}

/** Renames a key. */
export async function PATCH(request: NextRequest) {
  const access = requestAccess(request);
  if (!access) return signedOut();
  const body = await readJson(request);
  if (!str(body.name).trim()) return NextResponse.json({ message: "Give the key a name." }, { status: 400 });
  const found = renameSecurityKey(access, Number(body.id), str(body.name));
  return NextResponse.json({ success: found }, { status: found ? 200 : 404, headers: NO_STORE });
}

/** Removes a key, confirmed with the password and the second step. */
export async function DELETE(request: NextRequest) {
  const access = requestAccess(request);
  if (!access) return signedOut();
  try {
    const body = await readJson(request);
    const found = removeSecurityKey(access, Number(body.id), str(body.password), readProof(body), clientInfo(request));
    return NextResponse.json({ success: found }, { status: found ? 200 : 404, headers: NO_STORE });
  } catch (err) {
    return authErrorResponse(err, "key remove");
  }
}
