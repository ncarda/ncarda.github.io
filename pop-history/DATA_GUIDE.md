# Data Guide — U.S. Population History Map

The map in `pop-history/index.html` is fully client-side. It fetches four static files from `pop-history/data/`; there are no API calls, keys, cookies, or runtime data services. The bundled data already covers **all 24 decennial census years from 1790 through 2020** and can be replaced file-for-file as better or more detailed datasets become available.

## Folder structure

```
pop-history/
├── index.html                  # Page shell, SVG map layers, controls, timeline
├── pop-history.css              # Map/controls/tooltip/timeline styles (uses shared tokens)
├── pop-history.js               # Data loading, projection, rendering, interactions
├── DATA_GUIDE.md                # This file
├── data/
│   ├── states_history.topojson  # Combined historical state/territory boundaries, one object per year
│   ├── state_populations.json   # U.S. totals and population series per state/territory
│   ├── cities.json              # Major cities with lon/lat and population by census year
│   └── population_center.json   # Census mean center of population, 1790–2020
└── vendor/
    ├── d3-array.min.js          # d3-array 3.2.4 (local)
    ├── d3-geo.min.js            # d3-geo 3.1.1 (local)
    └── topojson-client.min.js   # topojson-client 3.1.0 (local)
```

The app reads `years` from `state_populations.json` as the timeline source of truth. Every other file must use the same years, in the same order. Each year needs a matching `objects.states_<year>` object in the TopoJSON and one entry in each JSON array/map.

The page must be served over HTTP (for example `python -m http.server 8000` from the repository root) because it loads these files with `fetch`; opening `index.html` from `file://` will show the in-page load error.

---

## 1. `data/states_history.topojson`

A single TopoJSON v1 `Topology` in WGS84 longitude/latitude, with shared quantized arcs across all years and objects named `states_<year>`.

```json
{
  "type": "Topology",
  "bbox": [-179.1294, 18.9123, -66.9499, 71.3896],
  "transform": { "scale": [0.0001122, 0.0000525], "translate": [-179.1294, 18.9123] },
  "objects": {
    "states_1900": {
      "type": "GeometryCollection",
      "geometries": [
        {
          "type": "MultiPolygon",
          "id": "ak_district",
          "arcs": [[[1266]], [[1267]]],
          "properties": {
            "name": "Alaska District",
            "fullName": "Alaska District",
            "abbr": "AK",
            "series": "ak",
            "kind": "Unorganized Territory",
            "area_sqmi": 575301
          }
        }
      ]
    },
    "states_1910": { "type": "GeometryCollection", "geometries": [] }
  },
  "arcs": []
}
```

Geometry properties:

| Property | Type | Meaning |
| --- | --- | --- |
| `id` (geometry id) | string | Unique entity id for that year, e.g. `va_state`, `ak_district`, `ok_terr`. |
| `name` | string | Display name, e.g. `"Virginia"`, `"Northwest Territory"`. |
| `fullName` | string | Source full name (currently usually the same as `name`). |
| `abbr` | string | 2-letter label/code; for states the postal code, for territories the source id prefix (e.g. `"NW"`, `"IT"`). |
| `series` | string | Key into `state_populations.json` → `series`. Links all entities that share a lineage (state/territory versions of the same state). |
| `kind` | string | `"State"`, `"Territory"`, `"Unorganized Territory"`, or `"Other"` (used for unrecognized/historical entities such as Deseret or the Vermont Republic). |
| `area_sqmi` | number | Land+water area in square miles for the polygon as of that year; used for the Density shade mode. |

Rendering/authoring requirements:

- Polygons must be WGS84 lon/lat and small regions with **clockwise exterior rings / counter-clockwise holes** for d3-geo spherical clipping. The bundled source shapefile already follows this convention.
- Remove collapsed or near-zero-area polygons (the bundled build drops polygons under `2e-5` sq° and uses TopoJSON quantization `1e6`). Otherwise d3-geo treats a degenerate ring as covering the entire sphere and paints whole inset rectangles.
- Alaska and Hawaii can use ordinary lon/lat polygons in the `[-180, 180]` range; `geoAlbersUsa` places them in its built-in insets whenever their features exist in the year's object.
- Alaska/Hawaii appear once their entities exist in the source (1870 for Alaska, 1900 for Hawaii in the bundled data). An entity with no `series` population still renders in the no-data color.
- An entity may be present only in the years it existed; `id` values can differ across years while sharing `series` (for example `al_terr` → `al_state`).

Bundled provenance: year-end snapshots (31 December) from the public-domain `US_HistStateTerr_Gen05` shapefile of the *Atlas of Historical County Boundaries* (Newberry Library, CC0 1.0; the source license explicitly supersedes earlier CC BY-NC-SA notices). The AHCB dataset ends in 2000, so 2010 and 2020 reuse the 31 December 2000 boundaries; no state boundaries changed in that period. The 1850 snapshot therefore includes California (admitted 9 September 1850) and Utah/New Mexico territories.

---

## 2. `data/state_populations.json`

Population counts and the national totals used for shares and timeline headings.

```json
{
  "years": [1790, 1800, 1810, 1900, 2020],
  "us_total": { "1790": 3929214, "1800": 5308483, "1810": 7239881, "1900": 76212168, "2020": 331449281 },
  "series": {
    "va": {
      "name": "Virginia",
      "abbr": "VA",
      "population": {
        "1790": 821487, "1800": 886149, "1810": 983152, "1900": 1854184, "2020": 8631393
      }
    },
    "it": {
      "name": "Indian Territory",
      "abbr": "IT",
      "population": {
        "1790": null, "1800": null, "1810": null, "1900": 349313, "2020": null
      }
    }
  }
}
```

- `years`: sorted integer census years; currently all 24 from `1790` to `2020`.
- `us_total`: official U.S. resident population keyed by year string. This is the denominator for tooltip shares and the number shown in the heading and timeline.
- `series.<key>.population`: numeric count for every year (keys are year strings). Use `null` when no census count exists for that year/entity; an active entity with a count of `0` is also displayed as “No census count”. The chart skips null and zero values.
- `series` keys currently comprise the 51 modern state/DC postal codes in lowercase plus 9 historical-only keys: `dk` (Dakota Territory), `ds` (Deseret), `er` (Erie Triangle), `it` (Indian Territory), `nw` (Northwest Territory), `ol` (Orleans Territory), `sw` (Southwest Territory), `ub` (Uncertain Boundary Area), and `uf` (Unorganized Federal Territory). Generation used a lowercased source-id prefix (e.g. `va_state`/`va_terr` → `va`); each census year has at most one active entity per prefix. Series names use the final/modern state name even when an early geometry is a territory, while the hover card title comes from the geometry's `name`.
- Every geometry's `series` property must have an entry here. A feature's selected-year population is `series[geometry.series].population[year]`; its sparkline is the full series across `years`.

Aggregation notes for the bundled file:

- 1910–2020 state/DC counts come from the Census Bureau's resident-population change table; 1790–1900 counts come from the Census-return state tables compiled on Wikipedia's *List of U.S. states and territories by historical population* (modern-boundary rows).
- To keep historical polygons consistent with their borders, each modern state's count is assigned to the historical entity containing the largest share of that state's area (with actual states/territories preferred over `Other` claims such as Deseret when overlaps are close). If no entity covers ≥90% of a modern state, its count is split by overlap area across the active candidates. For example, 1790 Virginia's polygon receives the modern Virginia + West Virginia + Kentucky counts (821,487), and 1900 Oklahoma's count splits between Oklahoma Territory (441,078) and Indian Territory (349,313).
- A few early national totals differ from the sum of modern-boundary rows by small amounts (e.g. 1790: 3,929,214 displayed vs. 3,929,414 mapped); percentages are always computed against the displayed official `us_total`. The split table uses the mapped state/territory total so its two shares sum to 100%.
- These allocations are documented approximations intended for an accessible sample/full-timeline visualization. For research or publication, rebuild from Census/NHGIS historical state totals or a full NHGIS time-series extract.

---

## 3. `data/cities.json`

Major cities with coordinates and a 24-year population series. The page renders at most the 48 largest cities with a positive count in the selected year, sized by the square root of population relative to that year's largest displayed city.

```json
{
  "years": [1790, 1800, 2020],
  "cities": [
    {
      "id": "new-york-city-ny",
      "name": "New York City",
      "state": "NY",
      "lon": -74.0060,
      "lat": 40.7128,
      "population": { "1790": 33131, "1800": 60515, "2020": 8804190 }
    }
  ]
}
```

- `id`: URL/stable slug, unique within the file.
- `name`: display name (the tooltip adds the state chip).
- `state`: 2-letter postal code.
- `lon`, `lat`: decimal degrees for placing the marker with the projection. Any city that projects outside the `geoAlbersUsa` composite is skipped.
- `population`: year-string keys aligned with `years`; use `0` or `null` for years without a count. A city is hidden in years where its value is not positive.

Bundled provenance: 1790–2010 counts and coordinates were selected from the *United States Historical City Populations, 1790–2010* compilation (Erik Steiner; distributed in `ropensci/USAboundariesData`, whose package metadata lists CC BY-NC-SA 4.0), taking the union of the top 15 cities of each decade plus leading 2020 cities. 2020 values are Census place counts as compiled in Wikipedia's *List of U.S. cities by population* (and city infoboxes for places below that table's cutoff). Census population counts are facts; retain attribution and review the compilation's license before commercial reuse or replace this sample file with your own licensed extract.

---

## 4. `data/population_center.json`

The official U.S. Census mean center of population for every census year, used for the dim trail, the glowing current-year marker, and the center hover card.

```json
{
  "years": [1790, 2020],
  "centers": [
    {
      "year": 1790,
      "lon": -76.18667,
      "lat": 39.275,
      "county": "Kent County, Maryland",
      "location": "23 miles east of Baltimore, Maryland"
    },
    {
      "year": 2020,
      "lon": -92.346525,
      "lat": 37.415725,
      "county": "Wright County, Missouri",
      "location": "15 miles northeast of Hartville, Missouri"
    }
  ]
}
```

- `year`: census year (must match `years`; array is chronological).
- `lon`, `lat`: decimal degrees of the mean center. The app draws the selected year as the bright marker, and all earlier centers as dim dots connected by a continuous line. Centers after the selected year are hidden.
- `county`: county/state reference shown as the hover-card title.
- `location`: nearest-town / reference-location note shown below the coordinates (the hover card also prints the coordinates to four decimals).

Bundled provenance: U.S. Census Bureau mean-center coordinates and reference notes for 1790–2020, as compiled in Wikipedia's *Mean center of the United States population* article (citing Census publications including “Mean Center of Population for the United States: 1790 to 2020”).

---

## Replacing or extending the data

1. Keep the four filenames above and place updated files in `pop-history/data/`. No application code changes are needed if the schemas and year lists agree.
2. Generate one TopoJSON object per year named `states_<year>` and keep all objects in one topology so arcs are shared across years. With Node and `topojson-server@3.0.1`:
   ```js
   const topojson = require("topojson-server");
   const objects = {}; // { states_1790: FeatureCollection, states_1800: FeatureCollection, ... }
   const topo = topojson.topology(objects, 1e6); // quantization 1e6
   require("fs").writeFileSync("states_history.topojson", JSON.stringify(topo));
   ```
   If your source is a per-year GeoJSON, assemble each FeatureCollection with the geometry `id` and the `properties` fields listed above. Consider mapshaper (`-o format=topojson`) for simplification before building the combined topology.
3. Keep `years`, `us_total`, and every `series.<key>.population` in sync with the TopoJSON years. New historical `series` keys just need a matching geometry `series` property.
4. To add a new census year (for example 2030), add it to all four `years` arrays, add `us_total["2030"]`, add a value (or `null`) to every series population map and every city population map, append a center object with `year: 2030`, and add `objects.states_2030` to the TopoJSON. The timeline, play loop, ticks, sparklines, and split explorer adapt from the `years` array automatically.
5. Validate in a browser over HTTP: hover every state/year, check that Alaska/Hawaii render as insets rather than rectangles, and confirm the timeline reaches both endpoints. The page validates missing files/years and shows an error panel instead of failing silently.

`state_populations.json` may also be used as a compact machine-readable reference on its own: `series[name].population` gives each state/territory lineage's census counts and `us_total` gives the national series.
