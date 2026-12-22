import type { Database } from "@persend/database";

export const SETTINGS_KEY = "platform";
export async function platformSettings(db: Database) {
  const row = await db.platform.systemSetting.findUnique({ where: { key: SETTINGS_KEY } });
  return { registrationOpen: (row?.value as { registrationOpen?: boolean } | undefined)?.registrationOpen ?? true };
}
