import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from './app.mjs'
import { openDatabase } from './db.mjs'
import { aggregatePrefectures, createEventSnapshot, fitMapBounds, mapViewportBounds, pinchMapView, matchesEarthquake } from '../src/utils.js'

test('sitemap pages have matching canonical URLs and crawlable content', () => {
  const sitemap = readFileSync('public/sitemap.xml', 'utf8')
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1])
  assert.deepEqual(urls, [
    'https://yure.fyi/', 'https://yure.fyi/about/', 'https://yure.fyi/contact/',
  ])
  for (const url of urls.slice(1)) {
    const path = new URL(url).pathname.slice(1)
    const html = readFileSync(join(path, 'index.html'), 'utf8')
    assert.ok(html.includes(`<link rel="canonical" href="${url}"`))
    assert.match(html, /<h1>[^<]+<\/h1>/)
    assert.match(html, /<script type="module" src="\/src\/main\.js"><\/script>/)
  }
  const robots = readFileSync('public/robots.txt', 'utf8')
  assert.match(robots, /Sitemap: https:\/\/yure\.fyi\/sitemap\.xml/)
  assert.match(robots, /Sitemap: https:\/\/yure\.fyi\/sitemap-earthquakes\.xml/)
})

test('earthquake sitemap includes only routable recent major real events', async t => {
  const now = Date.UTC(2026, 11, 28)
  const date = age => new Date(now - age * 86400000).toISOString()
  const archive = openDatabase(':memory:')
  archive.db.exec('DELETE FROM observations; DELETE FROM earthquakes')
  const insert = archive.db.prepare('INSERT INTO earthquakes VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  for (const [id, age, magnitude] of [[1, 0, 5], [2, 90, 6], [3, 90.01, 7], [4, -1, 8], [5, 1, 4.9], [20261226164428, 1, 7]]) {
    insert.run(id, date(age), 'Test', 'テスト', 37, 141, 20, magnitude)
  }
  const receiver = new DatabaseSync(':memory:')
  receiver.exec(`
    CREATE TABLE earthquakes (eid TEXT PRIMARY KEY, observed_at TEXT, region TEXT, latitude REAL, longitude REAL, magnitude TEXT);
    CREATE TABLE prefecture_observations (id INTEGER PRIMARY KEY, eid TEXT, prefecture TEXT, intensity INTEGER, reported_at TEXT, report_marker TEXT);
  `)
  const insertReceiver = receiver.prepare('INSERT INTO earthquakes VALUES (?, ?, ?, ?, ?, ?)')
  for (const [id, age, magnitude] of [
    ['20261228000000', 0, '5.0'], ['20260929000000', 90, '6.5'],
    ['20260928000000', 91, '7'], ['20261227000000', 1, '5.0x'],
    ['20261226000000', 2, null], ['invalid', 2, '9'],
  ]) insertReceiver.run(id, date(age), 'Test', null, null, magnitude)
  const servers = [
    createApp({ ...archive, demo: false }, () => now).listen(0, '127.0.0.1'),
    createApp({ db: receiver, receiver: true, demo: false }, () => now).listen(0, '127.0.0.1'),
    createApp(archive, () => now).listen(0, '127.0.0.1'),
  ]
  await Promise.all(servers.map(server => new Promise(resolve => server.once('listening', resolve))))
  t.after(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))))
    archive.db.close()
    receiver.close()
  })
  const get = async server => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/sitemap-earthquakes.xml`)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /application\/xml/)
    return [...(await response.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1])
  }
  assert.deepEqual(await get(servers[0]), ['https://yure.fyi/1', 'https://yure.fyi/2'])
  assert.deepEqual(await get(servers[1]), ['https://yure.fyi/20261228000000', 'https://yure.fyi/20260929000000'])
  assert.deepEqual(await get(servers[2]), [])
})

test('receiver database is read-only and uses latest prefecture reports', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'yure-receiver-'))
  const path = join(dir, 'earthquake.db')
  const writer = new DatabaseSync(path)
  writer.exec(`
    CREATE TABLE earthquakes (
      eid TEXT PRIMARY KEY NOT NULL, max_intensity INTEGER, magnitude TEXT, region TEXT,
      latitude REAL, longitude REAL, source TEXT, observed_at TEXT, reported_at TEXT, created_at TEXT
    );
    CREATE TABLE prefecture_observations (
      id INTEGER PRIMARY KEY, eid TEXT NOT NULL, prefecture TEXT NOT NULL, prefecture_code TEXT,
      intensity INTEGER, max_intensity INTEGER, magnitude TEXT, region TEXT, source TEXT NOT NULL,
      observed_at TEXT, reported_at TEXT NOT NULL, created_at TEXT, report_marker TEXT NOT NULL
    );
  `)
  const now = Date.now()
  const eid = '20261226164428'
  const timestamp = new Date(now - 1000).toISOString()
  writer.prepare('INSERT INTO earthquakes (eid, magnitude, region, observed_at) VALUES (?, ?, ?, ?)').run(eid, 'unknown', 'Noto', timestamp)
  const insertEvent = writer.prepare('INSERT INTO earthquakes (eid, magnitude, region, observed_at) VALUES (?, ?, ?, ?)')
  for (const [id, age] of [['old-90', 90], ['old-180', 180]]) {
    insertEvent.run(id, '4.0', 'Noto', new Date(now - age * 86400000).toISOString())
  }
  const insert = writer.prepare("INSERT INTO prefecture_observations (eid, prefecture, intensity, source, reported_at, report_marker) VALUES (?, ?, ?, 'test', ?, '')")
  insert.run(eid, 'Fukushima', 3, '2026-01-01T00:00:00Z')
  insert.run(eid, 'Fukushima', 5, '2026-01-02T00:00:00Z')
  insert.run(eid, 'Tokyo', 6, '2026-01-02T00:00:00Z')
  insert.run(eid, 'Miyagi', 0, '2026-01-02T00:00:00Z')
  const database = openDatabase(path)
  assert.equal(database.receiver, true)
  assert.throws(() => database.db.exec("DELETE FROM earthquakes"), /readonly/i)
  const server = createApp(database, () => now).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => new Promise(resolve => server.close(() => {
    database.db.close()
    writer.close()
    rmSync(dir, { recursive: true })
    resolve()
  })))
  const url = `http://127.0.0.1:${server.address().port}/api/earthquakes?days=7`
  const body = await (await fetch(url)).json()
  assert.equal(body.intensity_ambiguous, true)
  assert.equal(body.demo, false)
  assert.equal(body.events.length, 1)
  assert.equal(body.events[0].id, eid)
  assert.equal(body.events[0].magnitude, null)
  assert.equal(body.events[0].latitude, null)
  assert.equal(body.events[0].depth_km, null)
  assert.equal(body.events[0].max_intensity, 7)
  assert.deepEqual(body.events[0].observations, [
    { prefecture: '福島県', intensity: 5 },
    { prefecture: '東京都', intensity: 7 },
  ])
  const snapshot = createEventSnapshot(body, body.events[0], eid)
  assert.deepEqual(snapshot, { demo: false, intensity_ambiguous: true, event: body.events[0] })
  insert.run(eid, 'Tokyo', 7, '2026-01-03T00:00:00Z')
  const updated = await (await fetch(url)).json()
  assert.equal(updated.events[0].max_intensity, 9)
  const linked = await (await fetch(url.replace('?days=7', `/${eid}`))).json()
  assert.deepEqual(linked.event, updated.events[0])
  assert.equal((await fetch(url.replace('?days=7', '/missing'))).status, 404)
  for (const [days, ids] of [[90, [eid, 'old-90']], [180, [eid, 'old-90', 'old-180']]]) {
    const response = await fetch(url.replace('days=7', `days=${days}`))
    assert.equal(response.status, 200)
    assert.deepEqual((await response.json()).events.map(event => event.id), ids)
  }
  for (const [id, magnitude] of [['threshold', '4.0'], ['below', '3.9'], ['three', '3.0'], ['below-three', '2.9'], ['invalid', '5.0x'], ['unknown', null]]) {
    insertEvent.run(id, magnitude, 'Test', timestamp)
    insert.run(id, 'Tokyo', 4, '2026-01-02T00:00:00Z')
  }
  const filtered = await (await fetch(url.replace('days=7', 'days=365&min_magnitude=4'))).json()
  assert.deepEqual(new Set(filtered.events.map(event => event.id)), new Set(['threshold', 'old-90', 'old-180']))
  assert.deepEqual(filtered.events.find(event => event.id === 'threshold').observations, [{ prefecture: '東京都', intensity: 4 }])
  const filtered180 = await (await fetch(url.replace('days=7', 'days=180&min_magnitude=3'))).json()
  assert.deepEqual(new Set(filtered180.events.map(event => event.id)), new Set(['threshold', 'below', 'three', 'old-90', 'old-180']))
  assert.deepEqual((await (await fetch(url.replace('days=7', 'days=180&min_magnitude=99'))).json()).events, [])
  assert.equal((await (await fetch(url.replace('?days=7', '/below'))).json()).event.magnitude, 3.9)
  assert.equal((await (await fetch(url.replace('days=7', 'days=365'))).json()).events.length, 9)
})

test('capture snapshots reject mismatched IDs, demo data and invalid report fields', () => {
  const id = '20261226164428'
  const payload = { demo: false, intensity_ambiguous: true }
  const event = {
    id, occurred_at: '2026-12-26T16:44:00+09:00', location: 'Niigata', location_ja: '',
    latitude: null, longitude: null, depth_km: null, magnitude: null, max_intensity: 1,
    observations: [{ prefecture: '新潟県', intensity: 1 }],
  }
  assert.equal(createEventSnapshot(payload, event, id).event, event)
  assert.throws(() => createEventSnapshot({ ...payload, demo: true }, event, id), /live receiver archive/)
  assert.throws(() => createEventSnapshot(payload, event, '1'), /JMA event ID/)
  assert.throws(() => createEventSnapshot(payload, { ...event, id: '20261226164429' }, id), /does not match/)
  assert.throws(() => createEventSnapshot(payload, { ...event, occurred_at: '2026-12-26T16:44:00' }, id), /UTC offset/)
  assert.throws(() => createEventSnapshot(payload, { ...event, magnitude: undefined }, id), /must be null/)
  assert.throws(() => createEventSnapshot(payload, { ...event, max_intensity: undefined }, id), /maximum intensity/)
  assert.throws(() => createEventSnapshot(payload, { ...event, observations: [{ prefecture: 'Niigata', intensity: 1 }] }, id), /invalid prefecture/)
  assert.throws(() => createEventSnapshot(payload, { ...event, observations: [...event.observations, ...event.observations] }, id), /invalid prefecture/)
})

test('time windows, observation joins, boundaries, and invalid input', async t => {
  const database = openDatabase(':memory:')
  const now = Date.now()
  database.db.exec('DELETE FROM observations; DELETE FROM earthquakes')
  const insert = database.db.prepare('INSERT INTO earthquakes VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  for (const [id, age] of [[1, 0], [2, 1], [3, 6], [4, 29], [5, 364], [6, 366], [7, -1], [8, 90], [9, 91], [10, 180], [11, 181]]) {
    insert.run(id, new Date(now - age * 86400000).toISOString(), 'Test coast', 'テスト沖', 37, 141, 20, 4.5)
  }
  database.db.exec("INSERT INTO observations VALUES (1, '福島県', 4), (1, '宮城県', 2), (2, '福島県', 2), (3, '北海道', 7)")
  const server = createApp(database, () => now).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => new Promise(resolve => server.close(() => { database.db.close(); resolve() })))
  const url = `http://127.0.0.1:${server.address().port}/api/earthquakes`
  const health = await fetch(`http://127.0.0.1:${server.address().port}/api/health`)
  assert.equal(health.status, 200)
  assert.deepEqual(await health.json(), { status: 'ok' })
  for (const [days, ids] of [[1, [1, 2]], [7, [1, 2, 3]], [30, [1, 2, 3, 4]], [90, [1, 2, 3, 4, 8]], [180, [1, 2, 3, 4, 8, 9, 10]], [365, [1, 2, 3, 4, 8, 9, 10, 11, 5]]]) {
    const response = await fetch(`${url}?days=${days}`)
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.deepEqual(body.events.map(event => event.id), ids)
    assert.equal(body.events[0].max_intensity, 4)
    assert.equal(body.events[0].observations.length, 2)
    assert.equal(body.prefectures.length, 47)
    if (days === 30) assert.equal(body.events.at(-1).max_intensity, 0)
  }
  for (const invalid of ['0', '8', '3650', 'abc', '1%20OR%201=1', '7&days=30']) {
    assert.equal((await fetch(`${url}?days=${invalid}`)).status, 400)
  }
  insert.run(12, new Date(now - 1000).toISOString(), 'At threshold', '', 37, 141, 20, 4)
  insert.run(13, new Date(now - 1000).toISOString(), 'Below threshold', '', 37, 141, 20, 3.9)
  insert.run(14, new Date(now - 1000).toISOString(), 'At lower threshold', '', 37, 141, 20, 3)
  insert.run(15, new Date(now - 1000).toISOString(), 'Below lower threshold', '', 37, 141, 20, 2.9)
  database.db.exec("INSERT INTO observations VALUES (12, '東京都', 3), (13, '北海道', 2)")
  const filtered = (await (await fetch(`${url}?days=365&min_magnitude=4`)).json()).events
  assert.ok(filtered.some(event => event.id === 12 && event.observations[0].prefecture === '東京都'))
  assert.ok(!filtered.some(event => event.id === 13))
  const filtered180 = (await (await fetch(`${url}?days=180&min_magnitude=3`)).json()).events
  assert.ok(filtered180.some(event => event.id === 14))
  assert.ok(!filtered180.some(event => event.id === 15))
  assert.ok((await (await fetch(`${url}?days=365`)).json()).events.some(event => event.id === 13))
  assert.equal((await (await fetch(`${url}/13`)).json()).event.magnitude, 3.9)
  for (const invalid of ['', 'NaN', '4x', 'Infinity', '4&min_magnitude=5']) {
    assert.equal((await fetch(`${url}?min_magnitude=${invalid}`)).status, 400)
  }
  const defaultWindow = await (await fetch(url)).json()
  assert.equal(defaultWindow.days, 7)
  const linked = await (await fetch(`${url}/6`)).json()
  assert.equal(linked.event.id, 6)
  assert.deepEqual(linked.event.observations, [])
  const observed = await (await fetch(`${url}/1`)).json()
  observed.event.observations.sort((a, b) => a.prefecture.localeCompare(b.prefecture))
  defaultWindow.events[0].observations.sort((a, b) => a.prefecture.localeCompare(b.prefecture))
  assert.deepEqual(observed.event, defaultWindow.events[0])
  for (const invalid of ['missing', '1%20OR%201=1']) {
    assert.equal((await fetch(`${url}/${invalid}`)).status, 404)
  }
})

test('map fits the full affected area with padding and resets without bounds', () => {
  const bounds = [[[600, 200], [650, 250]], [[550, 250], [600, 400]]]
  const view = fitMapBounds(bounds)
  assert.equal(view.zoom, 2.7)
  for (const bound of bounds) for (const [x, y] of bound) {
    const screenX = 470 + view.pan.x + view.zoom * (x - 470)
    const screenY = 350 + view.pan.y + view.zoom * (y - 350)
    assert.ok(screenX >= 80 && screenX <= 860)
    assert.ok(screenY >= 80 && screenY <= 620)
  }
  assert.equal(fitMapBounds([[[125, 560], [127, 562]]]).zoom, 8)
  assert.deepEqual(fitMapBounds([]), { zoom: 1, pan: { x: 0, y: 0 } })
})

test('map clipping bounds cover wide and tall SVG viewports', () => {
  assert.deepEqual(mapViewportBounds(1600, 700), { x: -330, y: 0, width: 1600, height: 700 })
  assert.deepEqual(mapViewportBounds(940, 1400), { x: 0, y: -350, width: 940, height: 1400 })
  assert.deepEqual(mapViewportBounds(0, 0), { x: 0, y: 0, width: 940, height: 700 })
})

test('pinch zoom preserves the map point under the fingers and follows their midpoint', () => {
  const view = { zoom: 2, pan: { x: 70, y: -30 } }
  const start = [{ x: 200, y: 300 }, { x: 300, y: 300 }]
  const current = [{ x: 180, y: 340 }, { x: 380, y: 340 }]
  const result = pinchMapView(view, start, current)
  assert.equal(result.zoom, 4)
  const mapX = 470 + (250 - 470 - view.pan.x) / view.zoom
  const mapY = 350 + (300 - 350 - view.pan.y) / view.zoom
  assert.equal(470 + result.pan.x + (mapX - 470) * result.zoom, 280)
  assert.equal(350 + result.pan.y + (mapY - 350) * result.zoom, 340)
  assert.equal(pinchMapView(view, start, [{ x: 200, y: 300 }, { x: 1200, y: 300 }]).zoom, 8)
  assert.deepEqual(pinchMapView(view, start, [{ x: 200, y: 300 }, { x: 210, y: 300 }]),
    { zoom: 1, pan: { x: 0, y: 0 } })
})

test('prefecture aggregation uses per-location observations, not event maximum', () => {
  const events = [
    { observations: [{ prefecture: '福島県', intensity: 5 }, { prefecture: '宮城県', intensity: 2 }] },
    { observations: [{ prefecture: '福島県', intensity: 3 }] },
  ]
  assert.deepEqual(aggregatePrefectures(events), {
    福島県: { count: 2, intensity: 5 }, 宮城県: { count: 1, intensity: 2 },
  })

  assert.deepEqual(aggregatePrefectures([]), {})
})

test('search finds affected prefectures even when absent from the epicenter name', () => {
  const event = {
    location: 'Offshore test', location_ja: 'テスト沖',
    observations: [{ prefecture: '東京都', intensity: 2 }, { prefecture: '兵庫県', intensity: 1 }],
  }
  for (const query of ['Tokyo', '東京', '東京都', ' TŌKYŌ ', 'Tokyo prefecture', 'Hyōgo', '兵庫', 'Offshore', 'テスト', '']) {
    assert.equal(matchesEarthquake(event, query), true, query)
  }
  assert.equal(matchesEarthquake(event, 'Miyagi'), false)
  assert.equal(matchesEarthquake({ ...event, observations: [] }, 'Tokyo'), false)
  assert.equal(matchesEarthquake(event, '', '東京都'), true)
  assert.equal(matchesEarthquake(event, 'Offshore', '兵庫県'), true)
  assert.equal(matchesEarthquake(event, 'Offshore', '宮城県'), false)
  assert.equal(matchesEarthquake(event, 'Miyagi', '東京都'), false)
})
