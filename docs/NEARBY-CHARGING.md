# Nearby public charging

EnergyDeck uses the existing weather coordinates, `ENERGYDECK_LATITUDE` and
`ENERGYDECK_LONGITUDE`, as the centre of the search. Set
`ENERGYDECK_CHARGING_RADIUS_M` for both builds and the web service to change the radius.
The default is 200 metres. The supported range is 25–1000 metres. Restart the
web service and rebuild the firmware after changing the setting. Distances are
straight-line distances.

The Auto card next to the home battery shows separate advice for **Mini** and
**Volvo**. Tap it to see both session totals for each nearby station. The card
refreshes availability about once a minute while the dashboard is in use and
the car is idle. Tap the Auto card or the car icon for a manual refresh.
Both clients query [NDW DOT-NL](https://docs.ndw.nu/data-uitwisseling/interface-beschrijvingen/dafne-api/dafne_api_consumer_pull/).
The display calls NDW directly and needs internet access.

Each display remembers tariff IDs from its availability check. It downloads
the national tariff stream while the home charger is idle. A full stream can
take over a minute on the 5-inch display and temporarily delay other HTTP reads.
Successful downloads are cached for 24 hours. A new ID found after a download
is eligible at the next refresh. Failed downloads retry after five minutes and
retain previously stored prices for up to seven days. The display's local
mDNS record reports the download state and match count without sharing coordinates
or tariff IDs. The web server caches its most recent results in memory.
Availability is refreshed separately and expires after 90 seconds. NDW
observations older than 24 hours are shown as unknown.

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
The ESP handles fixed energy tariffs with compatible billing increments, including
tariffs whose UTC start time has passed. A simple tariff with an unspecified type
or VAT is labelled as an estimate. Both clients use the configured VAT for the
estimate when NDW omits it, and exclude unconfirmed prices from recommendations.
The estimates exclude separate parking fees and any other roaming charges.
