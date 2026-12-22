import type { Settings } from "../settings";

export type ArrivalLevel = "none" | "half" | "full";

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
  arrival: ArrivalLevel;
  /** Euros the driver buys per stop, or null to fill the tank. */
  amountEur: number | null;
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
  /** Costs less than the minimum per stop: the trip can't be planned without it. */
  small: boolean;
};

export type Plan = {
  detourLimitMin: number;
  stops: Stop[];
  minutesAdded: number;
  litres: number;
  cost: number;
  saved: number | null;
  /** Saving against the usual price, less the value of fuel missing from the arrival wish. For comparing plans. */
  score: number;
};

export type BaselineStation = {
  id: string;
  name: string;
  routeKm: number;
  /** Shown price, or an estimate (see estimated). */
  price: number;
  estimated: boolean;
  /** Stands for "any station here" in Germany, where we know no stations or prices. */
  german?: boolean;
};

export type Baseline = {
  stops: { station: BaselineStation; litres: number }[];
  /** Average price over the baseline stops, €/L. */
  price: number;
  estimated: boolean;
};

export type PlanFailure = { kind: "no-station"; atKm: number };
