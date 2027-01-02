import type { Settings } from "../settings";

export type Opening = (at: Date) => { open: boolean; closesAt: Date | null };

/** A station that sits along the route, with everything the plan needs. */
export type Candidate = {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  /** Distance along the route, in km from the start, where the stop branches off. */
  routeKm: number;
  /** Extra driving minutes the stop adds compared with the original route. */
  detourMin: number;
  /** Extra km the stop adds, there and back. */
  detourKm: number;
  /** Shown price in €/L, or null when the price source shows none. */
  price: number | null;
  motorway: boolean;
  opening: Opening;
};

export type Car = {
  tankL: number;
  /** l/100 km, the car's own figure if given, else the model's typical value. */
  consumption: number;
};

export type PlanInput = {
  routeKm: number;
  /** Seconds from departure to reach `km` along the original route. */
  secondsAtKm: (km: number) => number;
  departure: Date;
  priceLookup: Date;
  car: Car;
  rangeNowKm: number;
  /** Fill up once more close to the destination. */
  arriveFull: boolean;
  /** Priced, open-or-not stations along the reachable route with their detours. */
  candidates: Candidate[];
  settings: Settings;
};

export type Stop = {
  station: Candidate;
  price: number;
  litres: number;
  cost: number;
  eta: Date;
  mayRise: boolean;
  mightBeClosed: boolean;
  /** Buys just enough to reach the next, cheaper stop. Every other stop fills the tank. */
  topUp: boolean;
  /** Range left on arrival, km, after the detour. Below the safety reserve only when no other plan works. */
  arriveKm: number;
};

export type Plan = {
  detourLimitMin: number;
  stops: Stop[];
  minutesAdded: number;
  litres: number;
  cost: number;
  saved: number | null;
  /** Saving against the usual price. For comparing plans. */
  score: number;
};

export type BaselineStation = {
  id: string;
  name: string;
  routeKm: number;
  /** Shown price, or an estimate (see estimated). */
  price: number;
  estimated: boolean;
  /** Stands for "any station here" outside Austria, where we know no stations. */
  abroad?: boolean;
  /** We don't even have an average price for the country. */
  unpriced?: boolean;
};

export type Baseline = {
  stops: { station: BaselineStation; litres: number }[];
  /** Average price over the baseline stops, €/L. */
  price: number;
  estimated: boolean;
};

export type PlanFailure = { kind: "no-station"; atKm: number };
