// Request shapes used by one route each.
import { z } from "zod";
export const deleteOrganizationInput = z.strictObject({ confirmSlug: z.string() });
export const memberListQuery = z.object({
  q: z.string().trim().max(80).optional(),
  departmentId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
