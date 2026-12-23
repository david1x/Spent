import { NextResponse, type NextRequest } from "next/server";
import { finishLoginWithKey } from "@/server/auth";
import {
  authErrorResponse,
  clientInfo,
  keyAnswer,
  NO_STORE,
  readJson,
  setSessionCookie,
  str,
} from "@/server/auth/http";

export const dynamic = "force-dynamic";

/** Step two with a security key. Signs this browser in. */
export async function POST(request: NextRequest) {
  try {
    const body = await readJson(request);
    const { token } = finishLoginWithKey(str(body.ticket), keyAnswer(body.answer), clientInfo(request));
    const response = NextResponse.json({ signedIn: true }, { headers: NO_STORE });
    setSessionCookie(response, request, token);
    return response;
  } catch (err) {
    return authErrorResponse(err, "verify key");
  }
}
