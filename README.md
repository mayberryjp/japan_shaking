# YURE — Japan seismic atlas

Vue 3 + Vuetify 3, a real 47-prefecture SVG map, and a Node.js SQLite API. The default installation uses **synthetic demonstration events**, never a real-time earthquake feed.

## Run

Requires Node.js 24 or newer (uses built-in `node:sqlite`).

```powershell
npm install; npm run dev
```

Open http://127.0.0.1:5173. Vite proxies `/api` to the local API on port 3001. Stop both processes with Ctrl+C.

Production:

```powershell
npm run build; npm start
```

Open http://127.0.0.1:3001. The API binds to loopback by default. Use a properly configured reverse proxy with authentication, HTTPS, and request limits before exposing a deployment publicly.

```powershell
npm test
```

## Docker

One multi-stage image serves both the compiled frontend and the SQLite API. The build runs tests before compiling. The runtime runs as the non-root `node` user, includes a database health check, and listens on port 3001. Images do not contain your local database, `.env`, or credentials.

### Docker Compose

On a Linux Docker host with the database at `/docker/earthquake_mqtt_receiver/earthquake.db`:

```sh
docker compose up --build -d
```

Open http://127.0.0.1:3002 on the Docker host. The Compose file mounts the database directory read-only, including any SQLite WAL sidecars. The directory, database, and any sidecars must be readable by container UID 1000; SQLite's read-only WAL requirements also apply. The database must use the receiver schema or the schema described under **Connecting your SQLite archive**. Use `docker compose logs japan-shaking` to check startup errors and `docker compose down` to stop the service.

### Docker CLI

Build and run locally:

```powershell
docker build --tag japan-shaking:local .; docker run --detach --name japan-shaking --publish 127.0.0.1:3002:3001 --volume japan-shaking-data:/app/data japan-shaking:local
```

Open http://127.0.0.1:3002. The named volume preserves the demo database when replacing the container. `docker logs japan-shaking` shows startup errors; `docker inspect --format '{{.State.Health.Status}}' japan-shaking` checks health.

To use your own database instead, mount its directory read-only and set `DB_PATH` to the **container** path. Ensure the database and directory are readable by container UID 1000. Stop/checkpoint any writer before copying a SQLite database; if using WAL, mount the whole directory with its sidecars.

```powershell
docker run --detach --name japan-shaking-archive --publish 127.0.0.1:3002:3001 --mount 'type=bind,source=C:\data,target=/archive,readonly' --env DB_PATH=/archive/earthquakes.sqlite japan-shaking:local
```

Use one of these examples at a time: both use host port 3002. `HOST` and `PORT` are configurable; the image sets `HOST=0.0.0.0` so Docker port forwarding works. Direct Node launches still bind to loopback by default. Keep the published host port on loopback behind a configured reverse proxy for public deployment.

### GitHub Actions / Docker Hub

The workflow in `.github/workflows/docker.yml`:

- Builds a Linux AMD64 image and runs API/search tests inside the build.
- Starts the image and verifies the health endpoint, compiled frontend, and SQLite-backed records before publishing.
- Runs on pull requests **without publishing or using Docker Hub credentials**.
- Publishes on pushes to `main` / `master`, version tags such as `v1.2.3`, and manual workflow dispatch.
- Uses commit-pinned official actions and GitHub's build cache.

Add these **repository Actions secrets** in GitHub Settings → Secrets and variables → Actions:

| Secret | Value |
| --- | --- |
| `DOCKERHUB_USERNAME` | Your Docker Hub user/namespace |
| `DOCKERHUB_TOKEN` | Docker Hub access token with write access to the image repository |

Create the `japan-shaking` repository in that Docker Hub namespace. Optionally set the **Actions variable** `DOCKERHUB_REPOSITORY` to a different repository name. No token belongs in source control or Docker build arguments.

Published image: `docker.io/<DOCKERHUB_USERNAME>/japan-shaking`. Tags include `sha-<full commit>`, branch names, `latest` for the default branch, and `1.2.3` / `1.2` for a `v1.2.3` release. Stable version releases also update `latest`; prereleases do not. If your default branch is not `main` or `master`, update the workflow branch filter.

To run a published image, replace `YOUR_DOCKERHUB_USERNAME`:

```powershell
docker run --detach --name japan-shaking --publish 127.0.0.1:3002:3001 --volume japan-shaking-data:/app/data docker.io/YOUR_DOCKERHUB_USERNAME/japan-shaking:latest
```

## Connecting your SQLite archive

Demo data is created in `data/demo.sqlite` on the first launch, with event times relative to that launch. It persists across restarts. To regenerate dates, stop the API, delete only `data/demo.sqlite`, and restart.

Set `DB_PATH` to an existing SQLite file, then restart. External files are opened **read-only**, never seeded or migrated. The API fails explicitly if the schema doesn't match.

The linked schema produced by [earthquake_mqtt_fetcher](https://github.com/mayberryjp/earthquake_mqtt_fetcher) is supported directly. The latest stored report for each earthquake and prefecture is used. Its parser drops the lower/upper suffix for intensities 5 and 6, so these are displayed as **5** or **6**, not as precise sublevels. Missing magnitude and coordinates are shown as unavailable; events without an observation time cannot be placed in a time window.

For other databases, provide these tables/views:

```sql
CREATE TABLE earthquakes (
  id INTEGER PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  location TEXT NOT NULL,
  location_ja TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  depth_km REAL NOT NULL,
  magnitude REAL NOT NULL
);
CREATE TABLE observations (
  earthquake_id INTEGER NOT NULL REFERENCES earthquakes(id),
  prefecture TEXT NOT NULL,
  intensity INTEGER NOT NULL CHECK (intensity BETWEEN 1 AND 9),
  PRIMARY KEY (earthquake_id, prefecture)
);
CREATE INDEX earthquakes_time ON earthquakes(occurred_at);
```

```powershell
$env:DB_PATH = 'C:\data\earthquakes.sqlite'; npm run dev
```

- Store timestamps as ISO 8601 **with a UTC offset** (prefer `2026-11-17T02:00:00.000Z`). Windows use SQLite date parsing, inclusive start and end, and exclude future events. All UI timestamps use Asia/Tokyo.
- Coordinates are WGS84 decimal degrees; depth is kilometers. Magnitude and observed intensity are distinct.
- `prefecture` must match the Japanese map name, e.g. `東京都`, `北海道`, `福島県`. `/api/earthquakes?days=7` includes all 47 accepted names.
- `intensity` is an **ordinal JMA rank**, not magnitude: `1→1`, `2→2`, `3→3`, `4→4`, `5→5 lower`, `6→5 upper`, `7→6 lower`, `8→6 upper`, `9→7`. Unknown intensity is represented by **no observation**, not zero.
- A single epicenter and event magnitude cannot tell you the observed intensity of each prefecture. Your database needs the per-prefecture observations for faithful shaking previews. The demo supplies synthetic observations.
- API supports `days=1|7|30|90|180|365` and an optional numeric `min_magnitude`, returning newest-first events with nested observations and derived maximum intensity. The atlas requests only magnitude 3+ events for the 180-day window and magnitude 4+ events for 365 days; events with unknown magnitude are excluded from these windows. The atlas refreshes its current window every 30 seconds on the map page. New IDs trigger an in-page alert and focus the latest new event when its observations or coordinates allow, even when filters hide it from the list; dismissing the alert does not clear the map selection. Existing report revisions refresh without another alert. The initial load establishes a baseline, so it does not alert for existing records. Event links pause refresh to preserve capture snapshots; returning to the map resumes it. Browser background throttling and receiver delays affect timing, and this is not an early-warning service.
- The map and history table appear directly below a compact header, with a subtle rising-sun background behind the map.
- The YURE logo returns to the homepage and resets the view and filters.
- The homepage, Reset map view, and deselection use the full-Japan overview. Automatic event framing zooms to the affected prefectures while keeping surrounding context visible, using the full available map viewport.
- The navigation links to the map, About, and Contact pages.
- `/sitemap.xml` lists the canonical YURE homepage, about, and contact URLs. `/sitemap-earthquakes.xml` is generated from the current archive and lists routable magnitude 5.0+ earthquakes from the last 90 days, including the boundary but excluding future events. It excludes synthetic demo events and unknown magnitudes, and fails explicitly if it would exceed the 50,000-URL sitemap limit. Receiver links require 14-digit JMA IDs; generic archive IDs must be numeric and cannot be 14 digits because those are reserved for receiver capture pages. `/robots.txt` advertises both sitemaps. Submit them in Google Search Console; inclusion does not guarantee indexing.
- A disclosed Rakuten affiliate product card appears to the right of the atlas on wide screens and below the history panel on smaller screens, with a separate affiliate shop link in the navigation. Rakuten-hosted images are loaded independently of the Google Analytics consent choice; affiliate purchases may earn a commission.
- The default time window is 30 days. The prefecture filter selects events with an observation in that prefecture; the magnitude filter also affects the map, statistics, and event list. Selecting 180 or 365 days raises the minimum magnitude to 3 or 4 respectively if necessary; higher minimums remain available. Hover/focus previews a footprint without changing the camera; clicking an event or epicenter pins it, updates the URL to `/<event_id>`, and fits the affected prefectures in the map. Escape on an event, Clear, or clicking the pinned event again removes the selection, returns to the map, and restores the full map. Changing the window or filters also clears the selection. Map epicenters are keyboard-operable. Use the mouse wheel or zoom buttons to zoom, then drag to pan. On desktop, the map extends behind the heading and statistics. Motion can be paused and respects OS reduced-motion.
- Share or directly open `/<event_id>` to select and zoom to an archived event, including events outside the current time window. Clicking a new-event alert loads that event's page afresh. Browser Back/Forward restores URL-based selection. The list and statistics reflect the chosen window; a selected event outside the filters is also shown and labeled separately in the list. Unknown IDs show an explicit error. Events without displayed prefecture observations center on their epicenter when coordinates are available. Both Vite and the production Node server support direct links; other frontend hosts must serve `index.html` for event paths.
- On touchscreens, use two fingers to pinch-zoom around their midpoint and one finger to pan while zoomed in. Lifting one finger continues as a pan without jumping; spreading or dragging over an epicenter does not select it. A single tap still selects an epicenter. Pinching back to minimum zoom restores the full map.
- `/api/earthquakes/<event_id>` returns `{ event }` with observations and maximum intensity, independent of the time window, or HTTP 404 when the event is missing.
- Map hover cards show full event dates and times in JST. Prefecture summaries show the strongest observed event (most recent on ties), with its local intensity; pinned previews show that event's observation. A pinned or linked event's epicenter card stays visible without hovering and shows the event's maximum intensity. On mobile, it appears below the map. History rows include the full timestamp, affected-prefecture count, and coordinates.
- The default map shows and animates the maximum observed intensity per prefecture in the selected window. A selected event animates each affected prefecture according to **its own** observation rank. Unobserved prefectures remain neutral.
- Main-island Okinawa uses a labeled inset. Remote islands are omitted; boundaries are illustrative, not for legal/navigation use.

## Event capture contract

Open `/<jma_eid>` using the receiver's exact 14-digit JMA `eid`, not a SQLite row ID. These event pages require a live receiver database (`DB_PATH`); demo installations show an explicit error and never publish capture markers.

After the event and all 47 prefectures have rendered, `.map-stage` exposes:

- `data-event-id`: the selected JMA ID.
- `data-event-snapshot`: JSON `{ "demo": false, "intensity_ambiguous": true, "event": { ... } }`. The event is the unmodified API event displayed by the map, including all Japanese prefecture observations, ordinal intensities, UTC-offset timestamps, and null missing numerical values.

Both attributes are removed immediately on selection/data changes, loading, or map errors. They are republished only after the new map renders. Unknown IDs never select a different earthquake. Hovering the history cannot replace a JMA event page's pinned earthquake.

JMA event routes force shaking motion even with a reduced-motion preference. The homepage still respects reduced motion and Pause motion. No automatic refresh or navigation occurs during capture; to pick up a newly ingested report, the poster must retry/reload and verify the new snapshot.

Docker Compose already mounts `/docker/earthquake_mqtt_receiver/earthquake.db` read-only. Rebuild/redeploy the frontend and API together, then verify the live page's markers and visible animation against a real ingested event before enabling posting. Local fixture tests do not constitute that deployment check.

## Analytics & cookie consent

GA4 uses Measurement ID `G-BJH49GTHLK`. A build-time `VITE_GA_MEASUREMENT_ID` environment variable can override it for local Vite builds. The default ID is also used by the Docker image.

- A first-visit banner offers equally styled Accept and Reject buttons. The top-right X closes the banner and rejects analytics, including when reopening Cookie settings. The Google tag is not loaded and no analytics requests are sent before acceptance or for visitors who reject.
- The choice is stored locally for 180 days. Cookie settings in the footer reopens the banner. Rejecting after acceptance disables further tracking and removes this site's host-only GA cookies. Previously collected data is not deleted from Google.
- Only page views are explicitly tracked, including event URL changes and Back/Forward navigation. URL queries and fragments are not included in these page-view URLs. Advertising consent remains denied, and Google signals and ad personalization are disabled.
- In GA4 **Admin → Data streams → your web stream → Enhanced measurement**, disable automatic **Page changes based on browser history events** to avoid duplicate page views. Disable other enhanced-measurement events if you only want the explicit page views described here.
- Storage and script-loading failures are shown in the banner. Browsers or extensions may block analytics even after acceptance.

The banner links to Google's data-use information. Review your site's privacy disclosures and applicable consent requirements before deployment; this implementation is not a compliance certification. Google Fonts and Rakuten affiliate image requests are independent of analytics consent.

## Map attribution

Administrative boundary data is based on **National Land Numerical Information (Administrative Areas), Ministry of Land, Infrastructure, Transport and Tourism, Japan**, processed and simplified by SmartNews Media Research Institute. This project adjusts ring winding for display and omits remote polygons from rendering.

- Source: https://nlftp.mlit.go.jp/ksj/
- Simplified data and usage terms: https://github.com/smartnews-smri/japan-topography
- Downloaded file: `data/municipality/geojson/s0001/prefectures.json`

Google Fonts are optional external font requests; local serif/sans-serif fallbacks work without them. The map and database are local. The decorative red sun with radiating rays is inline SVG, not an external image.
