import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chargingQuote, createNearbyCharging } from '../nearby-charging.mjs';
import { configuration } from '../data.mjs';
import { createApp } from '../server.mjs';

const now = Date.parse('2026-11-04T12:00:00Z');
const energy = (price, vat = 21) => ({ type: 'ENERGY', price, vat, step_size: 1 });
const tariff = (id, price, type = 'AD_HOC_PAYMENT') => ({
  id, type, party_id: 'CPO', currency: 'EUR', elements: [{ price_components: [energy(price)] }],
});
const point = (name, meters, { open = true, available = 1, ids = [], updated = now } = {}) => ({
  id: name,
  geometry: { coordinates: [5, 52 + meters / 111195] },
  properties: { address: name, cpo_id: 'CPO', open, last_updated: new Date(updated).toISOString(),
    availabilities: [{ connector_type: 'IEC_62196_T2', power_type: 'AC3', power_max: 11000, available, tariff_ids: ids }] },
});

test('includes energy, start fees, time rounding and VAT in the 20 kWh quote', () => {
  const t = tariff('one', 0.3);
  t.elements[0].price_components.push({ type: 'FLAT', price: 1, vat: 21, step_size: 1 },
    { type: 'TIME', price: 1, vat: 21, step_size: 3600 });
  assert.deepEqual(chargingQuote(t, 11000, now, 21), { cost: 10.89, energyRate: 0.363, confirmed: true });
  assert.deepEqual(chargingQuote(t, 11000, now, 21, { kwh: 17, startFee: 0.75 }),
    { cost: 9.34, energyRate: 0.363, confirmed: true });
  assert.deepEqual(chargingQuote(t, 11000, now, 21, { kwh: 18, startFee: 0.75 }),
    { cost: 9.7, energyRate: 0.363, confirmed: true });
  t.elements[0].restrictions = { min_duration: 600 };
  assert.equal(chargingQuote(t, 11000, now, 21), null);
});

test('chooses the cheapest confirmed free connector and keeps other in-radius stations visible', async () => {
  const features = [
    point('near', 20, { ids: ['near'] }),
    point('cheaper', 50, { ids: ['far'], open: false, available: 2 }),
    point('occupied', 40, { ids: ['cheap'], available: 0 }),
    point('other occupied', 60, { ids: ['cheap'], open: false, available: 0 }),
    point('unconfirmed', 70, { ids: ['unspecified'] }),
    point('unpriced', 80),
    point('stale', 90, { ids: ['cheap'], updated: now - 86400001 }),
    point('outside', 210, { ids: ['cheap'] }),
  ];
  const tariffs = [tariff('near', 0.5), tariff('far', 0.3, 'REGULAR'), tariff('cheap', 0.1),
    tariff('unspecified', 0.1, null), { ...tariff('far', 0.05), party_id: 'OTHER' }];
  let requests = 0, clock = now;
  const load = createNearbyCharging({ latitude: 52, longitude: 5 }, async url => {
    requests++;
    return url.endsWith('.gz') ? new Response(gzipSync(JSON.stringify(tariffs))) : Response.json({ features });
  }, () => clock);
  const result = await load();
  assert.equal(result.radius, 200);
  assert.equal(result.availability, 'available');
  assert.deepEqual(result.best, { name: 'cheaper', distance: 50, free: 2, cost: 7.26, energyRate: 0.363 });
  assert.equal(result.profiles.mini.sessionKwh, 39.5);
  assert.equal(result.profiles.mini.best.cost, 15.09);
  assert.equal(result.profiles.volvo.sessionKwh, 18);
  assert.equal(result.profiles.volvo.best.cost, 7.28);
  assert.equal(result.stations.length, 7);
  const stations = Object.fromEntries(result.stations.map(row => [row.name, row]));
  assert.equal(stations.occupied.status, 'occupied');
  assert.equal(stations.cheaper.status, 'available');
  assert.equal(stations.cheaper.quote.regular, true);
  assert.equal(stations['other occupied'].status, 'occupied');
  assert.equal(stations.unconfirmed.quote.confirmed, false);
  assert.equal(stations.unpriced.quote, null);
  assert.equal(stations.stale.status, 'unknown');
  assert.deepEqual(await load(), result);
  assert.equal(requests, 2);
  clock += 60000;
  assert.deepEqual((await load()).best, result.best);
  assert.equal(requests, 3, 'only availability is requested within the day');
  clock = now + 86400000;
  await load();
  assert.equal(requests, 5, 'the next day also refreshes tariffs');
});

test('only reports occupied when every compatible connector has a fresh zero count', async () => {
  const full = point('occupied', 20, { available: 0 });
  const dc = { connector_type: 'IEC_62196_T2_COMBO', power_type: 'DC', available: 1 };
  full.properties.availabilities.push(dc);
  const stale = point('stale', 40, { available: 0, updated: now - 86400000 });
  const unknown = point('unknown count', 50);
  delete unknown.properties.availabilities[0].available;
  const dcOnly = point('DC only', 60);
  dcOnly.properties.availabilities = [dc];
  const check = async features => {
    const load = createNearbyCharging({ latitude: 52, longitude: 5 },
      async () => Response.json({ features }), () => now);
    return load();
  };
  const occupied = await check([full, dcOnly]);
  assert.equal(occupied.availability, 'occupied');
  assert.equal(occupied.stations[0].status, 'occupied');
  assert.equal(occupied.profiles.mini.best, null);
  assert.equal((await check([full, stale])).availability, 'unknown');
  assert.equal((await check([full, unknown])).availability, 'unknown');
  assert.equal((await check([dcOnly])).availability, 'none');
});

test('prefers the closest free station when the cheapest totals tie', async () => {
  const features = [
    point('Further street', 90, { ids: ['same'] }),
    point('Occupied street', 10, { ids: ['cheaper'], available: 0 }),
    point('Closest street', 25, { ids: ['same'] }),
  ];
  const tariffs = [tariff('same', 0.3), tariff('cheaper', 0.2)];
  const load = createNearbyCharging({ latitude: 52, longitude: 5 }, async url => url.endsWith('.gz') ?
    new Response(gzipSync(JSON.stringify(tariffs))) : Response.json({ features }), () => now);
  const { profiles } = await load();
  for (const profile of Object.values(profiles)) {
    assert.equal(profile.best.name, 'Closest street');
    assert.equal(profile.best.distance, 25);
    assert.equal(profile.best.energyRate, 0.363);
  }
});

test('uses the configured vehicle capacities and start fee for both profiles', async () => {
  const config = configuration({
    ENERGYDECK_WEB_ACCESS_CODE: '001122', ENERGYDECK_LATITUDE: '52', ENERGYDECK_LONGITUDE: '5',
    ENERGYDECK_EV_MINI_CAPACITY_KWH: '39.5', ENERGYDECK_EV_VOLVO_CAPACITY_KWH: '22',
    ENERGYDECK_PUBLIC_START_FEE_EUR: '0.5',
  });
  const billed = tariff('one', 0.3);
  billed.elements[0].price_components[0].step_size = 1000;
  const load = createNearbyCharging(config, async url => url.endsWith('.gz') ?
    new Response(gzipSync(JSON.stringify([billed]))) :
    Response.json({ features: [point('near', 20, { ids: ['one'] })] }), () => now);
  const result = await load();
  assert.equal(result.tariffStatus, 'matched');
  assert.equal(result.startFee, 0.5);
  assert.equal(result.profiles.mini.sessionKwh, 39.5);
  assert.equal(result.profiles.mini.best.cost, 15.02);
  assert.equal(result.profiles.volvo.sessionKwh, 22);
  assert.equal(result.profiles.volvo.best.cost, 8.49);
});

test('retries a failed tariff download after five minutes', async () => {
  let clock = now, downloads = 0;
  const load = createNearbyCharging({ latitude: 52, longitude: 5 }, async url => {
    if (!url.endsWith('.gz')) return Response.json({ features: [point('near', 20, { ids: ['one'] })] });
    if (++downloads === 1) return new Response(null, { status: 503 });
    return new Response(gzipSync(JSON.stringify([tariff('one', 0.3)])));
  }, () => clock);
  assert.equal((await load()).profiles.mini.best, null);
  clock += 240000;
  assert.equal((await load()).profiles.mini.best, null);
  assert.equal(downloads, 1);
  clock += 60000;
  assert.equal((await load()).profiles.mini.best.cost, 15.09);
  assert.equal(downloads, 2);
});

test('shares the daily tariff download and keeps it across restarts without making displays wait', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'energydeck-ndw-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let clock = now, downloads = 0, availability = 0, finishDownload;
  const firstDownload = new Promise(resolve => { finishDownload = resolve; });
  const fixtures = new Response(gzipSync(JSON.stringify([tariff('one', 0.3)])));
  const fetcher = async url => {
    if (!url.endsWith('.gz')) {
      availability++;
      return Response.json({ features: [point('near', 20, { ids: ['one'] })] });
    }
    downloads++;
    return firstDownload;
  };
  const config = { latitude: 52, longitude: 5, chargingCacheFile: join(directory, 'tariffs.json') };
  const load = createNearbyCharging(config, fetcher, () => clock);
  const screens = await Promise.all([load({ waitForTariffs: false }), load({ waitForTariffs: false })]);
  assert.ok(screens.every(result => result.stations.length === 1 && result.tariffStatus === 'loading'));
  assert.equal(availability, 1);
  assert.equal(downloads, 1);
  finishDownload(fixtures);
  assert.equal((await load()).profiles.mini.best.cost, 15.09);

  clock += 60000;
  const restarted = createNearbyCharging(config, fetcher, () => clock);
  assert.equal((await restarted({ waitForTariffs: false })).profiles.volvo.best.cost, 7.28);
  assert.equal(availability, 2);
  assert.equal(downloads, 1);
});

test('device token grants access to the paginated charging read only', async t => {
  const token = 'a'.repeat(64);
  const config = configuration({ ENERGYDECK_WEB_ACCESS_CODE: '001122', ENERGYDECK_CHARGING_DISPLAY_TOKEN: token,
    ENERGYDECK_CHARGING_RADIUS_M: '300', ENERGYDECK_WEB_DEMO: 'true' });
  const stations = Array.from({ length: 12 }, (_, distance) => ({ name: 'Station', distance }));
  const profiles = Object.fromEntries([['mini', 39.5, 15.09], ['volvo', 18, 7.28]].map(([vehicle, sessionKwh, cost]) => [
    vehicle, { sessionKwh, best: { name: 'Closest street', distance: 25, cost, energyRate: 0.363, free: 1 }, stations: stations.map(station => ({
      ...station, quote: { cost, confirmed: true, regular: true },
    })) },
  ]));
  const options = [];
  const server = createApp(config, { nearbyCharging: async option => {
    options.push(option);
    return { radius: config.chargingRadius, stations, status: 'ok', profiles, tariffStatus: 'matched', availability: 'available' };
  } });
  t.after(() => server.close());
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const base = `http://127.0.0.1:${server.address().port}`;
  const profileScript = await fetch(base + '/charging-profiles.js');
  assert.equal(profileScript.status, 200);
  assert.match(await profileScript.text(), /publicStartFee = 0\.75/);
  const device = '/api/display/nearby-charging?page=2';
  assert.equal((await fetch(base + device)).status, 401);
  const headers = { Authorization: `Bearer ${token}` };
  assert.equal((await fetch(base + '/api/dashboard', { headers })).status, 401);
  const response = await fetch(base + device, { headers });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { radius: 300, status: 'ok', page: 2, pages: 3, stations: stations.slice(10) });

  const compact = await fetch(base + device + '&schema=2', { headers });
  const data = await compact.json();
  assert.equal(compact.status, 200);
  const bestStation = { name: 'Closest street', distance: 25, energyRate: 0.363 };
  assert.deepEqual(data.profiles, {
    mini: { sessionKwh: 39.5, best: 15.09, bestStation },
    volvo: { sessionKwh: 18, best: 7.28, bestStation },
  });
  assert.equal(data.tariffStatus, 'matched');
  assert.equal(data.availability, 'available');
  assert.equal(data.stations.length, 2);
  assert.deepEqual(data.stations[0], { name: 'Station', distance: 10, quotes: {
    mini: { cost: 15.09, confirmed: true, regular: true }, volvo: { cost: 7.28, confirmed: true, regular: true },
  } });
  assert.deepEqual(options, [{ waitForTariffs: true }, { waitForTariffs: false }]);
});
