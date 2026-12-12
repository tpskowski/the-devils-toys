import crypto from "node:crypto";

// The invitation redemption transaction creates its own player membership.
export const seatableAccounts = `SELECT a.id, a.username, a.account_role FROM accounts a
  WHERE NOT EXISTS (
    SELECT 1 FROM invitations i WHERE i.account_id = a.id
      AND i.redeemed_at IS NULL AND i.revoked_at IS NULL
      AND julianday(i.expires_at) > julianday('now')
  )`;

export interface InvitationTimestamps {
  expires_at: string;
  redeemed_at: string | null;
  revoked_at: string | null;
}

export function invitationTokenHash(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function invitationStatus(
  invitation: InvitationTimestamps,
  now = Date.now()
): "pending" | "redeemed" | "revoked" | "expired" {
  if (invitation.redeemed_at) return "redeemed";
  if (invitation.revoked_at) return "revoked";
  if (new Date(invitation.expires_at).getTime() <= now) return "expired";
  return "pending";
}
