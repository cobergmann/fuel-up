const TZ = "Europe/Vienna";

export const euro = (n: number) => `€${n.toFixed(2)}`;
export const perLitre = (n: number) => `€${n.toFixed(3)}`;
export const litres = (n: number) => `${n.toFixed(1)} L`;
export const clock = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export function shortPlace(label: string): string {
  return label.replace(/\s+Hauptbahnhof$/, " Hbf");
}
