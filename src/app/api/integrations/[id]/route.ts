import fs from "fs";
import { browserProfileDir } from "@/server/scrapers";
import { dropPreview } from "@/server/sync/preview";
import { NextResponse } from "next/server";
import {
  deleteBankCredentials,
  getBankCredentials,
  getBankCredentialMeta,
  getLoginShowBrowser,
  getRequiresManualTwoFactor,
  setLoginShowBrowser,
  setRequiresManualTwoFactor,
  updateCredentialField,
} from "@/server/db/queries/bank-credentials";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

function parseCredentialId(id: string): number | null {
  const credentialId = Number(id);
  if (!Number.isFinite(credentialId) || credentialId <= 0) return null;
  return credentialId;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const credentialId = parseCredentialId(id);
  if (credentialId === null) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }

  const meta = getBankCredentialMeta(workspaceId, credentialId);
  if (!meta) {
    return NextResponse.json({
      credentials: null,
      label: null,
      provider: null,
      requiresManualTwoFactor: false,
      showBrowser: false,
      hasTwoFactorToken: false,
    });
  }

  const credentials = getBankCredentials(workspaceId, credentialId);
  if (!credentials) {
    return NextResponse.json({
      credentials: null,
      label: meta.label,
      provider: meta.provider,
      requiresManualTwoFactor: false,
      showBrowser: false,
      hasTwoFactorToken: false,
    });
  }

  const { otpLongTermToken, ...userFacing } = credentials;

  return NextResponse.json({
    credentials: userFacing,
    label: meta.label,
    provider: meta.provider,
    requiresManualTwoFactor: getRequiresManualTwoFactor(
      workspaceId,
      credentialId
    ),
    showBrowser: getLoginShowBrowser(workspaceId, credentialId),
    hasTwoFactorToken: Boolean(otpLongTermToken),
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const credentialId = parseCredentialId(id);
  if (credentialId === null) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }

  if (!getBankCredentialMeta(workspaceId, credentialId)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  let body: {
    requiresManualTwoFactor?: boolean;
    showBrowser?: boolean;
    resetTwoFactorToken?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { success: false, message: "Invalid JSON body." },
      { status: 400 }
    );
  }

  if (typeof body.requiresManualTwoFactor === "boolean") {
    setRequiresManualTwoFactor(
      workspaceId,
      credentialId,
      body.requiresManualTwoFactor
    );
  }
  if (typeof body.showBrowser === "boolean") {
    setLoginShowBrowser(workspaceId, credentialId, body.showBrowser);
  }
  if (body.resetTwoFactorToken === true) {
    updateCredentialField(
      workspaceId,
      credentialId,
      "otpLongTermToken",
      null
    );
  }

  return NextResponse.json({ success: true });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const credentialId = parseCredentialId(id);
  if (credentialId === null) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }

  if (deleteBankCredentials(workspaceId, credentialId)) {
    // The bank's cookies for this login (see browserProfileDir) go with it.
    fs.rmSync(browserProfileDir(credentialId), { recursive: true, force: true });
    dropPreview(credentialId);
  }
  return NextResponse.json({ success: true });
}
