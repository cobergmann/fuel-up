# Backlog

Items agreed as out of scope for the MVP, in rough priority order.

## Next after MVP launch

- **Germany.** Plan trips that run through or into Germany (including Austrian trips via the Deutsches Eck). Needs a German price source (e.g. Tankerkönig/MTS-K) added to the station matching.
- **German translation.** The MVP is English only.
- **Password reset.** Out of the MVP; needs an email provider.

## Efficiency

- **Self-hosted OSRM for detours.** Detour times via Google Route Matrix are the binding constraint on Google's free monthly allowance (roughly 100–250 trips a month). An OSRM server on OpenStreetMap data for Austria would remove that limit at a small hosting cost.

## Data

- **Station closures between imports.** Recommendations already come only from E-Control's live list. If closed stations still show up there, check `last_seen` dates and E-Control's `open` flag before adding any paid check (Google Places content may not be stored in our own dataset under Google's terms).
- **Service areas split over several outline ways.** The import skips OpenStreetMap relations whose outer ring is made of more than one way, so a few service areas may be missing and their stations not flagged as motorway.
