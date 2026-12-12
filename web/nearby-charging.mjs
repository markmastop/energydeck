import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { JSONParser } from '@streamparser/json';
import { boundedFetch, singleFlight } from './net.mjs';
import { chargingProfiles, publicStartFee } from './public/charging-profiles.js';

const locationsUrl = 'https://dotnl.ndw.nu/api/rest/geojson/dynamic-road-status/charge-point-data/v1/features';
const tariffsUrl = 'https://opendata.ndw.nu/charging_point_tariffs_ocpi.json.gz';
const earthRadius = 6371000;
const daily = 86400000;
const tariffCacheLimit = 2 * 1024 * 1024;
const legacySession = { kwh: 20 };
const maxAcKw = 11;
const radians = degrees => degrees * Math.PI / 180;
const tariffKey = (party, id) => JSON.stringify([party, id]);
const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' });

export function chargingQuote(tariff, watts, now, fallbackVat, { kwh: sessionKwh, startFee } = legacySession) {
  if (tariff?.currency !== 'EUR' || ![null, undefined, 'AD_HOC_PAYMENT', 'REGULAR'].includes(tariff.type) ||
      tariff.min_price || tariff.max_price || tariff.elements?.length !== 1) return null;
  const seconds = sessionKwh / Math.min(watts / 1000, maxAcKw) * 3600;
  const until = now + seconds * 1000;
  if (!(seconds > 0 && Number.isFinite(seconds))) return null;
  if (tariff.start_date_time && !(Date.parse(tariff.start_date_time) <= now) ||
      tariff.end_date_time && !(Date.parse(tariff.end_date_time) > until)) return null;
  const { price_components: components, restrictions } = tariff.elements[0] ?? {};
  // Date bounds can be checked for the whole session. Conditional or tiered
  // pricing requires a full OCPI calculation, so leave those quotes unknown.
  if (restrictions && (Object.entries(restrictions).some(([key, value]) =>
    value != null && key !== 'start_date' && key !== 'end_date') ||
    restrictions.start_date && localDate.format(now) < restrictions.start_date ||
    restrictions.end_date && localDate.format(until) >= restrictions.end_date)) return null;
  if (!Array.isArray(components) || !components.length) return null;
  let cost = startFee ?? 0, energyRate = null, confirmed = ['AD_HOC_PAYMENT', 'REGULAR'].includes(tariff.type);
  const types = new Set();
  for (const { type, price, vat, step_size: step } of components) {
    // A configured driver session fee replaces the operator's reported flat fee.
    if (type === 'FLAT' && startFee != null) continue;
    if (!Number.isFinite(price) || price < 0 || !Number.isInteger(step) || step < 1 ||
        vat != null && (!Number.isFinite(vat) || vat < 0) || types.has(type)) return null;
    types.add(type);
    if (price && vat == null) confirmed = false;
    const gross = price * (1 + (vat ?? fallbackVat) / 100);
    if (type === 'ENERGY') {
      energyRate = gross;
      cost += gross * Math.ceil(Math.round(sessionKwh * 1000) / step) * step / 1000;
    } else if (type === 'TIME') {
      cost += gross * Math.ceil(seconds / step) * step / 3600;
    } else if (type === 'FLAT') cost += gross;
    else if (type !== 'PARKING_TIME' || price !== 0) return null;
  }
  return { cost: Math.round(cost * 100) / 100, energyRate, confirmed, ...(tariff.type === 'REGULAR' ? { regular: true } : {}) };
}

async function readTariffs(keys, fetcher) {
  const response = await fetcher(tariffsUrl, { signal: AbortSignal.timeout(25000), redirect: 'error' });
  if (!response.ok || !response.body) throw new Error('NDW tariffs unavailable');
  const matches = new Map();
  const parser = new JSONParser({ paths: ['$.*'], keepStack: false });
  parser.onValue = ({ value }) => {
    const key = tariffKey(value.party_id, value.id);
    if (keys.has(key)) matches.set(key, value);
  };
  await pipeline(Readable.fromWeb(response.body), createGunzip(), async source => {
    let size = 0;
    for await (const chunk of source) {
      size += chunk.length;
      if (size > 192 * 1024 * 1024) throw new Error('NDW tariffs too large');
      parser.write(chunk);
    }
    if (!parser.isEnded) parser.end();
  });
  return matches;
}

async function restoreTariffs(file, clock) {
  try {
    const data = await readFile(file, 'utf8');
    if (Buffer.byteLength(data) > tariffCacheLimit) return null;
    const { refreshedAt, entries } = JSON.parse(data);
    if (!Number.isFinite(refreshedAt) || refreshedAt > clock() || clock() - refreshedAt >= 7 * daily ||
        !Array.isArray(entries) || !entries.every(item => Array.isArray(item) && typeof item[0] === 'string' && item[1])) return null;
    return { refreshedAt, tariffs: new Map(entries) };
  } catch {
    // A missing or unreadable cache does not prevent live prices.
    return null;
  }
}

async function storeTariffs(file, refreshedAt, tariffs) {
  const snapshot = JSON.stringify({ refreshedAt, entries: [...tariffs] });
  if (Buffer.byteLength(snapshot) > tariffCacheLimit) return;
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, snapshot, { mode: 0o600, flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

function distanceFrom(latitude, longitude, lat, lon) {
  const h = Math.sin(radians(lat - latitude) / 2) ** 2 +
    Math.cos(radians(latitude)) * Math.cos(radians(lat)) * Math.sin(radians(lon - longitude) / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(h)));
}

const byCost = (a, b) => a.cost - b.cost;
export function createNearbyCharging(config, fetcher = fetch, clock = Date.now) {
  const { latitude, longitude, chargingRadius: radius = 200 } = config;
  const sessions = Object.entries(chargingProfiles).map(([vehicle, { kwh }]) =>
    [vehicle, { kwh: config.chargingKwh?.[vehicle] ?? kwh, startFee: config.chargingStartFee ?? publicStartFee }]);
  let tariffCache = new Map(), nextTariffCheck = 0, expires = 0, pendingTariffs = null, tariffUnavailable = false;
  const cacheReady = config.chargingCacheFile && !config.demo ? restoreTariffs(config.chargingCacheFile, clock).then(snapshot => {
    if (!snapshot) return;
    tariffCache = snapshot.tariffs;
    nextTariffCheck = snapshot.refreshedAt + daily;
    expires = snapshot.refreshedAt + 7 * daily;
  }) : null;

  const loadLocations = singleFlight(async () => {
    const latDelta = radius / earthRadius * 180 / Math.PI;
    const lonDelta = latDelta / Math.cos(radians(latitude));
    const bbox = [longitude - lonDelta, latitude - latDelta, longitude + lonDelta, latitude + latDelta]
      .map(value => value.toFixed(7)).join(',');
    const { body } = await boundedFetch(`${locationsUrl}?bbox=${bbox}`, {}, fetcher, 2 * 1024 * 1024);
    const { features } = JSON.parse(body);
    if (!Array.isArray(features) || features.length >= 1000) throw new Error('Incomplete NDW locations');
    return features.flatMap(({ id, geometry, properties }) => {
      const [lon, lat] = geometry?.coordinates ?? [];
      if (!properties || !Number.isFinite(lat) || !Number.isFinite(lon)) return [];
      const distance = distanceFrom(latitude, longitude, lat, lon);
      return distance <= radius ? [{ id, properties, distance }] : [];
    });
  }, 60000, clock);

  async function refreshTariffs(keys) {
    await cacheReady;
    if (pendingTariffs) return pendingTariffs;
    const now = clock();
    if (!keys.size || now < nextTariffCheck) return;
    pendingTariffs = readTariffs(keys, fetcher).then(async tariffs => {
      tariffCache = tariffs;
      tariffUnavailable = false;
      nextTariffCheck = now + daily;
      expires = now + 7 * daily;
      if (config.chargingCacheFile) {
        try {
          await storeTariffs(config.chargingCacheFile, now, tariffs);
        } catch {
          console.warn('Could not persist the EnergyDeck charging tariff cache');
        }
      }
    }).catch(() => {
      // Keep the last successful tariff snapshot while retrying a failed download.
      nextTariffCheck = clock() + 300000;
      tariffUnavailable = true;
    }).finally(() => { pendingTariffs = null; });
    return pendingTariffs;
  }

  return async ({ waitForTariffs = true } = {}) => {
    const base = { radius, sessionKwh: legacySession.kwh, stations: [], best: null,
      profiles: Object.fromEntries(sessions.map(([vehicle, { kwh }]) => [vehicle, { sessionKwh: kwh, stations: [], best: null }])),
      startFee: sessions[0][1].startFee };
    if (config.demo || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        Math.abs(latitude) >= 89 || Math.abs(longitude) > 180) return { ...base, status: 'unconfigured' };
    try {
      const locations = await loadLocations();
      const now = clock();
      const nearby = locations.map(({ properties, ...location }) => {
        const groups = (properties.availabilities ?? []).filter(group =>
          group.connector_type === 'IEC_62196_T2' && ['AC1', 'AC2', 'AC3'].includes(group.power_type));
        const statusAge = now - Date.parse(properties.last_updated);
        const statusKnown = statusAge >= 0 && statusAge < daily;
        // An open flag can be false even with free connectors. Use fresh counts
        // for the compatible AC groups, so unrelated connectors do not mask occupancy.
        const status = !statusKnown ? 'unknown' : groups.some(group => group.available > 0) ? 'available' :
          groups.length && groups.every(group => group.available === 0) ? 'occupied' : 'unknown';
        return { ...location, properties, groups, status };
      });
      const compatible = nearby.filter(location => location.groups.length > 0);
      const availability = !compatible.length ? 'none' :
        compatible.some(location => location.status === 'available') ? 'available' :
        compatible.every(location => location.status === 'occupied') ? 'occupied' : 'unknown';
      const keys = new Set(compatible.flatMap(({ properties, groups }) =>
        groups.flatMap(group => (group.tariff_ids ?? []).map(id => tariffKey(properties.cpo_id, id)))));
      await cacheReady;
      const refresh = refreshTariffs(keys);
      if (waitForTariffs) await refresh;
      function compareStations(session) {
        const stations = nearby.map(({ id, properties: p, distance, groups, status }) => {
          const quotes = [], availableQuotes = [];
          for (const group of groups) {
            const groupQuotes = [];
            for (const id of group.tariff_ids ?? []) {
              const tariff = clock() < expires ? tariffCache.get(tariffKey(p.cpo_id, id)) : null;
              const quote = chargingQuote(tariff, group.power_max, now, config.vat ?? 21, session);
              if (!quote) continue;
              quotes.push(quote);
              if (quote.confirmed && quote.energyRate != null) groupQuotes.push(quote);
            }
            const cheapest = groupQuotes.sort(byCost)[0];
            if (status === 'available' && group.available > 0 && cheapest)
              availableQuotes.push({ quote: cheapest, free: group.available });
          }
          quotes.sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || byCost(a, b));
          availableQuotes.sort((a, b) => byCost(a.quote, b.quote));
          const offer = availableQuotes[0]?.quote;
          const free = offer ? availableQuotes.filter(({ quote }) =>
            quote.cost === offer.cost && quote.energyRate === offer.energyRate && quote.regular === offer.regular)
            .reduce((sum, group) => sum + group.free, 0) : 0;
          return {
            name: String(p.address || p.operator_name || id || '').slice(0, 88),
            distance: Math.round(distance), status, quote: offer ?? quotes[0] ?? null,
            availableQuote: offer, free,
          };
        });
        stations.sort((a, b) => a.distance - b.distance);
        const best = stations.filter(row => row.availableQuote)
          .sort((a, b) => byCost(a.availableQuote, b.availableQuote) || a.distance - b.distance)[0];
        return { sessionKwh: session.kwh, stations: stations.map(({ availableQuote, free, ...station }) => station),
          best: best ? { name: best.name, distance: best.distance, free: best.free, cost: best.availableQuote.cost, energyRate: best.availableQuote.energyRate } : null };
      }
      const profiles = Object.fromEntries(sessions.map(([vehicle, session]) => [vehicle, compareStations(session)]));
      const tariffStatus = [...tariffCache.keys()].some(key => keys.has(key)) && clock() < expires ? 'matched' :
        !waitForTariffs && keys.size && now >= nextTariffCheck ? 'loading' :
        tariffUnavailable ? 'unavailable' : 'unmatched';
      return { ...base, status: 'ok', ...compareStations(legacySession), profiles, tariffStatus, availability };
    } catch {
      return { ...base, status: 'unavailable' };
    }
  };
}
