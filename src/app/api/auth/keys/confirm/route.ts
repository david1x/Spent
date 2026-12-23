import { NextResponse, type NextRequest } from "next/server";
import { finishKeySetup } from "@/server/auth";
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

/** Adding a key, step two: what the key answered. Recovery codes come back with the first one. */
export async function POST(request: NextRequest) {
  const access = requestAccess(request);
  if (!access) return signedOut();
  try {
    const body = await readJson(request);
    const answer = (body.answer && typeof body.answer === "object" ? body.answer : {}) as Record<string, unknown>;
    const recoveryCodes = finishKeySetup(
      access,
      str(body.setupId),
      {
        clientDataJSON: str(answer.clientDataJSON),
        attestationObject: str(answer.attestationObject),
        transports: Array.isArray(answer.transports) ? answer.transports.map(str) : [],
      },
      str(body.name),
      sessionToken(request),
      clientInfo(request)
    );
    return NextResponse.json({ recoveryCodes }, { headers: NO_STORE });
  } catch (err) {
    return authErrorResponse(err, "key confirm");
  }
}
