"""Plan one day of deliveries: read orders.csv, ask the DayRoute Engine API for the routes, print them, draw map.html.

Python 3.9 or newer and one package:  pip install requests   (on Windows also: pip install tzdata)
Run it:                               python plan_routes.py orders.csv
"""
import csv
import json
import os
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

import requests

API_URL = os.environ.get("DAYROUTE_API_URL", "https://solver.dayroute.app")
API_KEY = os.environ.get("DAYROUTE_API_KEY", "dayroute-demo-public-key-v1")  # the public demo key
HEADERS = {"api-key": API_KEY}

DAY = "2026-11-02"
ZONE = ZoneInfo("America/New_York")
DEPOT = {"latitude": 40.738816, "longitude": -73.939558}  # Borden Avenue, Queens
VANS = {"van-1": 30, "van-2": 32}  # name and cost per hour of each driver
VAN_LIMIT_LB = 1000


# Step 1: read the orders
def read_orders(path):
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


# Step 2: build the request
def at(clock):
    """'09:30' on the planning day, with New York's UTC offset: 2026-11-02T09:30:00-05:00."""
    return datetime.fromisoformat(f"{DAY}T{clock}").replace(tzinfo=ZONE).isoformat()


def build_request(orders):
    shipments = [
        {
            "label": o["order_id"],
            "deliveries": [
                {
                    "arrivalLocation": {"latitude": float(o["latitude"]), "longitude": float(o["longitude"])},
                    "duration": f"{int(o['minutes']) * 60}s",
                    "timeWindows": [{"startTime": at(o["open"]), "endTime": at(o["close"])}],
                }
            ],
            "loadDemands": {"weight_lb": {"amount": o["weight_lb"]}},
        }
        for o in orders
    ]
    vehicles = [
        {
            "label": name,
            "startLocation": DEPOT,
            "endLocation": DEPOT,
            "startTimeWindows": [{"startTime": at("08:00")}],
            "endTimeWindows": [{"endTime": at("17:00")}],
            "loadLimits": {"weight_lb": {"maxLoad": str(VAN_LIMIT_LB)}},
            "costPerHour": cost_per_hour,
            "costPerKilometer": 0.5,
        }
        for name, cost_per_hour in VANS.items()
    ]
    return {
        "model": {
            "globalStartTime": at("00:00"),
            "globalEndTime": at("23:59"),
            "shipments": shipments,
            "vehicles": vehicles,
        },
        "timeout": "20s",
        "populatePolylines": True,  # the line of each route, for the map
    }


# Step 3: send it, and check the answer before reading the routes
def solve(request):
    r = requests.post(f"{API_URL}/optimize", json=request, headers=HEADERS, timeout=120)
    if r.status_code >= 300:  # wrong key, over a limit of the key, server busy
        sys.exit(f"HTTP {r.status_code}: {r.text}")
    answer = r.json()
    if "error" in answer:  # the call worked (HTTP 201), the request inside it is wrong
        sys.exit(f"HTTP {r.status_code}, but the request is invalid:\n{answer['error']['message']}")
    for warning in answer.get("validationErrors", []):  # for example a misspelled field, which is ignored
        print("Warning:", warning.get("displayName"), warning.get("errorMessage"))
    return answer


# Step 4: print each route's schedule
def clock(timestamp):
    """'2026-11-02T13:05:00Z' as New York time: '8:05 AM'."""
    utc = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    return utc.astimezone(ZONE).strftime("%I:%M %p").lstrip("0")


def print_routes(answer, orders):
    for route in answer.get("routes", []):
        visits = route.get("visits", [])
        if not visits:
            continue  # a van that stays at the depot
        miles = route["metrics"]["travelDistanceMeters"] / 1609.344
        print(f"\n{route['vehicleLabel']}: {len(visits)} stops, {miles:.1f} miles")
        print(f"  {clock(route['vehicleStartTime']):>8}  leave the depot")
        for visit in visits:
            order = orders[visit.get("shipmentIndex", 0)]  # index 0 is left out of the answer
            print(f"  {clock(visit['startTime']):>8}  {order['order_id']}  {order['street']} ({order['open']}-{order['close']})")
        print(f"  {clock(route['vehicleEndTime']):>8}  back at the depot")


# Step 6: say why an order was left out
def print_skipped(answer):
    skipped = answer.get("skippedShipments", [])
    if not skipped:
        return
    print("\nNot planned:")
    for s in skipped:
        print(f"  {s['label']}  {', '.join(sorted({r['code'] for r in s.get('reasons', [])})) or 'no single reason'}")
    # the stored request explains the same in words, with what to change
    r = requests.get(f"{API_URL}/v1/requests/{answer['_id']}", headers=HEADERS, timeout=30)
    r.raise_for_status()
    for d in (r.json().get("diagnostics") or {}).get("skippedShipments", []):
        print(f"\n  {d['label']}: {d['summary']}\n  Fix: {d.get('fix', '-')}")


# Step 7: draw the routes on a map
def decode_line(points):
    """An encoded polyline (precision 5) as a list of [latitude, longitude]."""
    line, lat, lng, i = [], 0, 0, 0
    while i < len(points):
        step = []
        for _ in range(2):
            shift = value = 0
            while True:
                byte = ord(points[i]) - 63
                i += 1
                value |= (byte & 31) << shift
                shift += 5
                if byte < 32:
                    break
            step.append(~(value >> 1) if value & 1 else value >> 1)
        lat, lng = lat + step[0], lng + step[1]
        line.append([lat / 1e5, lng / 1e5])
    return line


MAP_PAGE = """<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Delivery routes</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html, body, #map { height: 100%; margin: 0 }</style>
<div id="map"></div>
<script>
const data = __DATA__
const map = L.map('map')
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map)
const text = (s) => Object.assign(document.createElement('div'), { textContent: s })
const colors = ['#2F5BEA', '#D9480F', '#2B8A3E', '#862E9C']
const all = [data.depot]
data.routes.forEach((route, r) => {
  const color = colors[r % colors.length]
  L.polyline(route.line, { color, weight: 4, opacity: 0.8 }).addTo(map)
  for (const stop of route.stops) {
    L.circleMarker(stop.place, { radius: 7, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 })
      .bindPopup(text(stop.text)).addTo(map)
    all.push(stop.place)
  }
})
for (const stop of data.skipped) {
  L.circleMarker(stop.place, { radius: 7, color: '#868E96', weight: 3, fillColor: '#fff', fillOpacity: 1 })
    .bindPopup(text(stop.text)).addTo(map)
  all.push(stop.place)
}
L.marker(data.depot).bindPopup('Depot').addTo(map)
map.fitBounds(all, { padding: [30, 30] })
</script>
</html>
"""


def write_map(answer, orders, path):
    def place(order):
        return [float(order["latitude"]), float(order["longitude"])]

    routes = []
    for route in answer.get("routes", []):
        if not route.get("visits"):
            continue
        stops = []
        for number, visit in enumerate(route["visits"], start=1):
            order = orders[visit.get("shipmentIndex", 0)]
            text = f"{route['vehicleLabel']}, stop {number}: {order['order_id']}, {clock(visit['startTime'])}, {order['street']}"
            stops.append({"place": place(order), "text": text})
        routes.append({"line": decode_line(route["routePolyline"]["points"]), "stops": stops})
    skipped = []
    for s in answer.get("skippedShipments", []):
        order = orders[s.get("index", 0)]
        skipped.append({"place": place(order), "text": f"Not planned: {order['order_id']}, {order['street']}"})
    data = {"depot": [DEPOT["latitude"], DEPOT["longitude"]], "routes": routes, "skipped": skipped}
    with open(path, "w", encoding="utf-8") as f:
        f.write(MAP_PAGE.replace("__DATA__", json.dumps(data).replace("</", "<\\/")))
    print(f"\nWrote {path}")


if __name__ == "__main__":
    orders = read_orders(sys.argv[1] if len(sys.argv) > 1 else "orders.csv")
    answer = solve(build_request(orders))
    print_routes(answer, orders)
    print_skipped(answer)
    write_map(answer, orders, "map.html")
