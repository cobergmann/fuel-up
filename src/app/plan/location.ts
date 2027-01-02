import type { Suggestion } from "@/lib/google/types";

export const NO_LOCATION = "We couldn’t get your location. Allow it in your browser, or tap “My location” and pick a start address.";

function locate(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error());
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), reject, {
      enableHighAccuracy: true,
      timeout: 15_000,
      maximumAge: 60_000,
    });
  });
}

/** The start to send: the address picked, or where the phone is if there is none. Fails without a location. */
export const startOf = async (from: Suggestion | null) => (from ? { placeId: from.placeId, label: from.primary } : locate());
