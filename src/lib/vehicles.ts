/**
 * Supported car models (PRD, "Supported car models").
 * tankL = midpoint of the generation's tank sizes.
 * petrol / diesel = typical consumption in l/100 km; null = not sold with that fuel.
 * estimated = at least one value is our estimate (marked * in the PRD); check before launch.
 */
export type FuelType = "petrol" | "diesel";

export type VehicleModel = {
  id: string;
  name: string;
  tankL: number;
  petrol: number | null;
  diesel: number | null;
  estimated: boolean;
};

const rows: [string, number, number | null, number | null, boolean][] = [
  ["VW Golf", 48, 7.2, 5.2, false],
  ["VW T-Roc", 48, 7.1, null, false],
  ["VW Tiguan", 52, 7.9, 6.2, true],
  ["BMW X1", 50, 7.3, 5.4, false],
  ["Mercedes-Benz GLC", 57, 9.6, 6.3, false],
  ["Opel Corsa", 42, 5.8, 4.7, false],
  ["Mini Cooper", 42, 7.4, 5.0, false],
  ["Škoda Octavia", 50, 6.6, 5.3, false],
  ["BMW X3", 58, 8.7, 6.9, false],
  ["Audi A6", 53, 8.1, 6.2, false],
  ["VW Passat", 56, 7.3, 6.0, false],
  ["Mercedes-Benz CLA", 47, 6.0, null, false],
  ["Škoda Kodiaq", 52, 7.9, 6.5, false],
  ["VW T-Cross", 40, 6.8, 6.2, false],
  ["VW Polo", 40, 6.4, 4.2, false],
  ["Audi A5", 53, 7.9, 5.6, false],
  ["VW Tayron", 52, 7.9, 6.2, true],
  ["Audi A3", 48, 7.4, 5.4, false],
  ["BMW 5 Series", 60, 7.1, 6.2, false],
  ["SEAT / Cupra León", 48, 6.6, 5.3, false],
  ["BMW 3 Series", 59, 7.5, 5.8, true],
  ["Škoda Karoq", 52, 7.6, 5.6, false],
  ["Mercedes-Benz E-Class", 58, 8.0, 5.8, false],
  ["Hyundai Tucson", 48, 8.0, 6.5, false],
  ["Citroën C3", 42, 6.2, null, false],
  ["Opel Astra", 46, 5.9, 5.2, false],
  ["Opel Grandland", 55, 6.6, null, false],
  ["Dacia Sandero", 50, 6.5, null, false],
  ["BMW 4 Series", 59, 8.8, 5.9, false],
  ["Mercedes-Benz C-Class", 58, 8.2, 5.5, false],
  ["Škoda Fabia", 40, 6.2, null, false],
  ["Toyota Yaris", 45, 7.2, null, false],
  ["BMW 1 Series", 49, 7.1, 5.2, false],
  ["Ford Transit Custom", 59, null, 8.9, false],
  ["Mercedes-Benz GLA", 43, 8.7, 6.4, false],
  ["Škoda Kamiq", 50, 6.2, 4.8, false],
  ["Opel Mokka", 44, 6.2, 5.2, false],
  ["Cupra Formentor", 48, 8.3, 6.0, false],
  ["Ford Puma", 42, 6.8, 4.3, false],
  ["Škoda Superb", 56, 6.9, 6.0, false],
  ["SEAT Ibiza", 40, 6.4, 4.4, false],
  ["VW Taigo", 40, 6.6, null, true],
  ["VW Transporter / Multivan", 52, 8.9, 9.5, true],
  ["Dacia Duster", 52, 6.7, null, false],
  ["Dacia Bigster", 50, 6.8, null, true],
  ["MG ZS", 48, 7.8, null, false],
  ["Cupra Terramar", 55, 7.4, null, true],
  ["Mazda CX-30", 51, 7.2, 6.3, true],
  ["VW Caddy", 41, 7.8, 6.0, false],
  ["Kia Ceed", 50, 6.2, 5.1, true],
  ["VW Golf GTE (plug-in hybrid, petrol)", 40, 6.2, null, true],
];

function slug(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export const VEHICLES: VehicleModel[] = rows.map(([name, tankL, petrol, diesel, estimated]) => ({
  id: slug(name),
  name,
  tankL,
  petrol,
  diesel,
  estimated,
}));

export function findVehicle(id: string): VehicleModel | undefined {
  return VEHICLES.find((v) => v.id === id);
}

export function typicalConsumption(model: VehicleModel, fuel: FuelType): number | null {
  return fuel === "petrol" ? model.petrol : model.diesel;
}
