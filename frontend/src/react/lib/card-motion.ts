import { useSyncExternalStore } from "react";
import { REDUCED_MOTION, SMOOTH } from "@/react/lib/smooth";

const omega = 2 * Math.PI / SMOOTH.cards;
export const cardSpring = { type: "spring", mass: 1, stiffness: omega ** 2, damping: 2 * omega } as const;

const media = typeof window !== "undefined" ? window.matchMedia(REDUCED_MOTION) : null;

function subscribeMotionPreference(update: () => void) {
  media?.addEventListener("change", update);
  return () => media?.removeEventListener("change", update);
}

export function useReducedMotionPreference() {
  return useSyncExternalStore(subscribeMotionPreference, () => media?.matches ?? true, () => true);
}
