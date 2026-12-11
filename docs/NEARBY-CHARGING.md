# Nearby public charging

EnergyDeck uses the existing weather coordinates, `ENERGYDECK_LATITUDE` and
`ENERGYDECK_LONGITUDE`, as the centre of the search. Set
`ENERGYDECK_CHARGING_RADIUS_M` for both builds and the web service to change the radius.
The default is 200 metres. The supported range is 25–1000 metres. Restart the
web service and rebuild the firmware after changing the setting. Distances are
straight-line distances.

Choose **Mini** or **Volvo** in the Auto card next to the home battery.
The selection is saved on each display or browser. The card refreshes availability
about once a minute while the dashboard is in use and the car is idle. Tap the
Auto card or the car icon for a manual refresh and the station list. Both clients
query [NDW DOT-NL](https://docs.ndw.nu/data-uitwisseling/interface-beschrijvingen/dafne-api/dafne_api_consumer_pull/).
The display calls NDW directly and needs internet access.

Each display remembers the tariff IDs from its first availability check. It
downloads the national tariff stream after that check, then at most once per
24 hours, and stores matching fixed rates in flash. A new ID discovered after
a download is eligible at the next refresh. A failed refresh retries after five minutes and keeps the
previous prices for up to seven days. The display indicates when prices are loading. The web server refreshes prices on the
first availability check after the same 24-hour interval and caches results in
memory. Availability is always a separate request, and the UI expires its
result after 90 seconds. NDW observations older than 24 hours are treated as
unknown.

## What the comparison shows

The Auto card and green arrow recommend a public charger when a free Type 2
AC connector has a confirmed quote below both the current home tariff and the
cheapest future home window when that window is known. If a future home window
is cheaper than charging now and no confirmed public offer beats it, the card
shows when to charge at home. Live charging status takes priority. The station
list shows the available offers and their estimated total session costs.

The Mini profile uses **17 metered kWh** based on the observed session from
57% to 100%. The Volvo profile uses **18 metered kWh**. These are comparison
sessions selected by the user. The public quote uses a fixed **€0.75 start fee**
in place of any operator flat fee for these profiles. The legacy 20 kWh API
quote keeps the operator tariff for existing consumers.

Home now uses the current quarter-hour rate. Home later uses the mean rate of
the cheapest future six-hour window from the EV plan. Public estimates use
regular operator or ad hoc tariffs. The web includes supported time costs and
billing increments, using up to 11 kW AC subject to the connector's limit.
The ESP handles fixed energy tariffs with compatible billing increments, including
tariffs whose UTC start time has passed. A simple tariff with an unspecified type
or VAT is labelled as an estimate. Both clients use the configured VAT for the
estimate when NDW omits it, and exclude unconfirmed prices from recommendations.
The estimates exclude separate parking fees and any other roaming charges.
