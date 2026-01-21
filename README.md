# ACT Bus Tracker

A real-time bus tracker for Canberra's ACTION bus network, deployed as a Cloudflare Worker.

**The ACT bus service didn't make this information easily available, so I made it myself at the request of my mother-in-law.**

## Features

- Live bus positions on an interactive map
- ETA for upcoming stops with friendly stop names
- Route filtering
- Auto-refresh (15/30/60 seconds)
- Mobile-friendly UI
- Custom views for specific routes (e.g., `/jenny` for routes 53, 4, 5, 3)

## Demo

Visit [bus.alluvian.org](https://bus.alluvian.org)

## How It Works

This app fetches real-time GTFS data from the ACT Transport API, parses the protobuf format, and displays bus locations on a Leaflet map. It runs entirely on Cloudflare Workers with edge caching for performance.

## Deployment

See [DEPLOY-GUIDE.md](DEPLOY-GUIDE.md) for detailed instructions.

### Quick Start

```bash
npm install
npx wrangler login
npx wrangler secret put ACT_AUTH_KEY
npm run deploy
```

## API Endpoints

| Endpoint | Description |
|----------|-------------|
| `/` | Map UI |
| `/jenny` | Pre-filtered view for routes 53, 4, 5, 3 |
| `/api/vehicles` | All bus positions (JSON) |
| `/api/vehicles?route=53` | Filter by route |
| `/api/combined` | Vehicles with ETA info |
| `/api/routes` | List of active routes |

## Tech Stack

- Cloudflare Workers (serverless)
- Leaflet.js (maps)
- Custom protobuf parser (no dependencies)
- GTFS-realtime data format

## License

MIT
