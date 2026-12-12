import { initializeCatFeeding } from './cat-feeding.js';
import { evChargingPlan, EvChargingActivity } from './ev-plan.js';
import { initializeDetails } from './details.js';
import { priceWindow, priceQuarter, priceTime } from './charts.js';
import { dayComparison, overviewRooms, carIconColor } from './display.js';
import { createLiveUpdates } from './live.js';
import { batteryPlanView, batteryStrategyView, batterySocView, batteryActionColor, planClock } from './battery-plan.js';
import { batterySunshine } from './sunshine.js';
import { renderForwardBattery } from './battery-forward.js';
import { chargingProfiles, publicStartFee } from './charging-profiles.js';

const $ = id => document.getElementById(id);
const translations = await fetch('/translations.json').then(response => response.json());
let language;
try { language = localStorage.getItem('energydeck-language'); } catch { /* Storage can be disabled in private browsers. */ }
if (!translations[language]) language = navigator.language.startsWith('nl') ? 'nl' : 'en';
let data = null, selected = 'today', busy = false, loginBusy = false, authGeneration = 0;
let liveRevision = 0, weatherSunshine = null;
let evActivity = new EvChargingActivity();
let nearbyCharging = null, nearbyReceivedAt = 0, nearbyPending = false, nearbyRequestedAt = 0;
async function loadNearbyCharging() {
  if (document.hidden || nearbyPending) return;
  nearbyPending = true;
  nearbyRequestedAt = Date.now();
  if (data) render();
  const generation = authGeneration;
  try {
    const response = await api('/api/nearby-charging');
    if (generation !== authGeneration) return;
    if (response.status === 401) { showLogin(); return; }
    if (!response.ok) throw new Error('nearby charging');
    const next = await response.json();
    if (generation === authGeneration) { nearbyCharging = next; nearbyReceivedAt = Date.now(); }
  } catch {
    if (generation === authGeneration) nearbyCharging = { status: 'unavailable' };
  } finally {
    nearbyPending = false;
    if (generation === authGeneration && data) render();
  }
}
const live = createLiveUpdates({
  onDashboard(next) { liveRevision++; data = next; showDashboard(); render(); },
  onUnavailable() { liveRevision++; unavailable(); },
  onUnauthorized: showLogin,
  checkSession: () => api('/api/session'),
});
const t = key => translations[language][key] || key;
const format = (value, decimals = 1) => typeof value === 'number' && Number.isFinite(value)
  ? new Intl.NumberFormat(language === 'nl' ? 'nl-NL' : 'en-GB', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value) : '—';
const text = (id, value) => { $(id).textContent = value; };
const time = value => new Intl.DateTimeFormat(language === 'nl' ? 'nl-NL' : 'en-GB', {
  timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(value));
function localDate(now) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = key => parts.find(p => p.type === key).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function translate() {
  document.documentElement.lang = language;
  document.querySelectorAll('[data-i18n]').forEach(node => { node.textContent = t(node.dataset.i18n); });
  document.querySelectorAll('[data-i18n-aria]').forEach(node => { node.setAttribute('aria-label', t(node.dataset.i18nAria)); });
  text('language', language === 'nl' ? 'EN' : 'NL');
  $('language').setAttribute('aria-label', t('language'));
  catFeeding.render();
  if (data) render();
}
let batteryHistory=null, batteryHistoryAt=0, batteryHistoryBusy=false;
async function loadBatteryHistory() {
  if(batteryHistoryBusy || Date.now()-batteryHistoryAt<240000 && (!batteryHistory || Date.now()<batteryHistory.end)) return;
  batteryHistoryBusy=true; const generation=authGeneration;
  try {
    const response=await api('/api/battery/history');
    if(generation!==authGeneration) return;
    if(response.status===401) { showLogin(); return; }
    if(!response.ok) throw new Error('history');
    const history=await response.json();
    if(generation===authGeneration) { batteryHistory=history; batteryHistoryAt=Date.now(); if(data) render(); }
  } catch { if(generation===authGeneration) { batteryHistoryAt=Date.now(); } }
  finally { batteryHistoryBusy=false; }
}
function showLogin() {
  live.stop();
  authGeneration++;
  data = null;
  evActivity = new EvChargingActivity();
  batteryHistory=null; batteryHistoryAt=0;
  nearbyCharging = null;
  nearbyReceivedAt = 0;
  nearbyRequestedAt = 0;
  details.reset();
  $('login').hidden = false;
  $('loading').hidden = true;
  $('dashboard').hidden = true;
  $('logout').hidden = true;
  $('dashboard-meta').hidden = true;
}
function showDashboard() {
  $('login').hidden = true;
  $('loading').hidden = true;
  $('dashboard').hidden = false;
  $('logout').hidden = false;
  $('dashboard-meta').hidden = false;
  catFeeding.refresh();
  if (data && !nearbyRequestedAt) loadNearbyCharging();
}
async function api(path, body) {
  return fetch(path, { method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(path === '/api/sonos/command' ? 180000 : 45000) });
}
function unavailable() {
  // Do not keep old live readings visible after a failed connection.
  const blank = { power: null, today: null, percentage: null, connected: null, charging: null, fault: null, rate: null, canStart: false };
  data = { grid: blank, solar: blank, battery: blank, charger: blank, gas: blank, rooms: [], climate: { demand: 'unknown', mode: null },
    prices: { today: null, tomorrow: null }, status: 'offline', updatedAt: null, errors: [] };
  render();
}
async function refresh() {
  if (busy || loginBusy) return;
  busy = true;
  const generation = authGeneration;
  const revision = liveRevision;
  $('refresh').disabled = true;
  try {
    const response = await api('/api/dashboard');
    if (generation !== authGeneration) return;
    if (response.status === 401) { showLogin(); return; }
    if (!response.ok) throw new Error('request');
    const next = await response.json();
    if (generation !== authGeneration) return;
    // A slower REST response must not overwrite a more recent pushed snapshot.
    if (revision !== liveRevision) return;
    data = next;
    showDashboard(); render(); loadBatteryHistory();
    if (!document.hidden) live.start();
  } catch {
    if (generation !== authGeneration || revision !== liveRevision) return;
    // Keep an actionable screen even if the first request fails.
    showDashboard(); unavailable();
  } finally { busy = false; $('refresh').disabled = false; }
}
function priceSource(day) {
  if (!day) return t('unavailable');
  return day.source === 'homey' ? 'Homey' : day.source === 'epexprijzen' ? 'EpexPrijzen.nl' : t('unknownSource');
}
function render() {
  if(data?.status!=='offline') loadBatteryHistory();
  evActivity.observe(data.charger,Date.parse(data.updatedAt)/1000);
  data.battery.history=batteryHistory;
  const now = new Date();
  text('date', new Intl.DateTimeFormat(language === 'nl' ? 'nl-NL' : 'en-GB', {
    timeZone: 'Europe/Amsterdam', weekday: 'long', day: 'numeric', month: 'long',
  }).format(now));
  text('connection', t(data.status));
  $('connection').className = `status ${data.status === 'offline' ? 'offline' : data.status !== 'online' ? 'warning' : ''}`;
  const notice = data.demo ? 'demoNotice' : data.status === 'partial' ? 'partialNotice' :
    data.status === 'unconfigured' ? 'unconfiguredNotice' : data.status === 'offline' ? 'offlineNotice' : null;
  $('notice').hidden = !notice;
  text('notice', notice ? t(notice) : '');
  // Browser-side expiry also prevents yesterday's "current" price after midnight.
  const today = data.prices.today?.date === localDate(now) ? data.prices.today : null;
  const quarter = today ? priceQuarter(today, now) : 0;
  text('price-now', format(today?.values[quarter]));
  const periodTime = q => priceTime(today.start + q * 900000, today.values.length !== 96);
  text('price-period', today ? `${periodTime(quarter)} – ${periodTime(quarter + 1)} · ${t('currentQuarter')}` : t('unavailable'));
  text('price-source', priceSource(today));
  text('electricity-day', format(data.grid.today));
  text('solar-day', format(data.solar.today));
  text('gas-day', format(data.gas.today, 2));
  text('battery-level', data.battery.percentage === null ? '—' : `${format(data.battery.percentage, 0)}%`);
  $('battery-progress').value = data.battery.percentage ?? 0;
  text('battery-power', data.battery.power === null ? '—' : `${format(Math.abs(data.battery.power), 0)} W`);
  const batteryStatus = data.battery.power === null ? 'unavailable' : data.battery.power < -25 ? 'charging' : data.battery.power > 25 ? 'discharging' : 'standby';
  text('battery-status', t(batteryStatus));
  $('battery-status').dataset.state = batteryStatus;
  const view = batteryPlanView(data.battery.plan, now), plan = view.plan;
  text('battery-energy', plan && data.battery.percentage !== null ? `${format(plan.capacityKwh * data.battery.percentage / 100)} / ${format(plan.capacityKwh)} kWh` : '—');
  if (plan?.version === 2) renderForwardBattery(view, t, now);
  else {
    $('battery-goal').dataset.batteryAction = '';
    $('battery-plan-status').dataset.batteryAction = plan?.enabled && ['grid-top-up','solar-and-reserve'].includes(plan.phase) ? 'charge' : '';
    text('battery-goal', plan?.enabled ? `${t('batteryGoal')} ${planClock(plan.deadlineMinute)}` : '—');
    text('battery-plan-status', `${t(view.label).replace('{time}', planClock(plan?.deadlineMinute ?? null))}${view.label === 'batteryPlanSolar' && plan?.startMinute !== null ? ` ${planClock(plan.startMinute)}` : ''}`);
    text('battery-plan-rate', plan?.enabled ? `${t('batteryPlanRate')} ${format(plan.topUpW / 1000)} kW` : '');
    if(plan?.execution) {
      text('battery-goal',t('batteryControlPaused'));
      text('battery-plan-status',t('batteryControl'+plan.execution.reason));
      text('battery-plan-rate',`${t('batteryRequested')} ${format(plan.execution.targetW,0)} W`);
    }
  }
  const charger = data.charger;
  const carColor=carIconColor(data,now.getTime());
  document.querySelector('.charger-panel').dataset.carColor=carColor;
  const chargeState = charger.connected === false ? 'disconnected' : charger.fault === true ? 'fault' :
    charger.connected !== true || charger.charging === null || charger.fault !== false ? 'unavailable' : charger.charging ? 'charging' : charger.complete ? 'chargeComplete' : 'connected';
  text('charger-status', t({connected:'evConnectedStatus',charging:'evChargingStatus',fault:'evFaultStatus'}[chargeState] || chargeState));
  $('rooms').replaceChildren();
  if (!data.rooms.length) {
    const p = document.createElement('p'); p.className = 'empty'; p.textContent = t(data.status === 'offline' ? 'unavailable' : 'noRooms'); $('rooms').append(p);
  }
  overviewRooms(data.rooms,data.climate).forEach(room => {
    const node = document.createElement('div');
    node.className = `room${data.climate?.mode && data.climate?.demand !== 'off' && room.temperature !== null && room.target !== null && room.target - room.temperature > .05 ? ' heating' : ''}`;
    const name = document.createElement('span'); name.textContent = room.name;
    const measured = document.createElement('strong'); measured.textContent = room.temperature === null ? '—' : `${format(room.temperature)}°`;
    const target = document.createElement('small'); target.textContent = `${t('target')} ${room.target === null ? '—' : `${format(room.target)} °C`}`;
    node.append(name, measured, target); $('rooms').append(node);
  });
  text('updated', data.updatedAt ? `${t('updated')} ${time(data.updatedAt)} · EnergyDeck` : 'EnergyDeck');
  const nextDate=new Date(`${localDate(now)}T12:00:00Z`);nextDate.setUTCDate(nextDate.getUTCDate()+1);
  const nextPrices=data.prices.tomorrow?.date===nextDate.toISOString().slice(0,10)?data.prices.tomorrow:null;
  const evPlan = evChargingPlan([today, nextPrices]);
  renderNearbyCharging(today?.values[quarter], evPlan, now);
  drawChart(today, quarter);
  details.dashboard(data);
}
function renderNearbyCharging(currentPrice, plan, now) {
  const euro = value => `€ ${format(value, 2)}`;
  const amount = value => Number.isFinite(value) ? euro(value) : '—';
  const status = nearbyCharging?.status ?? (nearbyPending ? 'loading' : 'idle');
  const fresh = Date.now() - nearbyReceivedAt < 90000;
  const future = plan.windows.filter(window => window.from > now.getTime() / 1000)
    .reduce((best, window) => !best || window.cost < best.cost ? window : best, null);
  const profiles = nearbyCharging?.profiles;
  const homeRate = Number.isFinite(currentPrice) ? currentPrice / 100 : NaN;
  const laterRate = future ? future.cost / 24 / 100 : NaN;
  const waitAtHome = Number.isFinite(laterRate) && (!Number.isFinite(homeRate) || laterRate < homeRate);
  const homeAlternative = waitAtHome ? laterRate : homeRate;
  const rate = value => `€ ${format(value, 3)}/kWh`;
  const cars = [['mini', 'Mini'], ['volvo', 'Volvo']].map(([vehicle, label]) => {
    const quotes = profiles?.[vehicle];
    const kwh = quotes?.sessionKwh ?? chargingProfiles[vehicle].kwh;
    const best = fresh ? quotes?.best : null;
    const cheaper = Number.isFinite(homeRate) && Math.round((homeAlternative * kwh - best?.cost) * 100) > 0;
    const station = best?.name && Number.isFinite(best.energyRate) ? `${rate(best.energyRate)} · ${best.name}` : '';
    text(`nearby-charging-${vehicle}-summary`, `${label} · ${t('nearbyChargingProfileSummary').replace('{kwh}', new Intl.NumberFormat(language === 'nl' ? 'nl-NL' : 'en-GB', { maximumFractionDigits: 3 }).format(kwh))
      .replace('{now}', amount(homeRate * kwh)).replace('{later}', amount(laterRate * kwh)).replace('{public}', amount(best?.cost))}${station ? ` · ${station}` : ''}`);
    return { label, best, cheaper, hasStation: Boolean(station) };
  });
  const [mini, volvo] = cars;
  const anyQuote = cars.some(car => car.best);
  const publicCheaper = cars.some(car => car.cheaper);
  const availability = fresh ? (nearbyCharging?.availability ?? (anyQuote ? 'available' : 'unknown')) : 'unknown';
  const canCompare = Number.isFinite(homeRate) && availability === 'available';

  let advice = 'Mini & Volvo';
  if (canCompare && mini.best && volvo.best && mini.cheaper === volvo.cheaper) {
    advice += ` > ${t(publicCheaper ? 'evPublicCheaper' : 'evHomeShort')}`;
  } else if (canCompare && anyQuote) {
    advice = cars.map(car => `${car.label} ${car.best ? t(car.cheaper ? 'evPublicShort' : 'evHomeShort') : '—'}`).join(' / ');
  } else if (['occupied', 'none'].includes(availability) && Number.isFinite(homeAlternative)) {
    advice += ` > ${t('evHomeShort')}`;
  }
  text('ev-advice', advice);
  $('ev-advice').classList.toggle('charging-savings', publicCheaper);

  const shortRate = value => `${format(value * 100, 1)} ct/kWh`;
  let station, stationRate = '';
  if (availability !== 'available') {
    station = t({ occupied: 'evStationsOccupied', none: 'evNoStation' }[availability] ?? 'evAvailabilityUnknown');
  } else if (mini.hasStation && volvo.hasStation &&
             (mini.best.name !== volvo.best.name || mini.best.energyRate !== volvo.best.energyRate) &&
             mini.cheaper === volvo.cheaper) {
    station = t('evStationVaries');
  } else {
    const offer = (cars.find(car => car.cheaper && car.hasStation) || cars.find(car => car.hasStation))?.best;
    if (offer) {
      station = `${t('evPublicShort')}: ${offer.name}`;
      stationRate = shortRate(offer.energyRate);
    } else {
      station = t(nearbyCharging?.tariffStatus === 'loading' ? 'nearbyChargingLoadingRates' : 'evPublicRateUnknown');
    }
  }
  text('ev-station', station);
  text('ev-station-rate', stationRate);
  $('ev-station-rate').hidden = !stationRate;
  const hasHomeRate = Number.isFinite(homeAlternative);
  text('ev-home-alternative', hasHomeRate
    ? waitAtHome ? t('evHomeLater').replace('{time}', time(future.from * 1000)) : t('evHomeNow')
    : t('evHomeUnknown'));
  text('ev-home-rate', hasHomeRate ? shortRate(homeAlternative) : '');
  $('ev-home-rate').hidden = !hasHomeRate;
  $('nearby-charging-icon').toggleAttribute('hidden', !publicCheaper);
  text('nearby-charging-note', t('nearbyChargingSessionNote').replace('{fee}', euro(nearbyCharging?.startFee ?? publicStartFee)));
  const stations = profiles?.mini?.stations ?? [];
  const haveQuotes = stations.some(({ quote }) => quote) || profiles?.volvo?.stations.some(({ quote }) => quote);
  let statusText = t(`nearbyCharging_${status}`);
  if (status === 'ok') {
    statusText = t(stations.length ? 'nearbyChargingRadius' : 'nearbyChargingEmpty').replace('{radius}', nearbyCharging.radius);
    if (stations.length && !haveQuotes && !nearbyPending)
      statusText = t(nearbyCharging.tariffStatus === 'unavailable' ? 'nearbyChargingDownloadFailed' : 'nearbyChargingNoMatch');
  }
  text('nearby-charging-status', statusText);
  const list = $('nearby-charging-list');
  list.dataset.stale = fresh ? '' : 'true';
  list.replaceChildren(...stations.map(({ name, distance, status, quote }, index) => {
    const row = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = `${name} · ${distance} m`;
    const detail = document.createElement('span');
    const volvo = profiles.volvo?.stations[index]?.quote;
    const quotes = [quote, volvo].filter(Boolean);
    const amounts = quotes.length ? [
      `Mini ${amount(quote?.cost)}`, `Volvo ${amount(volvo?.cost)}`,
      t(quotes.some(value => !value.confirmed) ? 'nearbyChargingUnconfirmed' :
        quotes.every(value => value.regular) ? 'nearbyChargingRegular' : 'nearbyChargingAdHoc'),
    ].join(' · ') : t('nearbyChargingUnknownPrice');
    detail.textContent = `${t(`nearbyCharging_${fresh ? status : 'unknown'}`)} · ${amounts}`;
    row.append(title, detail);
    return row;
  }));
}
function svgNode(tag, attributes, label) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));
  if (label !== undefined) node.textContent = label;
  return node;
}
function drawChart(today, quarter) {
  const chart = $('price-chart'); chart.replaceChildren();
  const chartWidth = Math.max(280, chart.clientWidth || 720);
  chart.setAttribute('viewBox', `0 0 ${chartWidth} 326`);
  $('today').setAttribute('aria-pressed', String(selected === 'today'));
  $('tomorrow').setAttribute('aria-pressed', String(selected === 'tomorrow'));
  const tomorrowDate = new Date(`${localDate(new Date())}T12:00:00Z`);
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  const tomorrow = data.prices.tomorrow?.date === tomorrowDate.toISOString().slice(0, 10) ? data.prices.tomorrow : null;
  const comparison = dayComparison(today, tomorrow);
  $('tomorrow-comparison').hidden = !comparison;
  $('tomorrow-comparison').className = `tomorrow-comparison ${comparison?.label || ''}`;
  text('tomorrow-comparison', comparison ? `${t(comparison.label)}${comparison.label === 'tomorrowEqual' ? '' : ` · ${comparison.difference > 0 ? '+' : '−'}${format(Math.abs(comparison.difference))} ct ${t('average').toLowerCase()}`}` : '');
  const day = selected === 'today' ? today : tomorrow;
  $('chart-empty').hidden = !!day;
  // SVG elements do not implement HTMLElement.hidden; set the attribute for our CSS rule.
  chart.toggleAttribute('hidden', !day);
  for (const id of ['price-min', 'price-avg', 'price-max', 'cheapest-period']) text(id, '—');
  text('chart-date', day ? new Intl.DateTimeFormat(language === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'Europe/Amsterdam' }).format(new Date(`${day.date}T12:00:00Z`)) : '');
  const warning = day && (day.cached || day.source !== 'homey');
  $('chart-warning').hidden = !warning;
  text('chart-warning', warning ? `${day.cached ? t('cachedPrices') : day.source === 'epexprijzen' ? t('reservePrices') : t('unknownSource')} · ${t('priceWarning')}` : '');
  text('price-strategy-caption', '');
  $('price-strategy-legend').hidden = true;
  if (!day) return;
  const window = priceWindow(day, selected === 'today' ? tomorrow : null, quarter);
  text('price-min', format(window.minimum)); text('price-avg', format(window.average)); text('price-max', format(window.maximum));
  const withOffset = day.values.length !== 96 || window.offset && tomorrow.values.length !== 96;
  const windowTime = q => {
    const stamp = window.start + q * 900000;
    return `${priceTime(stamp, withOffset)}${window.offset && stamp >= day.end ? ` ${t('tomorrow')}` : ''}`;
  };
  text('cheapest-period', `${windowTime(window.cheapest)} – ${windowTime(window.cheapest + 12)}`);
  if (window.offset) text('chart-date', `${t('today')} 12:00 → ${t('tomorrow')} 12:00`);
  if (window.offset && (tomorrow.cached || tomorrow.source !== 'homey')) { $('chart-warning').hidden = false; text('chart-warning', t('priceWarning')); }
  const low = Math.min(0, window.minimum), high = Math.max(1, window.maximum), range = high - low;
  const y = value => 154 - (value - low) / range * 140;
  const left = 32, width = chartWidth - left - 4, step = width / window.values.length;
  [high, (high + low) / 2, low].forEach(value => {
    chart.append(svgNode('line', { x1: left, y1: y(value), x2: chartWidth, y2: y(value), class: 'chart-grid' }),
      svgNode('text', { x: 0, y: y(value) + 3 }, format(value, 0)));
  });
  chart.append(svgNode('line', { x1: left, y1: y(0), x2: chartWidth, y2: y(0), class: 'zero-line' }));
  window.values.forEach((value, i) => {
    const height = Math.max(1, Math.abs(y(value) - y(0)));
    const rect = svgNode('rect', { x: left + i * step, y: value >= 0 ? y(value) : y(0), width: Math.max(1, step - .8), height, rx: 1,
      class: `price-bar ${value <= window.minimum + (window.maximum - window.minimum) * .33 ? 'low-price' : value >= window.minimum + Math.max(.001, window.maximum - window.minimum) * .66 ? 'high-price' : 'mid-price'} ${i >= window.cheapest && i < window.cheapest + 12 ? 'cheap-bar' : ''} ${selected === 'today' && i + window.offset === quarter ? 'current-bar' : ''}` });
    rect.append(svgNode('title', {}, `${windowTime(i)} · ${format(value)} ct/kWh`)); chart.append(rect);
  });
  [0, .25, .5, .75, 1].forEach(fraction => chart.append(svgNode('text', {
    x: left + fraction * width, y: 180, 'text-anchor': fraction === 1 ? 'end' : fraction === 0 ? 'start' : 'middle',
  }, priceTime(window.start + Math.round(fraction * window.values.length) * 900000))));
  const from = window.start / 1000, until = from + window.values.length * 900;
  const evPlan=evChargingPlan([today,tomorrow]);
  const evNow=Date.now()/1000;
  const evCharger={...data.charger,observedAt:Date.parse(data.updatedAt)/1000};
  const ex=at=>left+(Math.max(from,Math.min(until,at))-from)/(until-from)*width;
  const nextEv=evPlan.windows.find(w=>w.until>evNow);
  const evStamp=at=>new Intl.DateTimeFormat(language==='nl'?'nl-NL':'en-GB', {
    timeZone:'Europe/Amsterdam',hour:'2-digit',minute:'2-digit',
    ...(localDate(new Date(at*1000))===localDate(new Date())?{}:{day:'2-digit',month:'2-digit'})
  }).format(new Date(at*1000));
  chart.append(svgNode('text',{x:left,y:199},nextEv
    ?t('evPlanOverview').replace('{from}',evStamp(nextEv.from)).replace('{until}',priceTime(nextEv.until*1000))
    :t('evPlanUnknown')));
  chart.append(svgNode('rect',{x:left,y:207,width,height:10,fill:'#26362d'}));
  for(const q of evPlan.slots) {
    if(q.until<=from || q.from>=until)continue;
    const state=evActivity.state(evPlan,q,evCharger,evNow);
    const color=state==='charging'?'#f29a38':state==='planned'?'#48bd70':state==='allow'?'#3aa7d8':'#617064';
    const mark=svgNode('rect',{x:ex(q.from)+.5,y:207.5,width:Math.max(.5,ex(q.until)-ex(q.from)-1),height:9,
      fill:color,stroke:color,'stroke-width':1,'data-ev-state':state});
    mark.append(svgNode('title',{},`${priceTime(q.from*1000)} · ${t({allow:'evPlanAllow',wait:'evPlanOutside',planned:'evPlanPlanned',charging:'evPlanCharging'}[state])}`));chart.append(mark);
  }
  const strategy = batteryStrategyView(data.battery.plan, from, until);
  chart.append(svgNode('text',{x:left,y:230},t('batteryOverview')));
  const soc=batterySocView(batteryHistory,data.battery.plan,from,until,data.battery.percentage);
  if (strategy?.points.length || soc.measured.length) {
    $('price-strategy-legend').hidden = false;
    const x = at => left + (Math.max(from,Math.min(until,at)) - from) / (until - from) * width;
    const sy = soc => 315 - soc / 100 * 76;
    for (const soc of [0, 100]) chart.append(svgNode('text', {x:0, y:sy(soc)+3, class:'strategy-percent'}, `${soc}%`));
    for (const q of strategy?.segments || []) {
      const w = Math.max(.5, x(q.until) - x(q.from));
      const color = batteryActionColor(q.action);
      const phase = svgNode('rect', {x:x(q.from), y:239, width:w, height:76, fill:color, opacity:.18});
      phase.append(svgNode('title', {}, `${priceTime(q.from*1000)} · ${t(`batteryAction${q.action}`)} · ${format(q.socFrom)}–${format(q.socTo)}%`));
      chart.append(phase);
      const sun = batterySunshine(weatherSunshine, q.from, q.until, q.sun);
      if (sun !== null) chart.append(svgNode('rect', {x:x(q.from), y:231, width:sun > 0 ? Math.max(1,w*sun) : w, height:sun > 0 ? 6 : 2, fill:sun > 0 ? '#ffd35a' : '#34443a'}));
    }
    for(const [a,b] of soc.measured) chart.append(svgNode('line',{x1:x(a.at),x2:x(b.at),y1:sy(a.soc),y2:sy(b.soc),stroke:'#48bd70','stroke-width':2}));
    chart.append(svgNode('polyline', {points:soc.predicted.map(p=>`${x(p.at)},${sy(p.soc)}`).join(' '), fill:'none', stroke:'#48bd70', 'stroke-width':2,'stroke-dasharray':'4 3'}));
    const epoch=Date.now()/1000;
    if (epoch>=from && epoch<until) chart.append(svgNode('line', {x1:x(epoch),x2:x(epoch),y1:235,y2:315,stroke:'#eef6f0','stroke-width':1}));
  }
}
$('language').addEventListener('click', () => {
  language = language === 'nl' ? 'en' : 'nl';
  try { localStorage.setItem('energydeck-language', language); } catch { /* Preference only; never store authentication in localStorage. */ }
  translate();
});
$('login-form').addEventListener('submit', async event => {
  event.preventDefault(); if (loginBusy) return;
  loginBusy = true; $('login-button').disabled = true; text('login-button', t('loggingIn')); text('login-error', '');
  try {
    const response = await api('/api/login', { code: $('access-code').value });
    $('access-code').value = '';
    if (!response.ok) {
      const body = await response.json();
      text('login-error', t(['invalidCode', 'rateLimited', 'sessionLimit'].includes(body.error) ? body.error : 'loginFailed'));
      return;
    }
    const session = await api('/api/session');
    if (!session.ok) { text('login-error', t('cookieFailed')); return; }
    loginBusy = false; await refresh();
  } catch { text('login-error', t('loginFailed')); }
  finally { loginBusy = false; $('login-button').disabled = false; text('login-button', t('login')); }
});
$('logout').addEventListener('click', async () => {
  $('logout').disabled = true;
  try { const response = await api('/api/logout', {}); if (response.ok) { showLogin(); $('access-code').focus(); } }
  catch { text('notice', t('offlineNotice')); $('notice').hidden = false; }
  finally { $('logout').disabled = false; }
});
$('refresh').addEventListener('click', refresh);
for (const day of ['today', 'tomorrow']) $(day).addEventListener('click', () => { selected = day; if (data) render(); });
const details = initializeDetails({ api, t, format, time, svgNode, onUnauthorized: showLogin, onRefresh: refresh, onSunshine(series) { weatherSunshine = series; if (data) render(); } });
for (const id of ['status-car', 'nearby-charging-home', 'nearby-charging-link', 'nearby-charging-refresh']) {
  $(id).addEventListener('click', () => {
    $('nearby-charging').scrollIntoView();
    loadNearbyCharging();
  });
}
const catFeeding = initializeCatFeeding($('cat-feeding'), t, api);
translate();
await refresh();
setInterval(() => {
  if (data && !document.hidden) {
    if (Date.now() - nearbyRequestedAt >= 60000) loadNearbyCharging();
    if (!live.connected) refresh();
    else if (nearbyReceivedAt && Date.now() - nearbyReceivedAt >= 90000 &&
      !$("nearby-charging-list").dataset.stale) render();
  }
}, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) live.stop();
  else if (data) refresh();
});
window.addEventListener('pagehide', () => live.stop());
window.addEventListener('pageshow', () => { if (data && !document.hidden) live.start(); });
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (data) render(); }, 150); });
