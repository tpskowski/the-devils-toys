import { z } from "zod";

export const usernameSchema = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .regex(/^[a-zA-Z0-9._-]+$/, "Use letters, numbers, dots, dashes, or underscores.");

export const accountRoleSchema = z.enum(["admin", "gm", "player"]);

// Setup and direct account creation accept legacy display names. Invitations
// and managed players use the stricter portable username rule above.
const displayName = z.string().trim().min(2).max(32);
const password = z.string().min(14, "Passwords must contain at least 14 characters.").max(128);
const role = accountRoleSchema.default("player");
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const accountInputs = {
  login: z.object({ username: z.string().trim().min(1), password: z.string().min(1) }),
  setup: z.object({ username: displayName, password }),
  create: z.object({ username: displayName, password, role, roomId: z.number().int().positive().optional() }),
  manage: z.object({ username: usernameSchema, password, role }),
  invite: z.object({ username: usernameSchema }),
  password: z.object({ password }),
  open: z.object({ token: tokenSchema }),
  reset: z.object({ token: tokenSchema, password })
};
