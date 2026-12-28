import express from 'express'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { prefectures } from './db.mjs'
import { prefectureNames } from '../src/utils.js'

const receiverPrefectures = new Map(Object.entries(prefectureNames).map(([ja, en]) => [en.toLowerCase(), ja]))
const receiverIntensity = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 7, 7: 9 }

function readReceiverEvents(db, start, end, id, minimum) {
  db.exec('BEGIN')
  try {
    const events = readReceiverSnapshot(db, start, end, id, minimum)
    db.exec('COMMIT')
    return events
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function readReceiverSnapshot(db, start, end, id, minimum) {
  const condition = id === undefined
    ? 'julianday(observed_at) >= julianday(?) AND julianday(observed_at) <= julianday(?)'
    : 'eid = ?'
  const parameters = id === undefined ? [start, end] : [id]
  const events = db.prepare(`
    SELECT eid, observed_at, region, latitude, longitude, magnitude
    FROM earthquakes
    WHERE ${condition}
    ORDER BY julianday(observed_at) DESC, eid DESC
  `).all(...parameters).map(row => {
    const magnitude = typeof row.magnitude === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(row.magnitude.trim())
      ? Number(row.magnitude) : null
    return {
      id: row.eid, occurred_at: row.observed_at, location: row.region || 'Unknown location', location_ja: '',
      latitude: row.latitude, longitude: row.longitude, depth_km: null, magnitude,
      max_intensity: 0, observations: [],
    }
  }).filter(event => minimum === undefined || event.magnitude !== null && event.magnitude >= minimum)
  const byId = new Map(events.map(event => [event.id, event]))
  const observations = db.prepare(`
    WITH latest AS (
      SELECT o.*, ROW_NUMBER() OVER (
        PARTITION BY o.eid, o.prefecture
        ORDER BY julianday(o.reported_at) DESC, o.report_marker DESC, o.id DESC
      ) AS revision
      FROM prefecture_observations o JOIN earthquakes e ON e.eid = o.eid
      WHERE ${minimum !== undefined
        ? 'e.eid IN (SELECT value FROM json_each(?))'
        : id === undefined
          ? 'julianday(e.observed_at) >= julianday(?) AND julianday(e.observed_at) <= julianday(?)'
          : 'e.eid = ?'}
    )
    SELECT eid, prefecture, intensity FROM latest WHERE revision = 1
  `).all(...(minimum === undefined ? parameters : [JSON.stringify(events.map(event => event.id))]))
  for (const row of observations) {
    const prefecture = receiverPrefectures.get(row.prefecture.toLowerCase())
    const intensity = receiverIntensity[row.intensity]
    if (!prefecture) {
      console.warn(`Unknown receiver prefecture: ${row.prefecture}`)
      continue
    }
    if (!intensity) {
      if (row.intensity != null && row.intensity !== 0) console.warn(`Unknown receiver intensity: ${row.intensity}`)
      continue
    }
    const event = byId.get(row.eid)
    event.observations.push({ prefecture, intensity })
    event.max_intensity = Math.max(event.max_intensity, intensity)
  }
  return events
}

function readArchiveEvents(db, start, end, id, minimum) {
  const condition = id === undefined
    ? `julianday(e.occurred_at) >= julianday(?) AND julianday(e.occurred_at) <= julianday(?)${minimum === undefined ? '' : ' AND e.magnitude >= ?'}`
    : 'e.id = ?'
  const parameters = id === undefined ? [start, end, ...(minimum === undefined ? [] : [minimum])] : [id]
  const events = db.prepare(`
    SELECT e.*, COALESCE(MAX(o.intensity), 0) AS max_intensity
    FROM earthquakes e LEFT JOIN observations o ON o.earthquake_id = e.id
    WHERE ${condition}
    GROUP BY e.id ORDER BY julianday(e.occurred_at) DESC, e.id DESC
  `).all(...parameters)
  const observations = db.prepare(`
    SELECT o.* FROM observations o JOIN earthquakes e ON e.id = o.earthquake_id
    WHERE ${condition}
  `).all(...parameters)
  const byEvent = new Map()
  for (const row of observations) {
    if (!byEvent.has(row.earthquake_id)) byEvent.set(row.earthquake_id, [])
    byEvent.get(row.earthquake_id).push({ prefecture: row.prefecture, intensity: row.intensity })
  }
  return events.map(event => ({ ...event, observations: byEvent.get(event.id) || [] }))
}

export function createApp({ db, demo, receiver }, clock = () => Date.now()) {
  const app = express()
  app.disable('x-powered-by')
  app.get('/api/health', (_req, res, next) => {
    try {
      db.prepare('SELECT 1').get()
      res.json({ status: 'ok' })
    } catch (error) { next(error) }
  })
  app.get('/api/earthquakes', (req, res, next) => {
    const days = Number(req.query.days ?? 7)
    if (!['1', '7', '30', '90', '180', '365'].includes(String(req.query.days ?? '7'))) {
      return res.status(400).json({ error: 'days must be 1, 7, 30, 90, 180, or 365' })
    }
    const rawMinimum = req.query.min_magnitude
    if (rawMinimum !== undefined && (typeof rawMinimum !== 'string' ||
      !/^[+-]?\d+(?:\.\d+)?$/.test(rawMinimum) || !Number.isFinite(Number(rawMinimum)))) {
      return res.status(400).json({ error: 'min_magnitude must be a finite number' })
    }
    const minimum = rawMinimum === undefined ? undefined : Number(rawMinimum)
    try {
      const end = new Date(clock()).toISOString()
      const start = new Date(clock() - days * 86400000).toISOString()
      if (receiver) {
        return res.json({ demo, days, start, end, prefectures, intensity_ambiguous: true, events: readReceiverEvents(db, start, end, undefined, minimum) })
      }
      res.json({
        demo, days, start, end, prefectures,
        events: readArchiveEvents(db, start, end, undefined, minimum),
      })
    } catch (error) { next(error) }
  })
  app.get('/api/earthquakes/:id', (req, res, next) => {
    try {
      const events = receiver
        ? readReceiverEvents(db, null, null, req.params.id)
        : readArchiveEvents(db, null, null, req.params.id)
      if (!events.length) return res.status(404).json({ error: 'Earthquake event not found.' })
      res.json({ event: events[0] })
    } catch (error) { next(error) }
  })
  app.get('/sitemap-earthquakes.xml', (_req, res, next) => {
    try {
      const end = new Date(clock()).toISOString()
      const start = new Date(Date.parse(end) - 90 * 86400000).toISOString()
      const events = demo ? [] : receiver
        ? readReceiverEvents(db, start, end)
        : readArchiveEvents(db, start, end)
      const urls = events.filter(event => {
        const id = String(event.id)
        const routable = receiver ? /^\d{14}$/.test(id) : /^-?\d+$/.test(id) && !/^\d{14}$/.test(id)
        return routable && Number.isFinite(event.magnitude) && event.magnitude >= 5
      }).map(event => `  <url><loc>https://yure.fyi/${event.id}</loc></url>`)
      if (urls.length > 50000) throw new Error('Earthquake sitemap exceeds the 50,000 URL limit.')
      res.type('application/xml').set('Cache-Control', 'no-cache').send(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}${urls.length ? '\n' : ''}</urlset>\n`,
      )
    } catch (error) { next(error) }
  })
  const dist = resolve('dist')
  if (existsSync(dist)) {
    app.use(express.static(dist))
    app.get('/:eventId', (req, res, next) => {
      if (['api', 'assets', 'data', 'history'].includes(req.params.eventId) || !req.accepts('html')) return next()
      res.sendFile(resolve(dist, 'index.html'))
    })
  }
  app.use((error, _req, res, _next) => {
    console.error('Request failed:', error)
    res.status(500).json({ error: 'Unable to read earthquake data. Check the server logs and database schema.' })
  })
  return app
}
