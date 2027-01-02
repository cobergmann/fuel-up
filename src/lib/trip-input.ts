import type { PlaceRef } from "./google/types";

export type EndsBody = { from?: { lat?: unknown; lng?: unknown; placeId?: unknown; label?: unknown }; to?: { placeId?: unknown; label?: unknown } };

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined);

/** Start and destination as the browser sends them, or what to tell the user. The start may be the phone's location. */
export function readEnds(body: EndsBody): { from: PlaceRef; to: PlaceRef } | string {
  const toId = text(body.to?.placeId, 500);
  if (!toId) return "Pick a destination from the suggestions.";
  const to = { placeId: toId, label: text(body.to?.label, 120) };

  const { lat, lng } = body.from ?? {};
  if (typeof lat === "number" && typeof lng === "number") {
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return "Your location doesn’t look right. Pick a start address instead.";
    return { from: { placeId: "", label: "Your location", position: { lat, lng } }, to };
  }
  const fromId = text(body.from?.placeId, 500);
  if (!fromId) return "Pick a start from the suggestions, or use your location.";
  if (fromId === toId) return "Start and destination are the same place.";
  return { from: { placeId: fromId, label: text(body.from?.label, 120) }, to };
}
