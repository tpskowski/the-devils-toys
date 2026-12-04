import { z } from "zod";

export const usernameSchema = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .regex(/^[a-zA-Z0-9._-]+$/, "Use letters, numbers, dots, dashes, or underscores.");

export const accountRoleSchema = z.enum(["admin", "gm", "player"]);
