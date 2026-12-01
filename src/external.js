// External APIs (IS 403): two free, keyless public services, called only from the server.
//
// Why these two:
// - Exchange rates (ExchangeRate-API's open endpoint, https://open.er-api.com): SRCA's businesses, pitches
//   and field reports are in Solomon Islands dollars (SBD), but most donors think in US dollars. A daily
//   USD→SBD rate lets the site show "≈ USD" next to SBD amounts. Rates change once a day, so we cache for
//   12 hours. The free endpoint asks for attribution, which the pages show.
// - Weather (Open-Meteo, https://open-meteo.com): field staff travel by road and boat between islands, so a
//   three-day rain and wind forecast for the Honiara base and each approved project site helps plan visits.
//   Forecasts refresh hourly, so we cache for one hour.
// Neither needs an account or key, costs money, or receives personal data: we send only the currency code
// and project-level public coordinates (never raw field GPS).
//
// Failure handling: every call has a timeout. If a call fails or returns something unexpected, pages use
// the last good value (marked as older) or simply leave the extra information out. They never break.
// Public pages never wait on the network: they use the cached value and refresh it in the background.
const islandMap = require('./island-map');

const RATE_URL = 'https://open.er-api.com/v6/latest/USD';
const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
const RATE_TTL = 12 * 3600 * 1000;
const WEATHER_TTL = 3600 * 1000;
const TIMEOUT_MS = 3000;
// Daily conditions that make boat travel or remote visits worth rethinking.
const WINDY_KMH = 40;
const WET_MM = 30;
// WMO weather codes (Open-Meteo) grouped into plain words for staff.
const describe = code => code === 0 ? 'Clear' : code <= 3 ? 'Partly cloudy' : code <= 48 ? 'Fog' : code <= 57 ? 'Drizzle' : code <= 67 ? 'Rain' : code <= 77 ? 'Snow' : code <= 82 ? 'Showers' : code <= 99 ? 'Thunderstorms' : 'Unknown';

function createExternal({ fetch = globalThis.fetch, now = () => Date.now(), log = () => {}, timeoutMs = TIMEOUT_MS } = {}) {
  const cache = new Map(); // key -> { value, fetchedAt }
  const inflight = new Map();

  async function getJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json', 'user-agent': 'SRCA-website' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } finally { clearTimeout(timer); }
  }

  // Returns { value, fetchedAt, stale } or null. With wait=false it returns the cache at once and refreshes in
  // the background when the cached value is old or missing.
  async function cached(key, ttl, load, { wait }) {
    const entry = cache.get(key);
    const fresh = entry && now() - entry.fetchedAt < ttl;
    if (fresh) return { ...entry, stale: false };
    if (!inflight.has(key)) {
      inflight.set(key, load().then(value => { cache.set(key, { value, fetchedAt: now() }); return true; })
        .catch(error => { log({ event: 'external.failed', source: key, reason: error.name === 'AbortError' ? 'timeout' : error.message }); return false; })
        .finally(() => inflight.delete(key)));
    }
    if (wait) await inflight.get(key);
    const latest = cache.get(key);
    return latest ? { ...latest, stale: now() - latest.fetchedAt >= ttl } : null;
  }

  async function loadRate() {
    const data = await getJson(RATE_URL);
    const sbdPerUsd = Number(data?.rates?.SBD);
    // Guard against a malformed answer: SBD has traded between roughly 7 and 9.5 per USD for years.
    if (data?.result !== 'success' || !Number.isFinite(sbdPerUsd) || sbdPerUsd < 2 || sbdPerUsd > 30) throw new Error('unexpected rate response');
    return { sbdPerUsd, updatedAt: data.time_last_update_utc ? new Date(data.time_last_update_utc).toISOString() : null };
  }

  // places: [{ name, lat, lon }]. One request covers every place.
  async function loadWeather(places) {
    const query = new URLSearchParams({
      latitude: places.map(p => p.lat).join(','), longitude: places.map(p => p.lon).join(','),
      daily: 'weather_code,precipitation_sum,precipitation_probability_max,wind_speed_10m_max',
      timezone: 'Pacific/Guadalcanal', forecast_days: '3',
    });
    const data = await getJson(`${WEATHER_URL}?${query}`);
    const rows = Array.isArray(data) ? data : [data];
    if (rows.length !== places.length || rows.some(row => !Array.isArray(row?.daily?.time))) throw new Error('unexpected weather response');
    return places.map((place, index) => {
      const daily = rows[index].daily;
      return {
        name: place.name,
        days: daily.time.map((date, day) => {
          const rain = Number(daily.precipitation_sum[day]) || 0;
          const wind = Number(daily.wind_speed_10m_max[day]) || 0;
          return { date, summary: describe(daily.weather_code[day]), rain, rainChance: Number(daily.precipitation_probability_max[day]) || 0, wind, caution: wind >= WINDY_KMH || rain >= WET_MM };
        }),
      };
    });
  }

  return {
    // Today's USD->SBD rate. Staff pages wait briefly for it; public pages never wait.
    rate: ({ wait = false } = {}) => cached('rate', RATE_TTL, loadRate, { wait }),
    // Three-day forecast for the Honiara base plus up to five approved project sites (public coordinates only).
    weather: (sites = [], { wait = true } = {}) => {
      const places = [{ name: `${islandMap.headquarters.name} (${islandMap.headquarters.locality})`, lat: islandMap.headquarters.lat, lon: islandMap.headquarters.lon }]
        .concat(sites.filter(s => s.public_latitude !== null && s.public_longitude !== null).slice(0, 5).map(s => ({ name: `${s.name} (${s.locality})`, lat: Number(s.public_latitude), lon: Number(s.public_longitude) })));
      return cached(`weather:${places.map(p => `${p.lat},${p.lon}`).join(';')}`, WEATHER_TTL, () => loadWeather(places), { wait });
    },
  };
}

// "≈ USD 1,234" for an SBD amount, or '' when no rate is available.
function usdFor(sbd, rate) {
  if (!rate?.value || sbd === null || sbd === undefined || !Number.isFinite(Number(sbd))) return '';
  const usd = Number(sbd) / rate.value.sbdPerUsd;
  return `≈ USD ${Math.round(usd).toLocaleString('en-US')}`;
}

module.exports = { createExternal, usdFor, WINDY_KMH, WET_MM };
