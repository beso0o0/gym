"use server";

import QRCode from "qrcode";
import { ROLE } from "@/db/schema";
import { ok, runAction, type ActionResult } from "@/lib/action-result";
import { requireRole } from "@/lib/auth";
import { gateSecrets } from "@/lib/gate/config";
import { signGateToken } from "@/lib/gate/token";

export type CheckInCode = { qr: string; expiresAt: string };

/**
 * Issues a fresh 60s check-in token for the signed-in MEMBER and renders it as a QR image on the
 * server (a PNG data URL), so the QR library never ships to the browser. Takes no input: the
 * token's user id comes from the session only.
 */
export async function issueCheckInCode(): Promise<ActionResult<CheckInCode>> {
  return runAction(async () => {
    const viewer = await requireRole(ROLE.MEMBER);
    const { token, expiresAt } = signGateToken(viewer.id, gateSecrets.current);
    const qr = await QRCode.toDataURL(token, { errorCorrectionLevel: "M", margin: 2, width: 320 });
    return ok({ qr, expiresAt: expiresAt.toISOString() });
  });
}
