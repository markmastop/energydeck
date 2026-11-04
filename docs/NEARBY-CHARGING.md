# Nearby public charging

EnergyDeck uses the existing weather coordinates, `ENERGYDECK_LATITUDE` and
`ENERGYDECK_LONGITUDE`, as the centre of the search. Set
`ENERGYDECK_CHARGING_RADIUS_M` on EnergyDeck Web to change the shared radius.
The default is 200 metres. The supported range is 25–1000 metres. Restart the
web service after changing the setting. Distances are straight-line distances.

The web service reads the [NDW DOT-NL GeoJSON and OCPI feeds](https://docs.ndw.nu/data-uitwisseling/interface-beschrijvingen/dafne-api/dafne_api_consumer_pull/).
It refreshes locations and availability at most once per minute and streams the
tariff file at most once per hour for a stable set of tariff IDs. NDW coverage,
opening times, prices and availability depend on the operator's reports.
Rows with a status timestamp older than 24 hours show an unknown status.

## Connect an ESP display

1. Run EnergyDeck Web on a host the display can reach. The display reads a
   paginated list from the same service used by the browser.
2. Generate a token with `openssl rand -hex 32`. Set it as
   `ENERGYDECK_CHARGING_DISPLAY_TOKEN` in the web service environment and in the
   display build's `.env`. It grants read access to nearby charging only.
3. Set `ENERGYDECK_CHARGING_WEB_URL` in the display build's `.env` to the
   web service's base URL. Use HTTPS for remote access, or HTTP on a trusted
   local network. For a simulator on the same machine as `./run.sh web`, use
   `http://127.0.0.1:8080`. A physical display needs the web host's reachable
   LAN address or HTTPS hostname.
4. Restart the web service and build the simulator or display with those settings.

## What the comparison shows

The green arrow by the car and the row on Home show the cheapest free Type 2 AC connector when the estimated
session costs less than the same energy at today's current home tariff. It
requires a compatible connector reported free and a regular operator or ad hoc
tariff with known VAT on non-zero components. The row shows the number of free
connectors at that rate, the address, the kWh price and the session savings.
The connector count can indicate availability even when the DOT-NL opening flag
is false. The regular tariff is labelled as such in the details. The web Energy
page shows every reported location inside the radius. On ESP, open Elec and tap
**Chargers** for the same list, five entries per page.

The estimate uses 20 metered kWh. Home now uses the current quarter-hour rate,
and the later estimate uses the average rate of the cheapest future six-hour
window from the existing EV plan. Street estimates include supported energy,
start and charging-time fees, with the OCPI billing increments. Time costs
assume up to 11 kW AC, limited by the connector. Complex tariffs and missing
prices show as unknown. If the tariff type or VAT is unspecified, a calculable
estimate is marked unconfirmed and excluded from the home recommendation.
Separate parking costs, charging losses, and the driver's roaming or charge-card
agreement are outside the estimate.
