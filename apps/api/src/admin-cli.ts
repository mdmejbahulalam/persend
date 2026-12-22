// Grants or removes platform administration. Deliberately not available over the network.
//   npm run admin:grant -- person@example.com [--revoke]
import { fileURLToPath } from "node:url";
import { createDatabase } from "@persend/database";
import { config } from "dotenv";

config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
const [email, flag] = process.argv.slice(2);
if (!email || !process.env.DATABASE_URL) {
  console.error("Usage: npm run admin:grant -- person@example.com [--revoke]  (needs DATABASE_URL)");
  process.exit(1);
}
const db = createDatabase(process.env.DATABASE_URL, { poolSize: 1 });
const user = await db.platform.user.findUnique({ where: { email } });
if (!user?.emailVerifiedAt) {
  console.error("No verified account has that address. Register and confirm it first.");
  process.exitCode = 1;
} else {
  const isPlatformAdmin = flag !== "--revoke";
  await db.platform.user.update({ where: { id: user.id }, data: { isPlatformAdmin } });
  await db.platform.auditLog.create({ data: { action: `platform.admin_${isPlatformAdmin ? "granted" : "revoked"}`, targetType: "user", targetId: user.id } });
  console.log(`${email} ${isPlatformAdmin ? "is now" : "is no longer"} a platform administrator.`);
}
await db.disconnect();
