# Cat feeding

The 5-inch CrowPanel and web overview have a compact card under the weather.
On first use, select the person who is responsible for today's evening meal.
Both choices are available and no initial person is configured. The card shows
today's person and tomorrow's person. Hold today's name to swap the rotation
from today onward. An existing check-off for today is preserved when swapping.
On the web, keyboard activation of the name also swaps the turn.

The schedule follows Europe/Amsterdam calendar days, including daylight saving.
The card is neutral until 17:00, orange from 17:00 and red from 19:00 if the
meal has not been marked as fed. To check off the meal, tap the button from
17:00 onwards. The card turns green and shows the local check-off time until
midnight. After midnight the other person is shown and the new day starts
unchecked.

The 5-inch stores the rotation and most recent check-off together using
ESPHome preferences, committing when a person is selected, a swap is made
or a meal is checked off. It waits for a valid clock after power-up.
The web uses local storage in the current browser and can share state between
tabs on the same origin. The display and web storage are independent.

The 5-inch overview has a shorter price chart and tighter spacing.
The EV charging-window strip and timing, sunshine indicators and battery
legend remain visible. The display's weather credits are on the Climate
page. See [Weather data and attribution](RAIN.md).
