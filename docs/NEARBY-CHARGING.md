# Nearby public charging

EnergyDeck uses the existing weather coordinates, `ENERGYDECK_LATITUDE` and
`ENERGYDECK_LONGITUDE`, as the centre of the search. Set
`ENERGYDECK_CHARGING_RADIUS_M` for both builds and the web service to change the radius.
The default is 200 metres. The supported range is 25–1000 metres. Restart the
web service and rebuild the firmware after changing the setting. Distances are
straight-line distances.

The Auto card next to the home battery shows separate advice for **Mini** and
**Volvo**. Each shows the address and energy rate of the cheapest confirmed
free offer, with distance breaking ties. Tap the card to see both session
totals for each nearby station. The web
server refreshes availability on demand at most once per minute for all clients.
NDW observations older than 24 hours are shown as unknown on both clients.

The web server downloads the [NDW DOT-NL tariff file](https://docs.ndw.nu/data-uitwisseling/interface-beschrijvingen/dafne-api/dafne_api_consumer_pull/)
on the first nearby charging request and at most once per 24 hours after a
successful download. It keeps matching tariffs for up to seven days if a later
download fails and retries a failed download after five minutes. Compose
persists this small cache across restarts in the `charging-cache` volume.
For a standalone server, optionally set `ENERGYDECK_CHARGING_CACHE_FILE` to a
file in a writable directory.

Set `ENERGYDECK_CHARGING_SERVER_URL` to the server's HTTPS origin without a
trailing slash when building the firmware. Set the same
`ENERGYDECK_CHARGING_DISPLAY_TOKEN` (64 hex characters) in the firmware build
and the server environment. The display requests the protected
`/api/display/nearby-charging?schema=2` endpoint. The response includes up to
five nearby locations per page and both vehicle prices. The display can show
availability while the server is downloading tariffs. It never downloads the
national file. Deploy a webserver version that supports schema 2 to provide
prices to the updated firmware.

## What the comparison shows

The Auto card and green arrow recommend a public charger when a free Type 2
AC connector has a confirmed quote below both the current home tariff and the
cheapest future home window when that window is known. If a future home window
is cheaper than charging now and no confirmed public offer beats it, the card
shows when to charge at home. Live charging status takes priority. The station
list shows the available offers and their estimated total session costs.

The comparison uses full sessions of **39.5 kWh** for Mini and **18 kWh** for
Volvo by default. Change these via `ENERGYDECK_EV_MINI_CAPACITY_KWH` and
`ENERGYDECK_EV_VOLVO_CAPACITY_KWH`. The app does not read the vehicles' current
state of charge. The public quote uses `ENERGYDECK_PUBLIC_START_FEE_EUR`
(**€0.75** by default) in place of any operator flat fee for these profiles.
The legacy 20 kWh API quote keeps the operator tariff for existing consumers.

Home now uses the current quarter-hour rate. Home later uses the mean rate of
the cheapest future six-hour window from the EV plan. Public estimates use
regular operator or ad hoc tariffs. The web includes supported time costs and
billing increments, using up to 11 kW AC subject to the connector's limit.
The same server-calculated pricing is used for both clients. A simple tariff
with an unspecified type or VAT is labelled as an estimate. The server uses the
configured VAT for the estimate when NDW omits it and excludes unconfirmed
prices from recommendations.
The estimates exclude separate parking fees and any other roaming charges.
