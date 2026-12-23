import { NextResponse, type NextRequest } from "next/server";
import { beginProof } from "@/server/auth";
import { authErrorResponse, NO_STORE, pageOrigin, requestAccess, signedOut } from "@/server/auth/http";

export const dynamic = "force-dynamic";

/** A question for a security key, to confirm a change on the Security page. */
export async function POST(request: NextRequest) {
  const access = requestAccess(request);
  if (!access) return signedOut();
  try {
    return NextResponse.json({ proof: beginProof(access, pageOrigin(request)) }, { headers: NO_STORE });
  } catch (err) {
    return authErrorResponse(err, "key challenge");
  }
}
