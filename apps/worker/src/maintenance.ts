import type { Database } from "@persend/database";

/** Removes credentials that can no longer be used. Safe to run repeatedly. */
export async function purgeExpiredCredentials(db: Database, now = new Date()) {
  const [verification, refresh] = await Promise.all([
    db.platform.verificationToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.platform.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } }),
  ]);
  return { verificationTokens: verification.count, refreshTokens: refresh.count };
}
