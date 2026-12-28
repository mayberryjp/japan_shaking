export const intensityLabels = ['—', '1', '2', '3', '4', '5−', '5+', '6−', '6+', '7']
export const approximateIntensityLabels = ['—', '1', '2', '3', '4', '5', '5', '6', '6', '7']
export function intensityColor(rank) {
  if (rank >= 7) return '#a73329'
  if (rank >= 5) return '#d05037'
  if (rank >= 4) return '#df8853'
  if (rank >= 3) return '#6d969d'
  if (rank >= 1) return '#8dabb0'
  return '#dedfd2'
}
export const dateFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', day: '2-digit', month: 'short' })
export const eventDateFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', day: '2-digit', month: 'short', year: 'numeric' })
export const timeFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
export const prefectureNames = {
  北海道: 'Hokkaido', 青森県: 'Aomori', 岩手県: 'Iwate', 宮城県: 'Miyagi',
  秋田県: 'Akita', 山形県: 'Yamagata', 福島県: 'Fukushima', 茨城県: 'Ibaraki',
  栃木県: 'Tochigi', 群馬県: 'Gunma', 埼玉県: 'Saitama', 千葉県: 'Chiba',
  東京都: 'Tokyo', 神奈川県: 'Kanagawa', 新潟県: 'Niigata', 富山県: 'Toyama',
  石川県: 'Ishikawa', 福井県: 'Fukui', 山梨県: 'Yamanashi', 長野県: 'Nagano',
  岐阜県: 'Gifu', 静岡県: 'Shizuoka', 愛知県: 'Aichi', 三重県: 'Mie',
  滋賀県: 'Shiga', 京都府: 'Kyoto', 大阪府: 'Osaka', 兵庫県: 'Hyogo',
  奈良県: 'Nara', 和歌山県: 'Wakayama', 鳥取県: 'Tottori', 島根県: 'Shimane',
  岡山県: 'Okayama', 広島県: 'Hiroshima', 山口県: 'Yamaguchi', 徳島県: 'Tokushima',
  香川県: 'Kagawa', 愛媛県: 'Ehime', 高知県: 'Kochi', 福岡県: 'Fukuoka',
  佐賀県: 'Saga', 長崎県: 'Nagasaki', 熊本県: 'Kumamoto', 大分県: 'Oita',
  宮崎県: 'Miyazaki', 鹿児島県: 'Kagoshima', 沖縄県: 'Okinawa',
}
function normalizeSearch(value) {
  return value.normalize('NFKC').normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().trim()
}
export function matchesEarthquake(event, query, prefecture = '') {
  if (prefecture && !event.observations.some(observation => observation.prefecture === prefecture)) return false
  const search = normalizeSearch(query).replace(/\s+prefecture$/, '')
  const places = [event.location, event.location_ja]
  for (const { prefecture } of event.observations) places.push(prefecture, prefectureNames[prefecture] || '')
  return places.some(place => normalizeSearch(place).includes(search))
}
export function aggregatePrefectures(events) {
  const result = {}
  for (const event of events) for (const observation of event.observations) {
    const previous = result[observation.prefecture] || { count: 0, intensity: 0 }
    result[observation.prefecture] = {
      count: previous.count + 1, intensity: Math.max(previous.intensity, observation.intensity),
    }
  }
  return result
}
export function mapViewportBounds(width, height) {
  if (!(width > 0 && height > 0)) return { x: 0, y: 0, width: 940, height: 700 }
  const scale = Math.min(width / 940, height / 700)
  const visibleWidth = width / scale
  const visibleHeight = height / scale
  return { x: (940 - visibleWidth) / 2, y: (700 - visibleHeight) / 2, width: visibleWidth, height: visibleHeight }
}
export function fitMapBounds(bounds) {
  if (!bounds.length) return { zoom: 1, pan: { x: 0, y: 0 } }
  const x0 = Math.min(...bounds.map(bound => bound[0][0]))
  const y0 = Math.min(...bounds.map(bound => bound[0][1]))
  const x1 = Math.max(...bounds.map(bound => bound[1][0]))
  const y1 = Math.max(...bounds.map(bound => bound[1][1]))
  const zoom = Math.max(1, Math.min(8, 780 / Math.max(1, x1 - x0), 540 / Math.max(1, y1 - y0)))
  return { zoom, pan: { x: (470 - (x0 + x1) / 2) * zoom, y: (350 - (y0 + y1) / 2) * zoom } }
}
export function pinchMapView(view, start, current) {
  const distance = points => Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y)
  const midpoint = points => ({ x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 })
  const zoom = Math.max(1, Math.min(8, view.zoom * distance(current) / Math.max(1, distance(start))))
  if (zoom === 1) return { zoom, pan: { x: 0, y: 0 } }
  const origin = midpoint(start)
  const target = midpoint(current)
  const ratio = zoom / view.zoom
  return {
    zoom,
    pan: {
      x: target.x - 470 - (origin.x - 470 - view.pan.x) * ratio,
      y: target.y - 350 - (origin.y - 350 - view.pan.y) * ratio,
    },
  }
}
export function createEventSnapshot(payload, event, id) {
  if (payload.demo !== false || payload.intensity_ambiguous !== true) {
    throw new Error('JMA event capture requires a live receiver archive, not demonstration data. Configure DB_PATH to the receiver database.')
  }
  if (!/^\d{14}$/.test(id) || event?.id !== id) throw new Error('The selected earthquake does not match the requested JMA event ID.')
  if (typeof event.occurred_at !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(event.occurred_at) ||
    !Number.isFinite(Date.parse(event.occurred_at))) throw new Error('The selected earthquake must have a valid timestamp with a UTC offset.')
  if (typeof event.location !== 'string' || typeof event.location_ja !== 'string' ||
    !Number.isInteger(event.max_intensity) || event.max_intensity < 0 || event.max_intensity > 9) {
    throw new Error('The selected earthquake is missing its location or maximum intensity.')
  }
  if (['latitude', 'longitude', 'depth_km', 'magnitude'].some(key => event[key] !== null && !Number.isFinite(event[key]))) {
    throw new Error('Missing earthquake measurements must be null; available measurements must be finite numbers.')
  }
  if (!Array.isArray(event.observations) || event.observations.some(observation =>
    !Object.hasOwn(prefectureNames, observation.prefecture) || !Number.isInteger(observation.intensity) ||
    observation.intensity < 1 || observation.intensity > 9) ||
    new Set(event.observations.map(observation => observation.prefecture)).size !== event.observations.length) {
    throw new Error('The selected earthquake has invalid prefecture observations.')
  }
  return { demo: false, intensity_ambiguous: true, event }
}
