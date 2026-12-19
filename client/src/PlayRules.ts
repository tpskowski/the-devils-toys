import { createContext, useContext } from "react";
import type { DccAdvancement } from "@devils-toys/shared";
export const RoomRules = createContext<{ system: string; advancement?: DccAdvancement }>({ system: "" });
export function useAdvancement() {
  return useContext(RoomRules).advancement;
}
export function useRoomSystem() {
  return useContext(RoomRules).system;
}
