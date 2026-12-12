import { createContext, useContext, useMemo } from "react";
import { DICE_THEMES, type InstalledTheme } from "@devils-toys/shared";

export const ThemeCatalog = createContext<InstalledTheme[]>([]);

export function useThemeCatalog() {
  const installed = useContext(ThemeCatalog);
  return useMemo(() => {
    const dice = { ...DICE_THEMES };
    const rooms: Record<string, string> = {};
    for (const theme of installed) {
      if (theme.room) rooms[theme.id] = theme.name;
      if (theme.dice) dice[theme.id] = { ...theme.dice, name: theme.name };
    }
    return { rooms, dice };
  }, [installed]);
}
