# mini-fids

A departures board in one HTML file. It shows flight and rail timetables from JSON feeds, and health checks for homelab services. No build step and no dependencies.

Open `index.html` to see it with demo data. Browsers block `fetch` on `file://` pages, so `config.json` and live feeds only work when the board is served over HTTP.

## Hosting

Copy `index.html` and `config.json` to a web root. For a quick local test, run `python -m http.server 8080`.

Nginx:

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

Caddy:

```caddyfile
board.example.lan {
    tls internal
    root * /srv/mini-fids
    @json path *.json
    header @json Cache-Control "no-store"
    file_server
}
```

## Configuration

Edit `config.json` and reload the page. A mode with no feed configured shows demo data.

| Key | Purpose |
| --- | --- |
| `title`, `location` | Header text |
| `timezone` | IANA name used for the clock and ISO timestamps; defaults to the browser's |
| `defaultMode` | `flights`, `rail` or `services` |
| `maxRows` | Maximum departures shown, up to 100 |
| `<mode>.refreshSeconds` | Polling interval, minimum 5 |

Add `#flights`, `#rail` or `#services` to the URL to open a mode directly, for example on a wall display. Only the mode on screen is polled.

The tag at the top right shows the data source: `LIVE`, `DEMO`, `STALE` (last refresh failed, or the status file is too old) or `OFFLINE` (no data received).

`config.json` is readable by anyone who can open the board. Do not put API keys in it.

## Timetable feeds

Set `url` for `flights` or `rail`:

```json
"rail": { "url": "examples/rail.json", "refreshSeconds": 30 }
```

The feed is an array, or an object with a `departures` array:

```json
{
  "departures": [
    {
      "time": "14:09",
      "expected": "14:16",
      "destination": "Cambridge",
      "service": "1T31",
      "operator": "Great Northern",
      "stand": "9",
      "status": "Delayed"
    }
  ]
}
```

Times are `HH:MM` or ISO 8601. `stand` is the gate or platform. If `status` is missing, it is worked out from `time` and `expected`. Rows appear in feed order.

For a feed with a different shape, map it with dot-separated paths:

```json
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
```

A feed on another origin must send CORS headers. If it does not, or it needs an API key, proxy it through the web server:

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

Then set `url` to `feeds/flights.json`.

## Service checks

Poll endpoints from the browser:

```json
"services": {
  "refreshSeconds": 30,
  "timeoutMs": 5000,
  "degradedMs": 800,
  "endpoints": [
    { "name": "Grafana", "group": "Monitoring", "url": "https://grafana.example.lan/api/health" },
    { "name": "NAS", "group": "Storage", "url": "https://nas.example.lan/", "opaque": true }
  ]
}
```

- `UP`: a 2xx response within `degradedMs`.
- `DEGRADED`: a 2xx response slower than `degradedMs`.
- `DOWN`: any other status, a timeout or a failed connection.

`timeoutMs` and `degradedMs` can also be set per endpoint.

Endpoints on another origin must send CORS headers, otherwise they show as `DOWN`. Set `opaque` to `true` for those that cannot. The browser then hides the status code, so an HTTP 500 still counts as `UP`. Pages served over HTTPS cannot check plain HTTP endpoints.

To avoid these limits, have a script or monitoring tool write a status file:

```json
"services": { "statusFile": "status.json", "maxAgeSeconds": 300 }
```

See `examples/status.json` for the format. `statusFile` takes priority over `endpoints`. If the file has an `updatedAt` older than `maxAgeSeconds`, the board is marked `STALE`; the example file has an old date, so it shows this.
