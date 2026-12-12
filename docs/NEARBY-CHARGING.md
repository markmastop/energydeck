# Nearby public charging

EnergyDeck uses the existing weather coordinates, `ENERGYDECK_LATITUDE` and
`ENERGYDECK_LONGITUDE`, as the centre of the search. Set
`ENERGYDECK_CHARGING_RADIUS_M` for both builds and the web service to change the radius.
The default is 200 metres. The supported range is 25–1000 metres. Restart the
web service and rebuild the firmware after changing the setting. Distances are
straight-line distances.

The Auto card next to the home battery shows **Mini** and **Volvo** advice on
one line, followed by the home alternative and the cheapest confirmed free
public offer for the Mini. Its rate in cents per kWh is the estimated total
session cost divided by the configured Mini capacity, including the public
start fee and any time or rounding charges from the quote. The public row
shows the corresponding address. Tap the card to see both session totals
and compare nearby stations.

The web server refreshes availability on demand at most once per minute for all
clients. The card reports all nearby chargers occupied when every compatible
Type 2 AC group reports zero available connectors. Unknown or outdated
observations (24 hours or older) prevent that conclusion.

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
five nearby locations per page, both vehicle prices and aggregate availability.
The display can show availability while the server is downloading tariffs. It
never downloads the national file. A broker with aggregate availability is
required for the occupied message on the display.

## What the comparison shows

The Auto card recommends a public charger when a free Type 2 AC connector
has a confirmed quote below the estimated home cost. The Mini home estimate
uses the configured capacity and a constant charging rate of **11 kW** by
default (set `ENERGYDECK_EV_MINI_HOME_KW` in the display build and web
environment to change it). It compares charging now with a continuous charge
starting at each published future quarter-hour. The estimate weights each
all-in quarter-hour price by the energy delivered in that quarter, including
partial quarters at the start and end. A session must fit entirely inside
published prices. The card shows the Mini's cheapest home start and average
rate. This is price advice and does not change the charger schedule.

The Volvo comparison continues to use the current rate and the mean of the
cheapest six-hour window from the EV plan.

The charging button stays at the bottom of the card. With no car plugged in,
it shows **Not connected**. With a connected car and a configured Homey Flow,
the button can request or stop a charging override. It waits for the measured
charging state to change before updating the action. Tapping the rest of the
card opens nearby chargers.

The comparison uses full sessions of **39.5 kWh** for Mini and **18 kWh** for
Volvo by default. Change these via `ENERGYDECK_EV_MINI_CAPACITY_KWH` and
`ENERGYDECK_EV_VOLVO_CAPACITY_KWH`. The app does not read the vehicles' current
state of charge. The public quote uses `ENERGYDECK_PUBLIC_START_FEE_EUR`
(**€0.75** by default) in place of any operator flat fee for these profiles.
The legacy 20 kWh API quote keeps the operator tariff for existing consumers.

Public estimates use regular operator or ad hoc tariffs. The web includes supported time costs and
billing increments, using up to 11 kW AC subject to the connector's limit.
The same server-calculated pricing is used for both clients. A simple tariff
with an unspecified type or VAT is labelled as an estimate. The server uses the
configured VAT for the estimate when NDW omits it and excludes unconfirmed
prices from recommendations.
The estimates exclude separate parking fees and any other roaming charges.
