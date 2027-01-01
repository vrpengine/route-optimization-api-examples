# VRP Engine API examples

VRP Engine by EzOps is a route optimization API: send your stops and vehicles in one JSON request and get a route
for every vehicle, with the order and the time of each stop.

It was called DayRoute Engine until January 2027. The old API address and demo key keep working.

This repository holds examples only: Python, JavaScript (Node.js) and curl, plus request bodies to start from. The
source code of the engine is not here. Full documentation: https://vrpengine.com/docs. OpenAPI 3.1 file:
https://vrpengine.com/docs/openapi.json

## Run one

The examples use the public demo key, so they run without an account.

**Python** (3.9 or newer): read orders from a CSV file, print each van's schedule, say why an order was left out, draw a map.

```bash
cd python
pip install requests          # on Windows also: pip install tzdata
python plan_routes.py orders.csv
```

**JavaScript** (Node.js 18 or newer, no packages): queue a job and poll it, then add a pickup at 11:00 and plan the rest
of the day again while the stops already done stay as they were.

```bash
cd javascript
node plan_day.mjs
```

**curl** (7.76 or newer):

```bash
cd curl
./validate.sh ../requests/capacity.json         # check a request without solving it
./optimize.sh ../requests/time-windows.json     # solve and wait
./optimize-long.sh ../requests/capacity.json    # queue a job and poll it
```

Both programs write `map.html`; open it in a browser. `output.txt` in each folder is what a real run printed. Your times
may differ a little, because road data is updated.

The two programs are explained step by step in the docs:
[Python tutorial](https://vrpengine.com/docs/python-tutorial),
[JavaScript tutorial](https://vrpengine.com/docs/javascript-tutorial).

## Request bodies

Small, complete requests in `requests/`, the same as in the [Cookbook](https://vrpengine.com/docs/cookbook).

| File | What it shows |
|---|---|
| [`time-windows.json`](requests/time-windows.json) | [A customer who is there in the morning or in the afternoon, not over lunch](https://vrpengine.com/docs/cookbook#ex-two-time-windows) |
| [`pickup-and-delivery.json`](requests/pickup-and-delivery.json) | [A parcel picked up at one address and delivered to another by the same van](https://vrpengine.com/docs/cookbook#ex-pickup-delivery-pair) |
| [`capacity.json`](requests/capacity.json) | [Weight and volume limits on a small van and a truck](https://vrpengine.com/docs/cookbook#ex-capacity-weight-volume) |
| [`technician-skills.json`](requests/technician-skills.json) | [Jobs that only some technicians can do](https://vrpengine.com/docs/cookbook#ex-technician-skills) |
| [`add-order-mid-day.json`](requests/add-order-mid-day.json) | [A van that has served its first stop, and an order (`order-3`) that is not in its route yet](https://vrpengine.com/docs/cookbook#ex-injected-constraint) |

Longer examples in the docs, each with its answer explained:
[pickup and delivery](https://vrpengine.com/docs/pickup-and-delivery),
[several time windows](https://vrpengine.com/docs/multiple-time-windows),
[soft time windows](https://vrpengine.com/docs/soft-time-windows),
[capacity by weight and volume](https://vrpengine.com/docs/capacity-weight-volume),
[technician skills](https://vrpengine.com/docs/technician-skills),
[lunch break](https://vrpengine.com/docs/driver-lunch-break),
[maximum stops per route](https://vrpengine.com/docs/max-stops-per-route),
[several depots](https://vrpengine.com/docs/multi-depot),
[open routes](https://vrpengine.com/docs/open-routes),
[adding orders during the day](https://vrpengine.com/docs/add-orders-during-the-day).

## Your own key

Set two environment variables; the code stays as it is.

```bash
export DAYROUTE_API_KEY=...                          # default: the public demo key
export DAYROUTE_API_URL=https://api.vrpengine.com    # default
```

The demo key has [limits](https://vrpengine.com/docs/getting-started#api-key), and anyone who has a request's id can read
that request and its answer: never send real customer names, addresses or phone numbers with it. The same page says how
to get a key of your own.

Two things to know before you write your own client:

- An invalid request answers HTTP 201 with an `error` field. Check for it before you read `routes`.
- A misspelled field is ignored and reported in `validationErrors`. Read that list on every answer.

## License

The example code and data are under the [MIT license](LICENSE). It does not cover VRP Engine itself.

Maps in the examples use [Leaflet](https://leafletjs.com) and © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
