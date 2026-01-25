# ACT Bus Tracker

Real-time bus tracker for Canberra's ACTION bus network, deployed as a Cloudflare Worker at [bus.alluvian.org](https://bus.alluvian.org).

## Project Structure

```
act-bus-tracker/
├── src/
│   └── index.js          # Main worker code (single file, ~1100 lines)
├── wrangler.toml         # Cloudflare Worker config
├── package.json          # npm scripts (dev, deploy)
├── .dev.vars.example     # Template for local dev secrets
└── .gitignore
```

## Architecture

**Single-file Cloudflare Worker** with zero external runtime dependencies:

- **Custom Protobuf Parser** (lines 10-347): Hand-rolled GTFS-realtime protobuf decoder. Parses wire types (varint, fixed32, length-delimited) to extract vehicle positions, trip updates, and stop time events.

- **ZIP Parser** (lines 422-477): Extracts `stops.txt` from the GTFS static ZIP file using the End of Central Directory record. Supports both stored (uncompressed) and deflate-compressed entries via `DecompressionStream`.

- **Cloudflare Cache API**: Stops data cached for 24 hours at synthetic key `https://act-bus-tracker-cache/stops.json`.

- **Embedded Frontend** (lines 790-1114): Complete HTML/CSS/JS app with Leaflet maps, inline in the worker as `HTML_CONTENT` template literal.

## Data Sources

All data from ACT Transport GTFS API (requires Basic auth):

| Feed | URL | Format |
|------|-----|--------|
| Vehicle Positions | `transport.api.act.gov.au/gtfs/data/gtfs/v2/vehicle-positions.pb` | Protobuf |
| Trip Updates | `transport.api.act.gov.au/gtfs/data/gtfs/v2/trip-updates.pb` | Protobuf |
| Static GTFS | `transport.api.act.gov.au/gtfs/data/gtfs/v2/google_transit.zip` | ZIP |

Auth key stored as Cloudflare secret `ACT_AUTH_KEY`.

## API Endpoints

| Path | Handler | Description |
|------|---------|-------------|
| `/` | `HTML_CONTENT` | Main map UI |
| `/jenny` | Modified `HTML_CONTENT` | Pre-filtered routes 53, 4, 5, 3 |
| `/9` | Modified `HTML_CONTENT` | Route 9 with commute overlay |
| `/api/vehicles` | `handleVehicles()` | Vehicle positions JSON |
| `/api/trip-updates` | `handleTripUpdates()` | ETAs and delays JSON |
| `/api/combined` | `handleCombined()` | Vehicles merged with next 5 stops |
| `/api/routes` | `handleRoutes()` | List of active route IDs |
| `/api/commute` | Inline handler | Next arrivals at specific stops |
| `/api/debug` | Inline handler | Raw protobuf field inspection |

Query params: `?route=53` filters by route, `?debug=1` includes raw trip data.

## Key Functions

### Protobuf Parsing
- `ProtobufReader` class: Low-level wire format reader
- `parseFeedMessage()`: Entry point, returns `{header, entities[]}`
- `parseVehiclePosition()`: Extracts lat/lng, bearing, speed, trip info
- `parseTripUpdate()`: Extracts stop time updates with arrival/departure times

### Data Fetching
- `fetchProtobuf(url, authKey)`: HTTP GET with Basic auth, returns ArrayBuffer
- `getStops(env, ctx)`: Cached stop name lookup, fetches ZIP if cache miss
- `parseZipForStops(buffer)`: Finds and decompresses stops.txt from ZIP

### Response Formatting
- `formatTime(timestamp)`: Converts Unix timestamp to Sydney timezone HH:MM:SS
- `createPopupContent(v)`: Generates HTML for map marker popups

## Development

```bash
# Local dev server (hot reload)
npm run dev
# Then visit http://localhost:8787

# Deploy to Cloudflare
npm run deploy

# View live logs
npx wrangler tail

# Set API secret
npx wrangler secret put ACT_AUTH_KEY
```

For local dev, copy `.dev.vars.example` to `.dev.vars` and add the auth key.

## Custom Routes

The `/jenny` and `/9` routes are created by string-replacing variables in `HTML_CONTENT`:

```javascript
// /jenny - sets defaultRoutes and changes title
.replace("var defaultRoutes = null;", "var defaultRoutes = '53,4,5,3';")

// /9 - sets defaultRoutes + commuteMode for arrival overlay
.replace("var commuteMode = null;", "var commuteMode = { route: '9', ... };")
```

To add a new custom route, add a path handler that modifies `HTML_CONTENT` similarly.

## Frontend Details

- **Map**: Leaflet.js with OpenStreetMap tiles, centered on Canberra (-35.2809, 149.1300)
- **Bus Icons**: Colored circles (red=Rapid, blue=Blue Rapid, default=blue) showing route number
- **Refresh**: Configurable interval (15/30/60s or manual), stored in `refreshInterval`
- **Commute Overlay**: Shows next bus arrival times at specific stops, switches AM/PM destinations based on hour

## Quirks and Gotchas

1. **Protobuf field numbers**: GTFS-realtime uses specific field numbers (e.g., route_id is field 5 in TripDescriptor, not field 4). The parser must match the proto schema exactly.

2. **Delay sanity check**: Frontend ignores delays >2 hours (7200s) as likely data errors.

3. **ZIP parsing**: The static GTFS ZIP uses deflate compression. We use `DecompressionStream('deflate-raw')` which is available in Workers runtime.

4. **Cache key**: Uses a fake URL `https://act-bus-tracker-cache/stops.json` as the cache key since Cloudflare Cache API requires a Request object.

5. **CORS**: All API endpoints return `Access-Control-Allow-Origin: *` for cross-origin access.
