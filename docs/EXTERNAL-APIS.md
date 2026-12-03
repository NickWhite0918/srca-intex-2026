# External APIs (IS 403)

The app uses ExchangeRate-API from the server. The existing Open-Meteo adapter remains available, but the Overview no longer requests or displays weather (Nick’s December 2 simplification). Both are in `src/external.js`, which explains in comments why each was chosen and how failures are handled.

| API | Used for | Where staff and visitors see it |
|---|---|---|
| [ExchangeRate-API open endpoint](https://www.exchangerate-api.com/docs/free) `GET https://open.er-api.com/v6/latest/USD` | Today's USD→SBD rate, so SBD amounts can show "≈ USD" for donors and staff | Businesses page and business pages (monthly revenue); staff pitch detail (start-up cost) |
| [Open-Meteo forecast](https://open-meteo.com/en/docs) `GET https://api.open-meteo.com/v1/forecast` | Three-day rain, rain chance, wind and conditions for the Honiara base and up to five approved project sites, with risky days flagged (wind ≥ 40 km/h or rain ≥ 30 mm) | Not displayed or requested by Overview |

## Why these

- **Exchange rate:** SRCA's businesses, pitches and field reports are in Solomon Islands dollars, while most donors think in US dollars. A live rate turns SBD figures into something donors understand, without staff converting by hand.
- **Weather:** field staff reach projects by road and boat between islands. The earlier Overview forecast has been removed at Nick’s request.
- **Cost and privacy:** both are free, need no account or key, and receive no personal data. We send only the currency code and project-level public coordinates, never raw field GPS (a test checks this). The free rate endpoint asks for attribution, which every page using it shows.

## How failures are handled

- **Timeout:** every request has a 3-second timeout (an `AbortController`), checked in a test with a service that never answers.
- **Checking the answer:** responses are validated: the result must be "success" and the SBD rate must be within a sane range, and the forecast must have one daily block per place. Unexpected answers are treated as failures.
- **Caching:** rates are cached for 12 hours and forecasts for 1 hour, so a normal day makes a few requests, not one per page view.
- **Last good value:** when a refresh fails, staff see the last good value marked as older ("Last known rate…", "Showing the last forecast we received…"). With no cached value they see a short message ("Not available", "The forecast isn't available right now…"), and SBD amounts show without a USD estimate.
- **Public pages never wait:** they use the cached rate and refresh it in the background. Failures are logged as JSON (`external.failed`) without request data.
- **Tests stay offline:** tests never call the real internet. The suite injects a fake `fetch` (`createApp({ external })`), and `test/integration.test.js` ("external APIs feed the exchange rate and field forecast…") covers:
  - success
  - caching
  - stale fallback after the cache expires
  - timeout
  - empty fallback
  - the no-raw-GPS check

## Evidence

Captured from the live services on 2026-12-01 at 18:23 UTC while building this feature (trimmed to the fields the app uses):

```json
{"result": "success", "provider": "https://www.exchangerate-api.com", "time_last_update_utc": "Tue, 01 Dec 2026 00:02:31 +0000", "rates": {"USD": 1, "SBD": 8.05046}}
```

```json
{"timezone": "Pacific/Guadalcanal", "daily": {"time": ["2026-12-02", "2026-12-03", "2026-12-04"], "weather_code": [51, 80, 80], "precipitation_sum": [0.6, 4.0, 3.2], "precipitation_probability_max": [96, 100, 100], "wind_speed_10m_max": [9.1, 9.3, 9.6]}}
```

On a local copy of the app signed in as a test admin, the staff dashboard showed "1 USD = 8.05 SBD · Updated Dec 1, 2026 · ExchangeRate-API" and the Honiara forecast: Wed 2 Drizzle 0.6 mm · 96% · 9 km/h; Thu 3 Showers 4 mm · 100% · 9 km/h; Fri 4 Showers 3.2 mm · 100% · 10 km/h. For the final ZIP, take a screenshot of the live staff dashboard after deployment.

## Deployment

No keys, secrets or new packages are needed (Node 24's built-in `fetch`). The Elastic Beanstalk instances need outbound HTTPS to `open.er-api.com` and `api.open-meteo.com`. If the network blocks them, the pages show their fallbacks and the logs record `external.failed`.

## Staff metric

The staff dashboard (`/admin`) shows:
- CRM contacts
- entries awaiting review
- approved entries
- new business pitches
- the live exchange rate and field forecast
