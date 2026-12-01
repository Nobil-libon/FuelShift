import { z } from "zod";

export const roleSchema = z.enum(["ATTENDANT", "MANAGER"]);
export type Role = z.infer<typeof roleSchema>;
const profileEnvelope = z.object({
  ok: z.literal(true),
  data: z.object({
    id: z.uuid(), full_name: z.string().trim().min(1).max(100),
    role: roleSchema, is_active: z.literal(true),
  }),
});
export function parseProfile(value: unknown, verifiedUserId: string) {
  const parsed = profileEnvelope.safeParse(value);
  return parsed.success && parsed.data.data.id === verifiedUserId ? parsed.data.data : null;
}
export function roleHome(role: Role) {
  return role === "MANAGER" ? "/manager" : "/attendant";
}
