# Nearby public charging

EnergyDeck uses the existing weather coordinates, `ENERGYDECK_LATITUDE` and
`ENERGYDECK_LONGITUDE`, as the centre of the search. Set
`ENERGYDECK_CHARGING_RADIUS_M` for both builds and the web service to change the radius.
The default is 200 metres. The supported range is 25–1000 metres. Restart the
web service and rebuild the firmware after changing the setting. Distances are
straight-line distances.

Tap the car in the header or open the nearby charging panel to check
availability. Both clients query [NDW DOT-NL](https://docs.ndw.nu/data-uitwisseling/interface-beschrijvingen/dafne-api/dafne_api_consumer_pull/)
when requested. The display calls NDW directly and needs internet access.

Each display remembers the tariff IDs from its first availability check. It
downloads the national tariff stream after that check, then at most once per
24 hours, and stores matching fixed rates in flash. A new ID discovered after
a download is eligible at the next refresh. A failed refresh keeps the
previous prices for up to seven days. The web server refreshes prices on the
first availability check after the same 24-hour interval and caches results in
memory. Availability is always a separate request, and the UI expires its
result after 90 seconds. NDW observations older than 24 hours are treated as
unknown.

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
The ESP displays fixed energy tariffs with known VAT. Tariffs with extra fees
or time restrictions require the web comparison. Separate parking costs,
charging losses, and the driver's roaming or charge-card
agreement are outside the estimate.
