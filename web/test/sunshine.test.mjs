import test from 'node:test';
import assert from 'node:assert/strict';
import { sunshineSeries, sunshineFraction, batterySunshine } from '../public/sunshine.js';
import { createExtrasService } from '../extras.mjs';
import { configuration } from '../data.mjs';
import { createApp } from '../server.mjs';

const now = new Date('2026-10-25T00:55:00Z');
const end = Date.parse('2026-10-25T01:00:00Z') / 1000;
const raw = () => ({ minutely_15_units: { sunshine_duration: 's' },
  minutely_15: { time: [end, end + 900], sunshine_duration: [450, 900] } });

test('sunshine refers to the preceding quarter and weights five-minute overlap across DST', () => {
  const series = sunshineSeries(raw(), now);
  assert.equal(sunshineFraction(series, now.getTime(), now.getTime() + 300000, now.getTime()), .5);
  // This five-minute interval straddles two quarters and the repeated local hour.
  assert.equal(sunshineFraction(series, end * 1000 - 150000, end * 1000 + 150000, now.getTime()), .75);
  assert.equal(sunshineFraction(series, (end + 900) * 1000, (end + 1200) * 1000, now.getTime()), null);
});

test('zero sunshine is valid; missing, stale or malformed sunshine is unknown', () => {
  const input = raw(); input.minutely_15.sunshine_duration = [0, 0];
  const series = sunshineSeries(input, now), from = now.getTime(), until = from + 300000;
  assert.equal(sunshineFraction(series, from, until, from), 0);
  assert.equal(sunshineFraction(series, from, until, from + 2700001), null);
  assert.equal(sunshineFraction(series, from, until, from - 30001), null);
  assert.equal(sunshineFraction(null, from, until, from), null);
  for (const bad of [null, -1, 901, '450']) {
    const invalid = raw(); invalid.minutely_15.sunshine_duration[0] = bad;
    assert.equal(sunshineSeries(invalid, now), null);
  }
  const gap = raw(); gap.minutely_15.time[1] += 900;
  assert.equal(sunshineSeries(gap, now), null);
  const units = raw(); units.minutely_15_units.sunshine_duration = 'minutes';
  assert.equal(sunshineSeries(units, now), null);
});

test('UTC overlap remains continuous across midnight', () => {
  const input = raw(), midnight = Date.parse('2026-10-26T00:00:00Z') / 1000;
  input.minutely_15.time = [midnight, midnight + 900];
  const current = new Date(midnight * 1000 - 150000);
  assert.equal(sunshineFraction(sunshineSeries(input, current), current.getTime(), current.getTime() + 300000, current.getTime()), .75);
});

test('two-hour summary distinguishes sunny minutes, known zero and incomplete coverage', () => {
  const start = now.getTime(), input = raw();
  input.minutely_15.time = Array.from({length:10}, (_,i) => end + i * 900);
  input.minutely_15.sunshine_duration = Array(10).fill(225);
  assert.equal(sunshineFraction(sunshineSeries(input, now), start, start + 7200000, start) * 120, 30);
  input.minutely_15.sunshine_duration.fill(0);
  assert.equal(sunshineFraction(sunshineSeries(input, now), start, start + 7200000, start), 0);
  input.minutely_15.time.length = input.minutely_15.sunshine_duration.length = 8;
  assert.equal(sunshineFraction(sunshineSeries(input, now), start, start + 7200000, start), null);
});

test('weather preserves simultaneous rain and sunshine from independent sources', async () => {
  let openMeteoRequests = 0;
  const service = createExtrasService({ latitude: 52, longitude: 5 }, async url => {
      if (String(url).includes('open-meteo')) {
        openMeteoRequests++;
        assert.equal(new URL(url).searchParams.get('minutely_15'), 'sunshine_duration');
        return new Response(JSON.stringify(raw()));
      }
      return new Response(Array.from({length:25}, (_,i) => {
        const minutes = 2 * 60 + 55 + i * 5;
        return `150|${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`;
      }).join('\n'));
    }, () => now);
  const weather = await service.weather();
  assert.ok(weather.rain.points[0].value > 0);
  assert.equal(sunshineFraction(weather.sunshine, weather.rain.points[0].time, weather.rain.points[0].time + 300000, now.getTime()), .5);
  assert.equal(openMeteoRequests, 1);
});

test('authorized display and web weather share one Open-Meteo forecast', async t => {
  const token = 'a'.repeat(64);
  const config = configuration({
    ENERGYDECK_WEB_ACCESS_CODE: '001122', ENERGYDECK_CHARGING_DISPLAY_TOKEN: token,
    ENERGYDECK_LATITUDE: '52', ENERGYDECK_LONGITUDE: '5',
  });
  let forecasts = 0, rainRequests = 0;
  const extras = createExtrasService(config, async url => {
    if (new URL(url).hostname === 'api.open-meteo.com') {
      forecasts++;
      return Response.json({ ...raw(),
        hourly: { time: [end + 7200, end + 10800], temperature_2m: [13, 19] } });
    }
    rainRequests++;
    return new Response('000|02:55');
  }, () => now);
  const server = createApp(config, { extras });
  t.after(() => server.close());
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/display/forecast`;
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal(forecasts, 0);
  const headers = { Authorization: `Bearer ${token}` };
  const displayResponse = await fetch(endpoint, { headers });
  assert.equal(displayResponse.status, 200);
  const display = await displayResponse.json();
  assert.equal(rainRequests, 0, 'the display only refreshes Open-Meteo');
  const weather = await extras.weather();
  assert.deepEqual(display, {
    schema: 1, temperature3h: 18.5, sunshine: weather.sunshine, updatedAt: now.getTime(),
  });
  assert.equal(weather.temperature3h, display.temperature3h);
  assert.equal(forecasts, 1, 'both clients used the same cached forecast');
  assert.equal(rainRequests, 1);
});

test('a failed Open-Meteo refresh retains the original timestamp and expires after 45 minutes', async () => {
  let millis = now.getTime(), requests = 0;
  const extras = createExtrasService({ latitude: 52, longitude: 5 }, async () =>
    ++requests === 1 ? Response.json(raw()) : new Response(null, { status: 503 }), () => new Date(millis));
  const first = await extras.forecast();
  assert.ok(first.sunshine);
  millis += 300000;
  assert.deepEqual(await extras.forecast(), first);
  millis += 2700000;
  assert.equal((await extras.forecast()).sunshine, null);
});

 test('battery charts prefer weather sunshine and retain longer plan coverage', () => {
  const series = sunshineSeries(raw(), now), start = now.getTime()/1000;
  assert.equal(batterySunshine(series, start, end, null, now.getTime()), .5);
  assert.equal(batterySunshine(series, start, end, 0, now.getTime()), .5);
  assert.equal(batterySunshine(series, end, end + 900, null, now.getTime()), 1);
  assert.equal(batterySunshine(series, end + 900, end + 1800, .25, now.getTime()), .25);
  assert.equal(batterySunshine(null, start, end, null, now.getTime()), null);
  assert.equal(batterySunshine(series, start, end, .25, now.getTime()+2700001), .25);
  const dark = {...series, periods:series.periods.map(p=>({...p,fraction:0}))};
  assert.equal(batterySunshine(dark, start, end, 1, now.getTime()), 0);
 });
