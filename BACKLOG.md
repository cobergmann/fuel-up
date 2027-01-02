# Backlog

Items agreed as out of scope for the MVP, in rough priority order.

## Next after MVP launch

- **German prices.** Trips through, from and to Germany work on Austrian fuel only. Recommending German stations needs a paid price source (Tankerkönig's free key allows one request a minute); postponed until there is traction in Austria.
- **Prices in other neighbouring countries.** Trips through them work on Austrian fuel only, which is not always the cheapest: in December 2026 fuel was cheaper on average in Slovenia, Hungary, Czechia and Slovakia than in Austria. The EU Weekly Oil Bulletin has averages for the EU countries among them, enough for a saving and a warning; that needs their borders too. Recommending stations there needs price APIs.
- **German translation.** The MVP is English only.
- **Password reset.** Out of the MVP; needs an email provider.

## Efficiency

- **Self-hosted OSRM for detours.** Detour times via Google Route Matrix are the binding constraint on Google's free monthly allowance (roughly 100–250 trips a month). An OSRM server on OpenStreetMap data for Austria would remove that limit at a small hosting cost.

## Data

- **Station closures between imports.** Recommendations already come only from E-Control's live list. If closed stations still show up there, check `last_seen` dates and E-Control's `open` flag before adding any paid check (Google Places content may not be stored in our own dataset under Google's terms).
