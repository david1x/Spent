import { NextResponse, type NextRequest } from "next/server";
import { changePassword } from "@/server/auth";
import {
  authErrorResponse,
  clientInfo,
  NO_STORE,
  readJson,
  requestAccess,
  sessionToken,
  signedOut,
  str,
} from "@/server/auth/http";

export const dynamic = "force-dynamic";

/** A new password for whoever is signed in, confirmed with the current one. */
export async function POST(request: NextRequest) {
  const access = requestAccess(request);
  if (!access) return signedOut();
  try {
    const body = await readJson(request);
    changePassword(access, str(body.current), str(body.next), sessionToken(request), clientInfo(request));
    return NextResponse.json({ success: true }, { headers: NO_STORE });
  } catch (err) {
    return authErrorResponse(err, "password change");
  }
}
