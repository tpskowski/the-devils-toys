import { z } from "zod";

export const roomItemInput = z.object({
  listKey: z.string().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  spec: z.string().trim().max(200).default(""),
  detail: z.string().trim().max(2000).default(""),
  cost: z.string().trim().max(60).default(""),
  category: z.string().trim().max(120).default("")
});
