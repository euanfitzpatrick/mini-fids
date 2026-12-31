<div align="center">

# Mini FIDS

A departures board for flight and rail timetables and homelab service checks, in one HTML file.

[![CI](https://github.com/euanfitzpatrick/mini-fids/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/euanfitzpatrick/mini-fids/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/live_demo-online-e3a32f)](https://mini-fids.euanfitzpatrick.com)
[![JavaScript](https://img.shields.io/badge/JavaScript-vanilla-e3a32f)](index.html)
[![Dependencies](https://img.shields.io/badge/dependencies-0-6fbf73)](index.html)
[![Licence](https://img.shields.io/badge/licence-MIT-8d9095)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/flights-light.png">
  <img src="docs/flights-dark.png" alt="Flights board showing times, destinations, gates and status pills" width="860">
</picture>

[Live demo](https://mini-fids.euanfitzpatrick.com), running on built-in sample data.

</div>

## Overview

`mini-fids` is a flight information display system (FIDS) reduced to a static page. It polls JSON timetables or HTTP endpoints from the browser and shows the results as a dense, monospace board. There is no build step and no server component.

- Flights, Rail and Services modes, each with its own feed and polling interval
- Split-flap updates that animate only the characters that changed
- Follows the system theme, with an auto, light and dark toggle
- Field mapping for feeds with a different JSON shape
- Keeps the last good rows on screen when a feed fails, marked `STALE`
- Built-in demo data, so it works before anything is configured
- Respects the reduced-motion setting and adapts to phones and wall displays

## Quick start

```sh
git clone https://github.com/euanfitzpatrick/mini-fids.git
cd mini-fids
python -m http.server 8080
```

Open <http://localhost:8080>. Any static file server works in place of Python.

Opening `index.html` from disk also works, but only with demo data: browsers block `fetch` on `file://` pages, so `config.json` and feeds are not read.

## Modes

| Mode | URL | Data source | Demo data when |
| --- | --- | --- | --- |
| Flights | `#flights` | JSON timetable | `flights.url` is not set |
| Rail | `#rail` | JSON timetable | `rail.url` is not set |
| Services | `#services` | Status file or HTTP endpoints | neither is configured |

Link to a mode directly to fix it on a wall display. Only the mode on screen is polled, and polling pauses while the tab is hidden.

| Rail | Services |
| --- | --- |
| ![Rail board in the dark theme](docs/rail-dark.png) | ![Services board in the dark theme](docs/services-dark.png) |

<details>
<summary>Light theme</summary>

| Flights | Services |
| --- | --- |
| ![Flights board in the light theme](docs/flights-light.png) | ![Services board in the light theme](docs/services-light.png) |

</details>

The tag at the top right shows the state of the data:

| Tag | Meaning |
| --- | --- |
| `LIVE` | The last refresh succeeded |
| `DEMO` | Built-in data; nothing is configured for this mode |
| `STALE` | The last refresh failed, or the status file is too old |
| `OFFLINE` | The feed has never loaded |

## Configuration

Edit `config.json` and reload the page. All keys are optional. If the file is invalid, the board uses the defaults and shows the reason in the footer.

### General

| Key | Default | Purpose |
| --- | --- | --- |
| `title` | `Departures` | Header and page title |
| `location` | `Demo Terminal` | Text beside the title |
| `timezone` | Browser time zone | IANA name for the clock and ISO timestamps. The supplied file sets `Europe/London` |
| `defaultMode` | `flights` | `flights`, `rail` or `services` |
| `maxRows` | `16` | Departures shown, up to 100 |

### `flights` and `rail`

| Key | Default | Purpose |
| --- | --- | --- |
| `url` | `null` | Feed URL, relative or absolute |
| `refreshSeconds` | `60` flights, `30` rail | Polling interval, minimum 5 |
| `root` | None | Dot-separated path to the departures array |
| `fields` | None | Map of board fields to dot-separated paths |

### `services`

| Key | Default | Purpose |
| --- | --- | --- |
| `refreshSeconds` | `30` | Polling interval, minimum 5 |
| `statusFile` | `null` | Status file URL; takes priority over `endpoints` |
| `maxAgeSeconds` | `300` | Age at which a status file is marked `STALE` |
| `endpoints` | `[]` | Endpoints to poll |
| `timeoutMs` | `5000` | Time before a check fails |
| `degradedMs` | `800` | Response time above which a service is `DEGRADED` |

### `services.endpoints[]`

| Key | Default | Purpose |
| --- | --- | --- |
| `url` | Required | HTTP or HTTPS URL |
| `name` | The URL | Display name |
| `group` | None | Text for the Group column |
| `opaque` | `false` | Check reachability only, for endpoints without CORS headers |
| `timeoutMs`, `degradedMs` | From `services` | Override for this endpoint |

## Data formats

### Timetable

An array, or an object with a `departures` array. Rows appear in feed order.

| Field | Purpose |
| --- | --- |
| `time` | Scheduled time, as `HH:MM` or ISO 8601 |
| `expected` | Expected time, or text such as `On time`; defaults to `time` |
| `destination` | Destination |
| `service` | Flight number or train code |
| `operator` | Airline or train operator |
| `stand` | Gate or platform |
| `status` | Status text; worked out from `time` and `expected` if missing |

See [`examples/flights.json`](examples/flights.json) and [`examples/rail.json`](examples/rail.json).

### Status file

An array, or an object with a `services` array and an optional ISO 8601 `updatedAt`.

| Field | Purpose |
| --- | --- |
| `name` | Service name |
| `group` | Text for the Group column |
| `status` | Status text |
| `latencyMs` | Response time in milliseconds |
| `detail` | Short description |
| `checkedAt` | Time of the check; defaults to `updatedAt` |

See [`examples/status.json`](examples/status.json). Its `updatedAt` is in the past, so the board marks it `STALE`.

### Statuses

Case is ignored. Any other value is shown as written, in upper case and without a colour.

| Shown as | Colour | Also accepted |
| --- | --- | --- |
| `ON TIME` | Green | `ontime`, `scheduled` |
| `BOARDING` | Green | |
| `UP` | Green | `ok`, `healthy`, `operational` |
| `DELAYED` | Amber | `late` |
| `FINAL CALL` | Amber | |
| `DEGRADED` | Amber | `warn`, `warning` |
| `CANCELLED` | Red | `canceled` |
| `DOWN` | Red | `offline`, `unhealthy`, `critical`, `error` |

### Endpoint checks

| Result | Condition |
| --- | --- |
| `UP` | 2xx response within `degradedMs` |
| `DEGRADED` | 2xx response slower than `degradedMs` |
| `DOWN` | Any other status, a timeout or a failed connection |

## Architecture

```mermaid
flowchart LR
    config[config.json] --> poll
    demo[Built-in demo data] --> poll
    timetable[Timetable JSON] --> poll
    status[Status file] --> poll
    endpoints[HTTP endpoints] --> poll

    subgraph page[index.html]
        poll[Poll active mode] --> normalise[Normalise rows and statuses]
        normalise --> state[Board state per mode]
        state --> render[Render changed cells]
    end
```

Each mode keeps its own state, so switching back shows the previous rows while new data loads. A failed refresh changes the source tag and leaves the rows in place.

## Usage examples

### Map a custom feed

```json
{
  "flights": {
    "url": "https://feeds.example.com/departures",
    "root": "data.flights",
    "fields": {
      "time": "departure.scheduled",
      "expected": "departure.estimated",
      "destination": "arrival.city",
      "service": "flight.number",
      "operator": "airline.name",
      "stand": "departure.gate"
    }
  }
}
```

### Check homelab services

```json
{
  "services": {
    "endpoints": [
      { "name": "Grafana", "group": "Monitoring", "url": "https://grafana.example.lan/api/health" },
      { "name": "NAS", "group": "Storage", "url": "https://nas.example.lan/", "opaque": true }
    ]
  }
}
```

### Host with Nginx or Caddy

Copy `index.html` and `config.json` to the web root. Do not serve a git checkout directly, as that exposes `.git`.

```nginx
server {
    listen 80;
    server_name board.example.lan;
    root /srv/mini-fids;
    index index.html;

    location ~ \.json$ {
        add_header Cache-Control "no-store";
    }
}
```

```caddyfile
board.example.lan {
    tls internal
    root * /srv/mini-fids
    @json path *.json
    header @json Cache-Control "no-store"
    file_server
}
```

### Proxy a feed

Use a proxy when a feed needs an API key or does not send CORS headers. Add one of these to the site block, then set `url` to `feeds/flights.json`.

```nginx
location = /feeds/flights.json {
    proxy_pass https://feeds.example.com/departures;
    proxy_ssl_server_name on;
    proxy_set_header Authorization "Bearer <token>";
}
```

```caddyfile
handle /feeds/flights.json {
    rewrite * /departures
    reverse_proxy https://feeds.example.com {
        header_up Host {upstream_hostport}
        header_up Authorization "Bearer <token>"
    }
}
```

## Limitations and security

- **Configuration is public.** Anyone who can open the board can read `config.json`, including internal host names. Keep API keys in the web server's proxy configuration.
- **CORS applies.** Feeds and endpoints on another origin must send CORS headers. Without them, a feed fails and an endpoint shows as `DOWN`.
- **Opaque checks are weak.** With `opaque` set, the browser hides the status code, so an HTTP 500 still counts as `UP`.
- **Mixed content is blocked.** A board served over HTTPS cannot generally read plain HTTP feeds or endpoints.
- **Checks run in the browser.** They show what the viewing device can reach, and stop when the page is closed. For independent monitoring, have another tool write a status file.
- **Feed content is not trusted.** Values are inserted as text, never as HTML.
- **There is no authentication.** Restrict access at the web server if the board shows private information.

## Contributing

Issues and pull requests are welcome. Keep the board in one file, with no dependencies or build step, and add a test for any change in behaviour.

The tests need Node.js 22 or later and a Chromium-based browser. Set `BROWSER_PATH` if the browser is not found automatically.

```sh
node --test tests/board.test.mjs
```

## Licence

[MIT](LICENSE). Copyright (c) 2026 Euan Fitzpatrick.

<div align="center">
<sub>

[Report an issue](https://github.com/euanfitzpatrick/mini-fids/issues) | [CI runs](https://github.com/euanfitzpatrick/mini-fids/actions) | [Licence](LICENSE)

</sub>
</div>
