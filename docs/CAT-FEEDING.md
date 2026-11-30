# Cat feeding

Both CrowPanel displays and the web overview have a compact card above the
Today and Tomorrow energy price tabs. On the display, the card extends upward for
larger touch targets while the nearby charging recommendation is hidden.
On first use, select the person who is responsible for today's evening meal.
Both choices are available and no initial person is configured. The card shows
today's person and tomorrow's person. Hold today's name to swap the rotation
from today onward. An existing check-off for today is preserved when swapping.
On the web, keyboard activation of the name also swaps the turn.

The schedule follows Europe/Amsterdam calendar days, including daylight saving.
The accent at the left of the card is neutral until 17:00, orange from 17:00
and red from 19:00 if the meal has not been marked as fed. From 18:00 the
accent and button border alternate between bright and dim in sync, once
per second, until check-off. The web respects the browser's reduced motion
preference. To check off the meal, tap **Done**. The button is visible during the day and becomes active
at 17:00. After check-off, the accent turns green and the card shows the
local check-off time until midnight. The next calendar day starts unchecked
with the other person assigned.

## Shared status in Homey

The shared configuration reads the `EnergyDeck Cat Feeding` Logic text variable.
Its version-1 value contains `anchorDate`, `anchorPerson` and the last confirmed
`fedAt` timestamp in UTC. Both clients calculate the rotation in
Europe/Amsterdam. The HomeyScript is the writer and owns the timestamp.
Both displays and the web use the same Homey variable, so a confirmed change
appears on all of them. EnergyDeck starts one of three regular Flows for
assigning Lieke, assigning Saar or checking off the meal. It displays a check-off only after reading it
back from Homey. If the read fails, the display reports the unavailable shared
state and the web disables editing until a successful read.

Create a Logic text variable named `EnergyDeck Cat Feeding` with the initial
value `{}`, or preserve the existing confirmed plan. Run
`PYTHONDONTWRITEBYTECODE=1 .venv/bin/python scripts/install-cat-feeding.py --recipient Mark`
using an installation credential with permission to set up HomeyScript and
Flows. Copy its four `HOMEY_CAT_FEEDING_*` IDs into the local display build
environment and the web deployment environment. Normal clients only need
Logic read and Flow start permissions for this feature. When no shared
variable is configured, the display uses ESPHome preferences and the web
uses local browser storage.

Once the household is using the shared state, run the installer with
`--enable-reminder`. The Homey Flow runs at 20:00 and sends the configured
recipient a push notification if the day's assigned meal is still unchecked.
A repeated check-off keeps the original timestamp. Swapping the turn keeps
the existing check-off. Existing local statuses are independent of the
initial Homey value and are not automatically imported.

The display overview has a shorter price chart and tighter spacing.
The EV charging-window strip and timing, sunshine indicators and battery
legend remain visible. The display's weather credits are on the Climate
page. See [Weather data and attribution](RAIN.md).
