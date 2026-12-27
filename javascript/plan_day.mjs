// Plan a delivery day for three vans, then add a pickup that comes in at 11:00 and plan the rest of the day again.
// Node.js 18 or newer, no packages to install. Keep stops.json next to this file and run: node plan_day.mjs
import { readFile, writeFile } from 'node:fs/promises'

const API_URL = process.env.DAYROUTE_API_URL ?? 'https://solver.dayroute.app'
const API_KEY = process.env.DAYROUTE_API_KEY ?? 'dayroute-demo-public-key-v1' // the public demo key

const DAY = '2026-11-02'
const at = (clock) => `${DAY}T${clock}:00-05:00` // New York in November is UTC-5
const newYork = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })
const clock = (timestamp) => newYork.format(new Date(timestamp)).padStart(8)

// Step 1: turn the stops into a request
const { depot, vans, vanBoxes, stops } = JSON.parse(await readFile(new URL('stops.json', import.meta.url), 'utf8'))

function toShipment(stop) {
  const visit = {
    arrivalLocation: { latitude: stop.place[0], longitude: stop.place[1] },
    duration: `${stop.minutes * 60}s`,
    timeWindows: [{ startTime: at(stop.open), endTime: at(stop.close) }],
  }
  return {
    label: stop.id,
    // a delivery is on board when the van leaves; a pickup is collected on the way and comes back to the depot
    ...(stop.collect ? { pickups: [visit] } : { deliveries: [visit] }),
    loadDemands: { boxes: { amount: String(stop.boxes) } },
  }
}

function buildRequest(orders, options) {
  return {
    model: {
      globalStartTime: at('00:00'),
      globalEndTime: at('23:59'),
      shipments: orders.map(toShipment),
      vehicles: vans.map((van) => ({
        label: van.name,
        startLocation: depot,
        endLocation: depot,
        startTimeWindows: [{ startTime: at('08:00'), endTime: at('08:30') }],
        endTimeWindows: [{ endTime: at('17:00') }],
        loadLimits: { boxes: { maxLoad: String(vanBoxes) } },
        costPerHour: van.costPerHour,
        costPerKilometer: 0.5,
      })),
    },
    populatePolylines: true, // the line of each route, for the map
    ...options,
  }
}

// Step 2: queue the job
async function call(method, path, body) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'api-key': API_KEY, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`) // 400, 401, 429…
  return res.json()
}

// Step 3: ask for the result until it is there
async function solve(request) {
  const { _id } = await call('POST', '/optimize-long', request)
  const deadline = Date.now() + 5 * 60_000
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const job = await call('GET', `/v1/requests/${_id}`)
    if (job.status === 'processing') {
      const { phase, elapsedSeconds, bestCost } = job.progress ?? {}
      console.log(`  ${phase}: ${Math.round(elapsedSeconds ?? 0)} s, best cost so far ${bestCost?.toFixed(2) ?? 'none'}`)
      continue
    }
    console.log(`  ${job.status}`)
    if (job.status !== 'success') throw new Error(job.jsonOutput?.error?.message ?? `The job ended as ${job.status}`)
    for (const w of job.jsonOutput.validationErrors ?? []) console.warn('Warning:', w.displayName, w.errorMessage)
    return job.jsonOutput
  }
  throw new Error(`No answer after 5 minutes: read ${API_URL}/v1/requests/${_id} later`)
}

// Step 4: print the routes
function printRoutes(plan, orders, done = []) {
  plan.routes.forEach((route, r) => {
    const visits = route.visits ?? []
    if (!visits.length) return
    console.log(`\n${route.vehicleLabel}: ${visits.length} stops, ${(route.metrics.travelDistanceMeters / 1609.344).toFixed(1)} miles, back at ${clock(route.vehicleEndTime).trim()}`)
    visits.forEach((visit, i) => {
      const order = orders[visit.shipmentIndex ?? 0] // index 0 is left out of the answer
      const note = i < (done[r] ?? 0) ? '  (done or on the way)' : order.collect ? '  <- new' : ''
      console.log(`  ${clock(visit.startTime)}  ${order.id}  ${order.street}${note}`)
    })
  })
  for (const s of plan.skippedShipments ?? []) console.log(`Not planned: ${s.label}`)
}

// Step 5: find what each van has already done
function doneAt(plan, now) {
  // transition i is the drive to visit i: once it has started, that stop is done, in progress, or next for the driver
  return plan.routes.map((route) => {
    const drives = (route.transitions ?? []).slice(0, route.visits?.length ?? 0)
    return drives.filter((drive) => new Date(drive.startTime) <= new Date(now)).length
  })
}

// Step 6: keep that part and plan the rest again
function keepDone(plan, done, now) {
  const used = plan.routes.map((route, r) => ({ route, r })).filter(({ route }) => route.visits?.length)
  // a van on its way back, or back already, is finished: its end is fixed too, so it takes no new stop
  const finished = (route) => new Date(route.transitions.at(-1).startTime) <= new Date(now)
  return {
    injectedSolutionConstraint: {
      routes: used.map(({ route, r }) => ({
        vehicleIndex: r,
        vehicleStartTime: route.vehicleStartTime,
        visits: route.visits.map((v) => ({ shipmentIndex: v.shipmentIndex ?? 0, isPickup: v.isPickup ?? false, startTime: v.startTime })),
        ...(finished(route) && { vehicleEndTime: route.vehicleEndTime }),
      })),
      constraintRelaxations: used.filter(({ route }) => !finished(route)).map(({ r }) => ({
        vehicleIndices: [r],
        // from this visit on, the order and the times may change; the boxes are on board, so stops stay on their van
        relaxations: [{ level: 'RELAX_VISIT_TIMES_AND_SEQUENCE_AFTER_THRESHOLD', thresholdVisitCount: done[r] + 1 }],
      })),
    },
  }
}

// Step 7: draw both plans on one map
function mapPage(data) {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Delivery day</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html, body, #map { height: 100%; margin: 0 }</style>
<div id="map"></div>
<script>
const { depot, plans } = ${JSON.stringify(data).replaceAll('</', '<\\/')}
const colors = ['#2F5BEA', '#D9480F', '#2B8A3E']
const map = L.map('map')
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map)

// an encoded polyline (precision 5) as [latitude, longitude] pairs
function decodeLine(points) {
  const line = []
  let i = 0, lat = 0, lng = 0
  const next = () => {
    let value = 0, shift = 0, byte
    do { byte = points.charCodeAt(i++) - 63; value |= (byte & 31) << shift; shift += 5 } while (byte >= 32)
    return value & 1 ? ~(value >> 1) : value >> 1
  }
  while (i < points.length) { lat += next(); lng += next(); line.push([lat / 1e5, lng / 1e5]) }
  return line
}

const layers = {}
for (const plan of plans) {
  const layer = layers[plan.name] = L.layerGroup()
  plan.routes.forEach((route, r) => {
    const color = colors[r % colors.length]
    if (route.line) L.polyline(decodeLine(route.line), { color, weight: 4, opacity: 0.8 }).addTo(layer)
    for (const stop of route.stops) {
      const popup = Object.assign(document.createElement('div'), { textContent: stop.text })
      L.circleMarker(stop.place, {
        radius: stop.isNew ? 11 : 7, color: stop.isNew ? '#000' : '#fff', weight: 2,
        fillColor: stop.done ? '#868E96' : color, fillOpacity: 1,
      }).bindPopup(popup).addTo(layer)
    }
  })
}
L.control.layers(layers, null, { collapsed: false }).addTo(map)
layers[plans.at(-1).name].addTo(map)
L.marker(depot).bindPopup('Depot').addTo(map)
map.fitBounds(plans.at(-1).routes.flatMap((r) => r.stops.map((s) => s.place)), { padding: [30, 30] })
</script>
</html>
`
}

const forMap = (name, plan, orders, done = []) => ({
  name,
  routes: plan.routes.map((route, r) => ({
    line: route.routePolyline?.points,
    stops: (route.visits ?? []).map((visit, i) => {
      const order = orders[visit.shipmentIndex ?? 0]
      const text = `${route.vehicleLabel}, stop ${i + 1}: ${order.id}, ${clock(visit.startTime).trim()}, ${order.street}`
      return { place: order.place, text, done: i < (done[r] ?? 0), isNew: Boolean(order.collect) }
    }),
  })),
})

// The day itself
console.log('Morning plan')
const morning = await solve(buildRequest(stops, { searchMode: 'CONSUME_ALL_AVAILABLE_TIME', timeout: '15s' }))
printRoutes(morning, stops)

// 11:00: a customer calls, 12 boxes to collect between 12:00 and 15:00
const now = at('11:00')
const pickup = { id: 'R-01', street: 'Canal Street, Manhattan', place: [40.723051, -74.006839], open: '12:00', close: '15:00', minutes: 10, boxes: 12, collect: true }
const orders = [...stops, pickup] // at the end, so every other order keeps its index

console.log('\nPlan at 11:00')
const done = doneAt(morning, now)
const afternoon = await solve(buildRequest(orders, keepDone(morning, done, now)))
printRoutes(afternoon, orders, done)

const moved = morning.routes.flatMap((route, r) => (route.visits ?? []).slice(0, done[r]).filter((visit, i) => {
  const after = afternoon.routes[r].visits[i]
  return after.shipmentIndex !== visit.shipmentIndex || Math.abs(new Date(after.startTime) - new Date(visit.startTime)) > 60_000
}))
console.log(`\nStops already done that moved: ${moved.length}`)

await writeFile('map.html', mapPage({
  depot: [depot.latitude, depot.longitude],
  plans: [forMap('Morning plan', morning, stops), forMap('Plan at 11:00', afternoon, orders, done)],
}))
console.log('Wrote map.html')
