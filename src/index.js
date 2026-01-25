/**
 * ACT Bus Tracker - Cloudflare Worker
 *
 * Fetches real-time bus data from ACT Transport API,
 * parses GTFS-realtime protobuf, and serves a map UI.
 */

// Protobuf decoder for GTFS-realtime
// Wire types: 0=varint, 1=64bit, 2=length-delimited, 5=32bit
class ProtobufReader {
  constructor(data) {
    if (data instanceof ArrayBuffer) {
      this.view = new DataView(data);
      this.bytes = new Uint8Array(data);
    } else if (data instanceof Uint8Array) {
      // Create a proper ArrayBuffer copy to avoid offset issues
      const copy = new ArrayBuffer(data.length);
      new Uint8Array(copy).set(data);
      this.view = new DataView(copy);
      this.bytes = new Uint8Array(copy);
    } else {
      throw new Error('Invalid buffer type');
    }
    this.pos = 0;
    this.length = this.bytes.length;
  }

  readVarint() {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      if (this.pos >= this.length) return 0;
      byte = this.bytes[this.pos++];
      result |= (byte & 0x7f) << shift;
      shift += 7;
    } while (byte >= 0x80 && shift < 35);
    return result >>> 0;
  }

  readSignedVarint() {
    const value = this.readVarint();
    return (value >>> 1) ^ -(value & 1);
  }

  readFloat() {
    if (this.pos + 4 > this.length) return 0;
    const val = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return val;
  }

  readString(len) {
    if (this.pos + len > this.length) return '';
    const slice = this.bytes.slice(this.pos, this.pos + len);
    this.pos += len;
    return new TextDecoder().decode(slice);
  }

  readSubMessage(len) {
    if (this.pos + len > this.length) return new Uint8Array(0);
    const slice = this.bytes.slice(this.pos, this.pos + len);
    this.pos += len;
    return slice;
  }

  skip(wireType) {
    switch (wireType) {
      case 0: this.readVarint(); break;
      case 1: this.pos += 8; break;
      case 2: this.pos += this.readVarint(); break;
      case 5: this.pos += 4; break;
      default: break;
    }
  }

  hasMore() {
    return this.pos < this.length;
  }
}

// Parse the main feed
function parseFeedMessage(buffer) {
  const reader = new ProtobufReader(buffer);
  const feed = { header: {}, entities: [] };

  while (reader.hasMore()) {
    const tag = reader.readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;

    if (fieldNum === 1 && wireType === 2) {
      const len = reader.readVarint();
      feed.header = parseFeedHeader(reader.readSubMessage(len));
    } else if (fieldNum === 2 && wireType === 2) {
      const len = reader.readVarint();
      const entity = parseFeedEntity(reader.readSubMessage(len));
      if (entity) feed.entities.push(entity);
    } else {
      reader.skip(wireType);
    }
  }
  return feed;
}

function parseFeedHeader(data) {
  const reader = new ProtobufReader(data);
  const header = {};

  while (reader.hasMore()) {
    const tag = reader.readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;

    if (fieldNum === 1 && wireType === 2) {
      header.gtfs_realtime_version = reader.readString(reader.readVarint());
    } else if (fieldNum === 3 && wireType === 0) {
      header.timestamp = reader.readVarint();
    } else {
      reader.skip(wireType);
    }
  }
  return header;
}

function parseFeedEntity(data) {
  const reader = new ProtobufReader(data);
  const entity = { id: null, vehicle: null, trip_update: null };

  while (reader.hasMore()) {
    const tag = reader.readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;

    if (fieldNum === 1 && wireType === 2) {
      entity.id = reader.readString(reader.readVarint());
    } else if (fieldNum === 3 && wireType === 2) {
      const len = reader.readVarint();
      entity.trip_update = parseTripUpdate(reader.readSubMessage(len));
    } else if (fieldNum === 4 && wireType === 2) {
      const len = reader.readVarint();
      entity.vehicle = parseVehiclePosition(reader.readSubMessage(len));
    } else {
      reader.skip(wireType);
    }
  }
  return entity;
}

function parseVehiclePosition(data) {
  const reader = new ProtobufReader(data);
  const vp = {
    trip: { trip_id: null, route_id: null },
    vehicle: { id: null, label: null },
    position: { latitude: null, longitude: null, bearing: null, speed: null },
    timestamp: null,
    stop_id: null
  };

  while (reader.hasMore()) {
    const tag = reader.readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;

    if (fieldNum === 1 && wireType === 2) {
      const len = reader.readVarint();
      vp.trip = parseTripDescriptor(reader.readSubMessage(len));
    } else if (fieldNum === 2 && wireType === 2) {
      const len = reader.readVarint();
      vp.position = parsePosition(reader.readSubMessage(len));
    } else if (fieldNum === 5 && wireType === 0) {
      vp.timestamp = reader.readVarint();
    } else if (fieldNum === 7 && wireType === 2) {
      vp.stop_id = reader.readString(reader.readVarint());
    } else if (fieldNum === 8 && wireType === 2) {
      const len = reader.readVarint();
      vp.vehicle = parseVehicleDescriptor(reader.readSubMessage(len));
    } else {
      reader.skip(wireType);
    }
  }
  return vp;
}

function parseTripDescriptor(data) {
  const reader = new ProtobufReader(data);
  const td = { trip_id: null, route_id: null, direction_id: null, _debug: [] };

  while (reader.hasMore()) {
    const tag = reader.readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;

    td._debug.push({ fieldNum, wireType, pos: reader.pos });

    if (fieldNum === 1 && wireType === 2) {
      const len = reader.readVarint();
      td.trip_id = reader.readString(len);
    } else if (fieldNum === 2 && wireType === 2) {
      // start_time
      const len = reader.readVarint();
      reader.pos += len; // skip
    } else if (fieldNum === 3 && wireType === 2) {
      // start_date
      const len = reader.readVarint();
      reader.pos += len; // skip
    } else if (fieldNum === 4 && wireType === 0) {
      // schedule_relationship
      reader.readVarint();
    } else if (fieldNum === 5 && wireType === 2) {
      const len = reader.readVarint();
      td.route_id = reader.readString(len);
    } else if (fieldNum === 6 && wireType === 0) {
      td.direction_id = reader.readVarint();
    } else {
      reader.skip(wireType);
    }
  }
  return td;
}

function parseVehicleDescriptor(data) {
  const reader = new ProtobufReader(data);
  const vd = { id: null, label: null };

  while (reader.hasMore()) {
    const tag = reader.readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;

    if (fieldNum === 1 && wireType === 2) {
      vd.id = reader.readString(reader.readVarint());
    } else if (fieldNum === 2 && wireType === 2) {
      vd.label = reader.readString(reader.readVarint());
    } else {
      reader.skip(wireType);
    }
  }
  return vd;
}

function parsePosition(data) {
  const reader = new ProtobufReader(data);
  const pos = { latitude: null, longitude: null, bearing: null, speed: null };

  while (reader.hasMore()) {
    const tag = reader.readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;

    if (fieldNum === 1 && wireType === 5) {
      pos.latitude = reader.readFloat();
    } else if (fieldNum === 2 && wireType === 5) {
      pos.longitude = reader.readFloat();
    } else if (fieldNum === 3 && wireType === 5) {
      pos.bearing = reader.readFloat();
    } else if (fieldNum === 5 && wireType === 5) {
      pos.speed = reader.readFloat();
    } else {
      reader.skip(wireType);
    }
  }
  return pos;
}

function parseTripUpdate(data) {
  const reader = new ProtobufReader(data);
  const tu = {
    trip: { trip_id: null, route_id: null },
    vehicle: { id: null },
    stop_time_updates: [],
    timestamp: null
  };

  while (reader.hasMore()) {
    const tag = reader.readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;

    if (fieldNum === 1 && wireType === 2) {
      const len = reader.readVarint();
      tu.trip = parseTripDescriptor(reader.readSubMessage(len));
    } else if (fieldNum === 2 && wireType === 2) {
      const len = reader.readVarint();
      tu.stop_time_updates.push(parseStopTimeUpdate(reader.readSubMessage(len)));
    } else if (fieldNum === 3 && wireType === 2) {
      const len = reader.readVarint();
      tu.vehicle = parseVehicleDescriptor(reader.readSubMessage(len));
    } else if (fieldNum === 4 && wireType === 0) {
      tu.timestamp = reader.readVarint();
    } else {
      reader.skip(wireType);
    }
  }
  return tu;
}

function parseStopTimeUpdate(data) {
  const reader = new ProtobufReader(data);
  const stu = {
    stop_sequence: null,
    stop_id: null,
    arrival: null,
    departure: null
  };

  while (reader.hasMore()) {
    const tag = reader.readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;

    if (fieldNum === 1 && wireType === 0) {
      stu.stop_sequence = reader.readVarint();
    } else if (fieldNum === 4 && wireType === 2) {
      stu.stop_id = reader.readString(reader.readVarint());
    } else if (fieldNum === 2 && wireType === 2) {
      const len = reader.readVarint();
      stu.arrival = parseStopTimeEvent(reader.readSubMessage(len));
    } else if (fieldNum === 3 && wireType === 2) {
      const len = reader.readVarint();
      stu.departure = parseStopTimeEvent(reader.readSubMessage(len));
    } else {
      reader.skip(wireType);
    }
  }
  return stu;
}

function parseStopTimeEvent(data) {
  const reader = new ProtobufReader(data);
  const ste = { delay: null, time: null };

  while (reader.hasMore()) {
    const tag = reader.readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;

    if (fieldNum === 1 && wireType === 0) {
      ste.delay = reader.readSignedVarint();
    } else if (fieldNum === 2 && wireType === 0) {
      ste.time = reader.readVarint();
    } else {
      reader.skip(wireType);
    }
  }
  return ste;
}

// Fetch from ACT API
async function fetchProtobuf(url, authKey) {
  const response = await fetch(url, {
    headers: { 'Authorization': `Basic ${authKey}` }
  });

  if (!response.ok) {
    throw new Error(`API error: ${response.status}`);
  }

  return await response.arrayBuffer();
}

// Parse CSV stops
function parseStopsCSV(csv) {
  const stops = {};
  const lines = csv.split('\n');
  if (lines.length < 2) return stops;

  const headers = lines[0].replace(/^\uFEFF/, '').split(',');
  const idIdx = headers.indexOf('stop_id');
  const nameIdx = headers.indexOf('stop_name');

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const fields = line.split(',');
    if (fields.length > Math.max(idIdx, nameIdx)) {
      stops[fields[idIdx]] = {
        stop_id: fields[idIdx],
        stop_name: fields[nameIdx] || ''
      };
    }
  }
  return stops;
}

// Fetch stops from static GTFS
async function getStops(env, ctx) {
  const cache = caches.default;
  const cacheKey = new Request('https://act-bus-tracker-cache/stops.json');
  let response = await cache.match(cacheKey);

  if (response) {
    return await response.json();
  }

  try {
    const authKey = env.ACT_AUTH_KEY;
    const zipResponse = await fetch(env.ACT_STATIC_GTFS_URL, {
      headers: { 'Authorization': `Basic ${authKey}` }
    });

    if (!zipResponse.ok) {
      console.error('Failed to fetch static GTFS:', zipResponse.status);
      return {};
    }

    const zipData = await zipResponse.arrayBuffer();
    const stops = await parseZipForStops(zipData);

    response = new Response(JSON.stringify(stops), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' }
    });
    ctx.waitUntil(cache.put(cacheKey, response.clone()));

    return stops;
  } catch (e) {
    console.error('Error fetching stops:', e);
    return {};
  }
}

// Parse ZIP for stops.txt
async function parseZipForStops(buffer) {
  const data = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Find end of central directory
  let eocdPos = data.length - 22;
  while (eocdPos >= 0) {
    if (data[eocdPos] === 0x50 && data[eocdPos + 1] === 0x4b &&
        data[eocdPos + 2] === 0x05 && data[eocdPos + 3] === 0x06) break;
    eocdPos--;
  }
  if (eocdPos < 0) return {};

  const cdOffset = view.getUint32(eocdPos + 16, true);
  const cdEntries = view.getUint16(eocdPos + 10, true);

  let pos = cdOffset;
  for (let i = 0; i < cdEntries; i++) {
    if (pos + 46 > data.length) break;
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);
    const filename = new TextDecoder().decode(data.slice(pos + 46, pos + 46 + nameLen));

    if (filename === 'stops.txt') {
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const compressedSize = view.getUint32(localHeaderOffset + 18, true);
      const compressionMethod = view.getUint16(localHeaderOffset + 8, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;

      if (compressionMethod === 0) {
        const csv = new TextDecoder().decode(data.slice(dataStart, dataStart + compressedSize));
        return parseStopsCSV(csv);
      } else if (compressionMethod === 8) {
        try {
          const compressed = data.slice(dataStart, dataStart + compressedSize);
          const ds = new DecompressionStream('deflate-raw');
          const writer = ds.writable.getWriter();
          writer.write(compressed);
          writer.close();
          const decompressed = await new Response(ds.readable).arrayBuffer();
          const csv = new TextDecoder().decode(decompressed);
          return parseStopsCSV(csv);
        } catch (e) {
          console.error('Decompression error:', e);
          return {};
        }
      }
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return {};
}

// Format time for Sydney timezone
function formatTime(timestamp) {
  if (!timestamp) return null;
  return new Date(timestamp * 1000).toLocaleTimeString('en-AU', {
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false, timeZone: 'Australia/Sydney'
  });
}

// API: Get vehicles
async function handleVehicles(env, routeFilter, includeDebug = false) {
  const authKey = env.ACT_AUTH_KEY;
  const buffer = await fetchProtobuf(env.ACT_VEHICLE_POSITIONS_URL, authKey);
  const feed = parseFeedMessage(buffer);

  let vehicles = feed.entities
    .filter(e => e.vehicle)
    .map(e => {
      const v = e.vehicle;
      const result = {
        id: e.id,
        vehicle_id: v.vehicle?.id || null,
        vehicle_label: v.vehicle?.label || null,
        route_id: v.trip?.route_id || null,
        trip_id: v.trip?.trip_id || null,
        latitude: v.position?.latitude,
        longitude: v.position?.longitude,
        bearing: v.position?.bearing,
        speed: v.position?.speed,
        speed_kmh: v.position?.speed != null ? Math.round(v.position.speed * 3.6 * 10) / 10 : null,
        timestamp: v.timestamp,
        timestamp_formatted: formatTime(v.timestamp)
      };
      if (includeDebug) {
        result._tripRaw = v.trip;
      }
      return result;
    });

  if (routeFilter) {
    const routes = routeFilter.split(',').map(r => r.trim());
    vehicles = vehicles.filter(v => routes.includes(v.route_id));
  }

  return { timestamp: new Date().toISOString(), count: vehicles.length, vehicles };
}

// API: Get trip updates
async function handleTripUpdates(env, stops) {
  const authKey = env.ACT_AUTH_KEY;
  const buffer = await fetchProtobuf(env.ACT_TRIP_UPDATES_URL, authKey);
  const feed = parseFeedMessage(buffer);

  const trips = {};
  feed.entities.filter(e => e.trip_update).forEach(e => {
    const tu = e.trip_update;
    const tripId = tu.trip?.trip_id;
    if (!tripId) return;

    const stopUpdates = tu.stop_time_updates.map(stu => {
      const stopInfo = stops[stu.stop_id] || {};
      return {
        stop_id: stu.stop_id,
        stop_name: stopInfo.stop_name || `Stop ${stu.stop_id}`,
        stop_sequence: stu.stop_sequence,
        arrival_time: stu.arrival?.time,
        arrival_delay: stu.arrival?.delay,
        arrival_formatted: formatTime(stu.arrival?.time),
        departure_time: stu.departure?.time,
        departure_delay: stu.departure?.delay,
        departure_formatted: formatTime(stu.departure?.time)
      };
    });

    trips[tripId] = {
      trip_id: tripId,
      route_id: tu.trip?.route_id,
      vehicle_id: tu.vehicle?.id,
      stop_updates: stopUpdates,
      next_stop: stopUpdates[0] || null
    };
  });

  return trips;
}

// API: Combined vehicles + ETAs
async function handleCombined(env, ctx, routeFilter) {
  const stops = await getStops(env, ctx);
  const [vehicleData, trips] = await Promise.all([
    handleVehicles(env, routeFilter),
    handleTripUpdates(env, stops)
  ]);

  const combined = vehicleData.vehicles.map(v => ({
    ...v,
    next_stop: trips[v.trip_id]?.next_stop || null,
    stop_updates: (trips[v.trip_id]?.stop_updates || []).slice(0, 5)
  }));

  return { timestamp: new Date().toISOString(), count: combined.length, vehicles: combined };
}

// API: Get routes
async function handleRoutes(env) {
  const vehicleData = await handleVehicles(env, null);
  const routes = [...new Set(vehicleData.vehicles.map(v => v.route_id).filter(Boolean))]
    .sort((a, b) => {
      const aNum = parseInt(a) || 999;
      const bNum = parseInt(b) || 999;
      return aNum - bNum || a.localeCompare(b);
    });
  return { routes };
}

// Main handler
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      if (path === '/api/vehicles') {
        const route = url.searchParams.get('route');
        const debug = url.searchParams.get('debug') === '1';
        const data = await handleVehicles(env, route, debug);
        return Response.json(data, { headers: corsHeaders });
      }

      if (path === '/api/trip-updates') {
        const stops = await getStops(env, ctx);
        const trips = await handleTripUpdates(env, stops);
        return Response.json({ timestamp: new Date().toISOString(), count: Object.keys(trips).length, trips }, { headers: corsHeaders });
      }

      if (path === '/api/combined') {
        const route = url.searchParams.get('route');
        const data = await handleCombined(env, ctx, route);
        return Response.json(data, { headers: corsHeaders });
      }

      if (path === '/api/routes') {
        const data = await handleRoutes(env);
        return Response.json(data, { headers: corsHeaders });
      }

      if (path === '/api/debug') {
        const authKey = env.ACT_AUTH_KEY;
        const buffer = await fetchProtobuf(env.ACT_VEHICLE_POSITIONS_URL, authKey);
        const bytes = new Uint8Array(buffer);

        // Parse manually to see raw field structure
        const debugInfo = { bufferSize: bytes.length, entities: [] };
        const reader = new ProtobufReader(buffer);

        while (reader.hasMore() && debugInfo.entities.length < 3) {
          const tag = reader.readVarint();
          const fieldNum = tag >>> 3;
          const wireType = tag & 0x7;

          if (fieldNum === 2 && wireType === 2) {
            const len = reader.readVarint();
            const entityBytes = reader.readSubMessage(len);
            const entityReader = new ProtobufReader(entityBytes);
            const entityDebug = { fields: [] };

            while (entityReader.hasMore()) {
              const eTag = entityReader.readVarint();
              const eFieldNum = eTag >>> 3;
              const eWireType = eTag & 0x7;

              if (eFieldNum === 4 && eWireType === 2) {
                // Vehicle position
                const vpLen = entityReader.readVarint();
                const vpBytes = entityReader.readSubMessage(vpLen);
                const vpReader = new ProtobufReader(vpBytes);
                const vpDebug = { vehiclePositionFields: [] };

                while (vpReader.hasMore()) {
                  const vpTag = vpReader.readVarint();
                  const vpFieldNum = vpTag >>> 3;
                  const vpWireType = vpTag & 0x7;

                  if (vpFieldNum === 1 && vpWireType === 2) {
                    // Trip descriptor
                    const tdLen = vpReader.readVarint();
                    const tdBytes = vpReader.readSubMessage(tdLen);
                    const tdReader = new ProtobufReader(tdBytes);
                    const tdDebug = { tripDescriptorFields: [] };

                    while (tdReader.hasMore()) {
                      const tdTag = tdReader.readVarint();
                      const tdFieldNum = tdTag >>> 3;
                      const tdWireType = tdTag & 0x7;

                      let value = null;
                      if (tdWireType === 2) {
                        const sLen = tdReader.readVarint();
                        value = tdReader.readString(sLen);
                      } else if (tdWireType === 0) {
                        value = tdReader.readVarint();
                      } else {
                        tdReader.skip(tdWireType);
                      }

                      tdDebug.tripDescriptorFields.push({ field: tdFieldNum, wireType: tdWireType, value });
                    }
                    vpDebug.vehiclePositionFields.push({ field: vpFieldNum, wireType: vpWireType, nested: tdDebug });
                  } else {
                    vpDebug.vehiclePositionFields.push({ field: vpFieldNum, wireType: vpWireType });
                    vpReader.skip(vpWireType);
                  }
                }
                entityDebug.fields.push({ field: eFieldNum, wireType: eWireType, nested: vpDebug });
              } else {
                entityDebug.fields.push({ field: eFieldNum, wireType: eWireType });
                entityReader.skip(eWireType);
              }
            }
            debugInfo.entities.push(entityDebug);
          } else {
            reader.skip(wireType);
          }
        }

        return Response.json(debugInfo, { headers: corsHeaders });
      }

      if (path === '/' || path === '/index.html') {
        return new Response(HTML_CONTENT, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      if (path === '/jenny') {
        // Pre-filtered view for routes 53, 4, 5, 3
        const customHtml = HTML_CONTENT
          .replace("var defaultRoutes = null;", "var defaultRoutes = '53,4,5,3';")
          .replace("<title>ACT Bus Tracker</title>", "<title>Jenny's Bus Tracker</title>")
          .replace(">ACT Bus Tracker<", ">Jenny's Buses<");
        return new Response(customHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      if (path === '/9') {
        // Route 9 with commute overlay
        const customHtml = HTML_CONTENT
          .replace("var defaultRoutes = null;", "var defaultRoutes = '9';")
          .replace("var commuteMode = null;", "var commuteMode = { route: '9', morningStops: ['945', '946'], afternoonStops: ['5501', '5502'], morningName: 'Dickson Interchange', afternoonName: 'Westfield Belconnen' };")
          .replace("<title>ACT Bus Tracker</title>", "<title>Route 9 Tracker</title>")
          .replace(">ACT Bus Tracker<", ">Route 9<");
        return new Response(customHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      if (path === '/api/commute') {
        // Get next arrivals at specific stops for a route
        const route = url.searchParams.get('route') || '9';
        const stopsParam = url.searchParams.get('stops') || '945,946';
        const stopIds = stopsParam.split(',');

        const stops = await getStops(env, ctx);
        const trips = await handleTripUpdates(env, stops);

        // Find arrivals at the specified stops for the specified route
        const arrivals = [];
        const now = Math.floor(Date.now() / 1000);

        Object.values(trips).forEach(trip => {
          if (trip.route_id !== route) return;
          trip.stop_updates.forEach(su => {
            if (stopIds.includes(su.stop_id)) {
              const arrivalTime = su.arrival_time || su.departure_time;
              if (arrivalTime && arrivalTime > now) {
                arrivals.push({
                  stop_id: su.stop_id,
                  stop_name: su.stop_name,
                  arrival_time: arrivalTime,
                  arrival_formatted: formatTime(arrivalTime),
                  minutes_away: Math.round((arrivalTime - now) / 60)
                });
              }
            }
          });
        });

        // Sort by arrival time and take the next few
        arrivals.sort((a, b) => a.arrival_time - b.arrival_time);
        const nextArrivals = arrivals.slice(0, 5);

        return Response.json({
          route,
          stops: stopIds,
          timestamp: new Date().toISOString(),
          arrivals: nextArrivals
        }, { headers: corsHeaders });
      }

      return new Response('Not Found', { status: 404 });
    } catch (error) {
      console.error('Error:', error);
      return Response.json({ error: error.message, stack: error.stack }, { status: 500, headers: corsHeaders });
    }
  }
};

const HTML_CONTENT = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>ACT Bus Tracker</title>
    <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
        #map { height: calc(100vh - 60px); width: 100%; }
        .controls {
            height: 60px; background: #1a1a2e; color: white;
            display: flex; align-items: center; padding: 0 16px; gap: 12px;
        }
        .controls h1 { font-size: 1.1rem; font-weight: 600; white-space: nowrap; }
        .control-group { display: flex; align-items: center; gap: 6px; }
        .control-group label { font-size: 0.8rem; color: #aaa; }
        select, button {
            padding: 10px 14px; border-radius: 6px; border: none;
            font-size: 16px; min-height: 44px;
        }
        select {
            background: #2d2d44; color: white; cursor: pointer;
        }
        /* Custom arrow only on non-touch devices - iOS needs native appearance */
        @media (hover: hover) and (pointer: fine) {
            select {
                -webkit-appearance: none; appearance: none;
                background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath fill='%23aaa' d='M6 8L1 3h10z'/%3E%3C/svg%3E");
                background-repeat: no-repeat; background-position: right 10px center; padding-right: 30px;
            }
        }
        button {
            background: #4a6fa5; color: white; cursor: pointer;
            transition: background 0.2s; font-weight: 500;
        }
        button:hover, button:active { background: #5a8fd5; }
        .status { margin-left: auto; font-size: 0.8rem; color: #aaa; text-align: right; white-space: nowrap; }
        .status .count { color: #2ecc71; font-weight: 600; }
        .bus-icon {
            border: 2px solid white; border-radius: 50%; text-align: center;
            font-weight: bold; font-size: 10px; color: white;
            box-shadow: 0 2px 5px rgba(0,0,0,0.3);
        }
        .leaflet-popup-content { margin: 10px; min-width: 200px; }
        .popup-header { font-size: 1.1rem; font-weight: 600; color: #1a1a2e; margin-bottom: 8px; padding-bottom: 8px; border-bottom: 2px solid #4a6fa5; }
        .popup-route { display: inline-block; background: #4a6fa5; color: white; padding: 2px 8px; border-radius: 4px; font-size: 0.9rem; margin-right: 8px; }
        .popup-info { font-size: 0.85rem; color: #555; margin: 4px 0; }
        .popup-info strong { color: #333; }
        .popup-eta { margin-top: 10px; padding-top: 10px; border-top: 1px solid #ddd; }
        .popup-eta-title { font-weight: 600; color: #1a1a2e; margin-bottom: 6px; }
        .stop-item { font-size: 0.8rem; padding: 3px 0; color: #666; }
        .stop-item:first-child { color: #2ecc71; font-weight: 600; }
        .delay-late { color: #e74c3c; }
        .delay-early { color: #3498db; }

        .commute-overlay {
            position: absolute;
            top: 70px;
            right: 10px;
            background: rgba(26, 26, 46, 0.95);
            color: white;
            padding: 12px 16px;
            border-radius: 8px;
            z-index: 1000;
            max-width: 280px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.3);
        }
        .commute-overlay h3 {
            font-size: 0.85rem;
            color: #aaa;
            margin-bottom: 6px;
            font-weight: 500;
        }
        .commute-overlay .next-bus {
            font-size: 1.4rem;
            font-weight: 600;
            color: #2ecc71;
        }
        .commute-overlay .next-bus.no-bus {
            color: #e74c3c;
            font-size: 1rem;
        }
        .commute-overlay .stop-name {
            font-size: 0.8rem;
            color: #aaa;
            margin-top: 4px;
        }
        .commute-overlay .upcoming {
            font-size: 0.75rem;
            color: #888;
            margin-top: 8px;
            padding-top: 8px;
            border-top: 1px solid #333;
        }

        @media (max-width: 700px) {
            body { display: flex; flex-direction: column; }
            #map { order: 1; height: calc(100vh - 120px); }
            .controls {
                order: 2; height: auto; min-height: 120px; padding: 12px;
                flex-wrap: wrap; gap: 10px; justify-content: space-between;
            }
            .controls h1 { display: none; }
            .control-group { flex: 1 1 auto; }
            .control-group label { display: none; }
            select, button { width: 100%; padding: 12px 14px; }
            #route-filter { flex: 2; min-width: 120px; }
            #refresh-interval { flex: 1; min-width: 80px; }
            #refresh-btn { flex: 1; min-width: 100px; }
            .status { width: 100%; text-align: center; padding-top: 4px; border-top: 1px solid #2d2d44; margin-top: 4px; }
            .leaflet-popup-content { min-width: 260px; font-size: 14px; }
            .stop-item { font-size: 0.9rem; padding: 5px 0; }
            .commute-overlay {
                top: auto;
                bottom: 130px;
                right: 10px;
                left: 10px;
                max-width: none;
                text-align: center;
            }
        }
        @media (max-width: 400px) {
            .controls { padding: 8px; }
            select, button { padding: 10px 12px; font-size: 15px; min-height: 40px; }
        }
    </style>
</head>
<body>
    <div class="controls">
        <h1>ACT Bus Tracker</h1>
        <div class="control-group">
            <label for="route-filter">Route:</label>
            <select id="route-filter"><option value="">All Routes</option></select>
        </div>
        <div class="control-group">
            <label for="refresh-interval">Refresh:</label>
            <select id="refresh-interval">
                <option value="15">15s</option>
                <option value="30" selected>30s</option>
                <option value="60">60s</option>
                <option value="0">Manual</option>
            </select>
        </div>
        <button id="refresh-btn">Refresh Now</button>
        <div class="status">
            <span class="count" id="bus-count">0</span> buses |
            Updated: <span id="last-update">--:--:--</span>
        </div>
    </div>
    <div id="map"></div>
    <div id="commute-overlay" class="commute-overlay" style="display:none;">
        <h3 id="commute-title">Next bus to...</h3>
        <div class="next-bus" id="commute-next">--</div>
        <div class="stop-name" id="commute-stop"></div>
        <div class="upcoming" id="commute-upcoming"></div>
    </div>

    <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
    <script>
        const map = L.map('map').setView([-35.2809, 149.1300], 13);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; OpenStreetMap contributors'
        }).addTo(map);

        let markers = {};
        let refreshInterval = null;
        var defaultRoutes = null;
        var commuteMode = null;

        function createBusIcon(route) {
            const colors = { 'R': '#e74c3c', 'B': '#3498db', 'default': '#4a6fa5' };
            let color = colors.default;
            if (route?.startsWith('R')) color = colors.R;
            if (route?.startsWith('B')) color = colors.B;
            return L.divIcon({
                className: 'bus-marker',
                html: '<div class="bus-icon" style="background:'+color+';width:28px;height:28px;line-height:28px;">'+(route || '?')+'</div>',
                iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14]
            });
        }

        function formatDelay(seconds) {
            if (!seconds || seconds === 0) return 'On time';
            // Sanity check: ignore unreasonable delays (more than 2 hours)
            if (seconds > 7200 || seconds < -7200) return 'On time';
            const mins = Math.round(seconds / 60);
            if (mins > 0) return '<span class="delay-late">'+mins+' min late</span>';
            return '<span class="delay-early">'+Math.abs(mins)+' min early</span>';
        }

        function createPopupContent(v) {
            let html = '<div class="popup-header"><span class="popup-route">Route '+(v.route_id || '?')+'</span>Bus '+(v.vehicle_label || v.vehicle_id || 'Unknown')+'</div>';
            html += '<div class="popup-info"><strong>Speed:</strong> '+(v.speed_kmh ? v.speed_kmh+' km/h' : 'N/A')+'</div>';
            html += '<div class="popup-info"><strong>Bearing:</strong> '+(v.bearing ? Math.round(v.bearing)+'°' : 'N/A')+'</div>';
            html += '<div class="popup-info"><strong>Updated:</strong> '+(v.timestamp_formatted || 'N/A')+'</div>';
            if (v.stop_updates && v.stop_updates.length > 0) {
                html += '<div class="popup-eta"><div class="popup-eta-title">Upcoming Stops:</div>';
                v.stop_updates.slice(0, 5).forEach(function(stop) {
                    var time = stop.arrival_formatted || stop.departure_formatted || '?';
                    var delay = formatDelay(stop.arrival_delay || stop.departure_delay);
                    var name = stop.stop_name || ('Stop '+stop.stop_id);
                    html += '<div class="stop-item">'+name+': '+time+' ('+delay+')</div>';
                });
                html += '</div>';
            } else if (v.next_stop) {
                var ns = v.next_stop;
                var name = ns.stop_name || ('Stop '+ns.stop_id);
                html += '<div class="popup-eta"><div class="popup-eta-title">Next Stop:</div><div class="stop-item">'+name+': '+(ns.arrival_formatted || ns.departure_formatted || '?')+'</div></div>';
            }
            return html;
        }

        async function updateBuses(retryCount = 0) {
            var routeFilter = document.getElementById('route-filter').value || defaultRoutes;
            var url = routeFilter ? '/api/combined?route='+encodeURIComponent(routeFilter) : '/api/combined';
            var statusEl = document.getElementById('last-update');

            // Show loading state
            if (retryCount === 0) {
                statusEl.textContent = 'Loading...';
            } else {
                statusEl.textContent = 'Retry ' + retryCount + '...';
            }

            try {
                var response = await fetch(url);
                if (!response.ok) {
                    throw new Error('API returned ' + response.status);
                }
                var data = await response.json();

                if (!data.vehicles || data.vehicles.length === 0) {
                    // Empty response - might be a cold start, retry
                    if (retryCount < 3) {
                        console.log('Empty response, retrying in 2s...');
                        setTimeout(function() { updateBuses(retryCount + 1); }, 2000);
                        return;
                    }
                }

                var seenVehicles = {};

                data.vehicles.forEach(function(v) {
                    var id = v.id || v.vehicle_id;
                    seenVehicles[id] = true;
                    var latLng = [v.latitude, v.longitude];
                    var icon = createBusIcon(v.route_id);
                    var popupContent = createPopupContent(v);

                    if (markers[id]) {
                        markers[id].setLatLng(latLng).setIcon(icon).getPopup().setContent(popupContent);
                    } else {
                        markers[id] = L.marker(latLng, { icon: icon }).addTo(map).bindPopup(popupContent);
                    }
                });

                Object.keys(markers).forEach(function(id) {
                    if (!seenVehicles[id]) { map.removeLayer(markers[id]); delete markers[id]; }
                });

                document.getElementById('bus-count').textContent = data.count;
                statusEl.textContent = new Date().toLocaleTimeString();
            } catch (error) {
                console.error('Error:', error);
                // Retry on failure
                if (retryCount < 3) {
                    console.log('Fetch failed, retrying in 2s...');
                    setTimeout(function() { updateBuses(retryCount + 1); }, 2000);
                } else {
                    statusEl.textContent = 'Error - tap Refresh';
                }
            }
        }

        async function loadRoutes(retryCount = 0) {
            try {
                var response = await fetch('/api/routes');
                if (!response.ok) {
                    throw new Error('API returned ' + response.status);
                }
                var data = await response.json();
                var select = document.getElementById('route-filter');

                // Clear existing options except first "All Routes"
                while (select.options.length > 1) {
                    select.remove(1);
                }

                // If we have default routes, add a custom option for them
                if (defaultRoutes) {
                    var customOption = document.createElement('option');
                    customOption.value = defaultRoutes;
                    customOption.textContent = 'My Routes ('+defaultRoutes.split(',').join(', ')+')';
                    customOption.selected = true;
                    select.appendChild(customOption);
                }

                data.routes.forEach(function(route) {
                    var option = document.createElement('option');
                    option.value = route;
                    option.textContent = 'Route '+route;
                    select.appendChild(option);
                });
            } catch (error) {
                console.error('Error loading routes:', error);
                if (retryCount < 2) {
                    setTimeout(function() { loadRoutes(retryCount + 1); }, 2000);
                }
            }
        }

        function setupRefresh() {
            var seconds = parseInt(document.getElementById('refresh-interval').value);
            if (refreshInterval) { clearInterval(refreshInterval); refreshInterval = null; }
            if (seconds > 0) { refreshInterval = setInterval(updateBuses, seconds * 1000); }
        }

        document.getElementById('refresh-btn').addEventListener('click', updateBuses);
        document.getElementById('route-filter').addEventListener('change', updateBuses);
        document.getElementById('refresh-interval').addEventListener('change', setupRefresh);

        async function updateCommute() {
            if (!commuteMode) return;

            var hour = new Date().getHours();
            var isMorning = hour < 12;
            var stops = isMorning ? commuteMode.morningStops : commuteMode.afternoonStops;
            var destName = isMorning ? commuteMode.afternoonName : commuteMode.morningName;

            document.getElementById('commute-overlay').style.display = 'block';
            document.getElementById('commute-title').textContent = 'Next bus to ' + destName;

            try {
                var response = await fetch('/api/commute?route=' + commuteMode.route + '&stops=' + stops.join(','));
                var data = await response.json();

                if (data.arrivals && data.arrivals.length > 0) {
                    var next = data.arrivals[0];
                    var minText = next.minutes_away <= 1 ? 'Arriving now!' : next.minutes_away + ' min';
                    document.getElementById('commute-next').textContent = minText;
                    document.getElementById('commute-next').className = 'next-bus';
                    document.getElementById('commute-stop').textContent = 'at ' + next.stop_name;

                    if (data.arrivals.length > 1) {
                        var upcoming = data.arrivals.slice(1, 4).map(function(a) {
                            return a.minutes_away + ' min';
                        }).join(', ');
                        document.getElementById('commute-upcoming').textContent = 'Then: ' + upcoming;
                    } else {
                        document.getElementById('commute-upcoming').textContent = '';
                    }
                } else {
                    document.getElementById('commute-next').textContent = 'No buses scheduled';
                    document.getElementById('commute-next').className = 'next-bus no-bus';
                    document.getElementById('commute-stop').textContent = '';
                    document.getElementById('commute-upcoming').textContent = '';
                }
            } catch (error) {
                console.error('Commute error:', error);
                document.getElementById('commute-next').textContent = 'Error loading';
                document.getElementById('commute-next').className = 'next-bus no-bus';
            }
        }

        // Wait for map to be ready before loading data
        map.whenReady(function() {
            loadRoutes();
            updateBuses();
            setupRefresh();
            updateCommute();
            if (commuteMode) setInterval(updateCommute, 30000);
        });
    </script>
</body>
</html>`;
