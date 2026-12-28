<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import JapanMap from './components/JapanMap.vue'
import CookieConsent from './components/CookieConsent.vue'
import AffiliateAd from './components/AffiliateAd.vue'
import { trackAnalyticsPage } from './analytics'
import { createEarthquakeTracker } from './live'
import { aggregatePrefectures, approximateIntensityLabels, createEventSnapshot, dateFormatter, eventDateFormatter, timeFormatter, intensityColor, intensityLabels, matchesEarthquake, prefectureNames } from './utils'

const days = ref(30)
const payload = ref(null)
const loading = ref(true)
const error = ref('')
const hovering = ref(null)
const pinned = ref(null)
const liveEvent = ref(null)
const liveAlert = ref(null)
const liveError = ref('')
const pageFromPath = () => window.location.pathname.match(/^\/(about|contact)\/?$/)?.[1] || 'map'
const page = ref(pageFromPath())
const isAtlasPage = computed(() => page.value === 'map')
let selectionReturnPath = '/'
const routeEventId = ref(window.location.pathname.match(/^\/(\d{14})\/?$/)?.[1] || '')
const captureMode = computed(() => Boolean(routeEventId.value))
const selected = computed(() => captureMode.value ? pinned.value : hovering.value || pinned.value || liveEvent.value)
const focused = computed(() => pinned.value || liveEvent.value)
const map = ref(null)
const captureSnapshot = ref(null)
const snapshot = computed(() => !loading.value && !error.value && pinned.value?.id === routeEventId.value ? captureSnapshot.value : null)
const motion = ref(true)
const cookieSettings = ref(false)
const contactLinks = [
  { label: 'Email', text: 'yurefyi@gmail.com', href: 'mailto:yurefyi@gmail.com' },
  { label: 'Twitter / X', text: '@yurefyi', href: 'https://twitter.com/yurefyi', external: true },
]
const prefecture = ref('')
const minimum = ref(0)
const minimumForWindow = computed(() => days.value === 365 ? 4 : days.value === 180 ? 3 : 0)
const eventsUrl = computed(() => `/api/earthquakes?days=${days.value}${minimumForWindow.value ? `&min_magnitude=${minimumForWindow.value}` : ''}`)
const tableSection = ref(null)
let requestId = 0
let selectionRequestId = 0
let refreshInFlight = false
let refreshTimer
const liveTracker = createEarthquakeTracker()
const events = computed(() => (payload.value?.events || []).filter(event =>
  (minimum.value === 0 || event.magnitude != null && event.magnitude >= minimum.value) && matchesEarthquake(event, '', prefecture.value)))
const outsideHistoryEvent = computed(() => focused.value && !events.value.some(event => event.id === focused.value.id) ? focused.value : null)
const historyEvents = computed(() => outsideHistoryEvent.value ? [outsideHistoryEvent.value, ...events.value] : events.value)
const aggregate = computed(() => aggregatePrefectures(events.value))
const strongest = computed(() => {
  const magnitudes = events.value.map(event => event.magnitude).filter(value => value != null)
  return magnitudes.length ? Math.max(...magnitudes).toFixed(1) : '—'
})
const labels = computed(() => payload.value?.intensity_ambiguous ? approximateIntensityLabels : intensityLabels)
const latestTime = computed(() => payload.value ? timeFormatter.format(new Date(payload.value.end)) : '—')
async function loadEvents() {
  invalidateCapture()
  routeEventId.value = window.location.pathname.match(/^\/(\d{14})\/?$/)?.[1] || ''
  const id = ++requestId
  const selectionId = ++selectionRequestId
  loading.value = true
  error.value = ''
  hovering.value = null
  pinned.value = null
  liveEvent.value = null
  liveAlert.value = null
  payload.value = null
  try {
    const response = await fetch(eventsUrl.value)
    if (!response.ok) throw new Error(`Earthquake data could not be loaded (${response.status}).`)
    const data = await response.json()
    if (id !== requestId) return
    payload.value = data
    liveTracker.reset(data.events)
    liveError.value = ''
    const segments = window.location.pathname.split('/').filter(Boolean)
    if (segments.length > 1) throw new Error('Invalid earthquake link.')
    if (segments.length) {
      const eventId = decodeURIComponent(segments[0])
      let event = data.events.find(event => String(event.id) === eventId)
      if (!event) {
        const response = await fetch(`/api/earthquakes/${encodeURIComponent(eventId)}`)
        if (response.status === 404) throw new Error(`Earthquake "${eventId}" was not found in the archive.`)
        if (!response.ok) throw new Error(`Linked earthquake could not be loaded (${response.status}).`)
        event = (await response.json()).event
      }
      if (id === requestId && selectionId === selectionRequestId) {
        captureSnapshot.value = captureMode.value ? createEventSnapshot(data, event, eventId) : null
        pinned.value = event
      }
    }
  } catch (cause) {
    if (id === requestId && (!payload.value || selectionId === selectionRequestId)) {
      error.value = `${cause.message} Retry the request or choose another event.`
    }
  } finally { if (id === requestId) loading.value = false }
}
async function refreshEvents() {
  if (refreshInFlight || loading.value || !payload.value || window.location.pathname !== '/') return
  refreshInFlight = true
  const id = requestId
  try {
    const response = await fetch(eventsUrl.value, { cache: 'no-store' })
    if (!response.ok) throw new Error(`Earthquake refresh failed (${response.status}).`)
    const data = await response.json()
    if (id !== requestId || window.location.pathname !== '/') return
    const added = liveTracker.update(data.events)
    payload.value = data
    liveError.value = ''
    if (added.length) {
      hovering.value = null
      liveEvent.value = added[0]
      liveAlert.value = { event: added[0], count: added.length }
    } else if (liveEvent.value) {
      const updated = data.events.find(event => event.id === liveEvent.value.id)
      if (updated && JSON.stringify(updated) !== JSON.stringify(liveEvent.value)) {
        liveEvent.value = updated
        if (liveAlert.value?.event.id === updated.id) liveAlert.value = { ...liveAlert.value, event: updated }
      }
    }
  } catch (cause) {
    if (id === requestId && window.location.pathname === '/') {
      liveError.value = `${cause.message} Live refresh will retry automatically.`
    }
  } finally { refreshInFlight = false }
}
function togglePin(event) {
  invalidateCapture()
  error.value = ''
  liveAlert.value = null
  if (pinned.value?.id === event.id) clearSelection()
  else {
    ++selectionRequestId
    try {
      captureSnapshot.value = /^\d{14}$/.test(String(event.id)) ? createEventSnapshot(payload.value, event, String(event.id)) : null
    } catch (cause) {
      error.value = cause.message
      return
    }
    hovering.value = null
    liveEvent.value = null
    pinned.value = event
    updateUrl(`/${encodeURIComponent(event.id)}`)
  }
}
function updateUrl(path) {
  routeEventId.value = path.match(/^\/(\d{14})\/?$/)?.[1] || ''
  if (window.location.pathname !== path) {
    window.history.pushState(null, '', path)
    page.value = pageFromPath()
    updatePageMetadata()
    trackAnalyticsPage()
  }
  if (path !== '/') liveError.value = ''
}
function updatePageMetadata() {
  document.title = 'YURE · Japan Seismic Atlas'
  document.querySelector('meta[name="description"]').setAttribute('content', "Yure — an interactive atlas of Japan's seismic history. Explore earthquakes, epicenters, and prefecture-level shaking.")
  let canonical = document.querySelector('link[rel="canonical"]')
  canonical?.remove()
}
function handlePopState() {
  page.value = pageFromPath()
  if (window.location.pathname === '/') selectionReturnPath = '/'
  if (isAtlasPage.value) updatePageMetadata()
  trackAnalyticsPage()
  if (isAtlasPage.value) loadEvents()
}
function invalidateCapture() {
  captureSnapshot.value = null
  map.value?.invalidateSnapshot()
}
function clearSelection() {
  invalidateCapture()
  ++selectionRequestId
  hovering.value = null
  pinned.value = null
  liveEvent.value = null
  updateUrl(selectionReturnPath)
}
watch(days, () => {
  minimum.value = Math.max(minimum.value, minimumForWindow.value)
  clearSelection()
  loadEvents()
})
watch([prefecture, minimum], clearSelection)
onMounted(() => {
  window.addEventListener('popstate', handlePopState)
  if (isAtlasPage.value) loadEvents()
  refreshTimer = window.setInterval(refreshEvents, 30000)
})
onUnmounted(() => {
  window.removeEventListener('popstate', handlePopState)
  window.clearInterval(refreshTimer)
})
</script>

<template>
  <v-app>
    <div class="site-shell">
      <header class="site-header">
        <a class="brand" href="/" aria-label="Yure home">
          <span class="brand-mark"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="17" fill="currentColor"/><path d="M2 19h8l4-8 6 16 4-11 3 3h7" fill="none" stroke="#f5f3ed" stroke-width="1.8"/></svg></span>
          <span class="brand-name">YURE<span class="brand-ja">揺れ</span></span>
          <span class="brand-divider" /><span class="brand-caption">JAPAN<br>SEISMIC ATLAS</span>
        </a>
        <nav class="main-nav" aria-label="Main navigation">
          <a href="/" :class="{ active: page === 'map' }">Map <span>地図</span></a>
          <a href="/about/" :class="{ active: page === 'about' }">About <span>概要</span></a>
          <a href="/contact/" :class="{ active: page === 'contact' }">Contact <span lang="ja">お問い合わせ</span></a>
          <a class="affiliate-nav" href="https://hb.afl.rakuten.co.jp/hgc/5b867c51.6c760c01.5b867c52.ab207a1d/?pc=http%3A%2F%2Fwww.rakuten.co.jp%2Fat-rescue%2F&amp;link_type=text&amp;ut=eyJwYWdlIjoic2hvcCIsInR5cGUiOiJ0ZXh0IiwiY29sIjoxLCJjYXQiOjEsImJhbiI6Im5hbWUiLCJhbXAiOmZhbHNlfQ%3D%3D" target="_blank" rel="nofollow sponsored noopener">Disaster preparedness supplies <span lang="ja">防災用品</span> <small>Ad</small></a>
        </nav>
      </header>

      <main>
        <section v-if="isAtlasPage" id="atlas" class="atlas-section">
          <div v-if="error" class="data-error" role="alert"><span>{{ error }}</span><v-btn variant="outlined" size="small" @click="loadEvents">Retry</v-btn></div>
          <div v-if="liveError" class="data-error" role="status"><span>{{ liveError }}</span><v-btn variant="outlined" size="small" @click="refreshEvents">Retry</v-btn></div>
          <div class="workspace-grid" :aria-busy="loading">
            <div class="map-panel">
              <div class="map-content">
              <div class="map-title section-title"><h1>Japan earthquakes <span lang="ja">日本の地震</span></h1></div>
              <div class="map-topline">
                <div class="map-heading"><span class="live-dot" /><strong>{{ selected ? 'EARTHQUAKE REPLAY' : 'SEISMIC ACTIVITY' }}</strong><span class="map-range">{{ selected ? dateFormatter.format(new Date(selected.occurred_at)) : `PAST ${days === 1 ? '24 HOURS' : `${days} DAYS`}` }}</span></div>
                <span v-if="payload?.demo || loading || error" class="demo-label">{{ payload?.demo ? 'DEMONSTRATION DATA' : loading ? 'CONNECTING…' : 'DATA UNAVAILABLE' }}</span>
              </div>
              <div class="map-stat-row">
                <div><span class="stat-value">{{ loading ? '—' : events.length }}<span class="stat-unit">events</span></span><span class="stat-label">Recorded earthquakes</span></div>
                <div><span class="stat-value"><span class="magnitude-prefix">M</span>{{ loading ? '—' : strongest }}</span><span class="stat-label">Largest magnitude</span></div>
                <div><span class="stat-value">{{ loading ? '—' : Object.keys(aggregate).length }}<span class="stat-unit">/ 47</span></span><span class="stat-label">Prefectures affected</span></div>
              </div>
              <JapanMap ref="map" :events="events" :selected="selected" :focused="focused" :pinned="pinned" :loading="loading" :motion="motion" :labels="labels" :capture="captureMode" :snapshot="snapshot" @select="togglePin" />
              <div v-if="liveAlert" class="live-alert" role="status">
                <a class="live-alert-link" :href="`/${encodeURIComponent(liveAlert.event.id)}`">
                  <div class="live-alert-heading"><span class="live-alert-indicator" aria-hidden="true" /><strong>{{ payload?.demo ? 'New demo event' : 'New earthquake' }}</strong><span v-if="liveAlert.count > 1" class="live-alert-count">{{ liveAlert.count }} new</span></div>
                  <div class="live-alert-event"><span>{{ liveAlert.event.location }}</span><strong>M{{ liveAlert.event.magnitude == null ? '—' : liveAlert.event.magnitude.toFixed(1) }}</strong></div>
                  <time :datetime="liveAlert.event.occurred_at">{{ eventDateFormatter.format(new Date(liveAlert.event.occurred_at)) }} · {{ timeFormatter.format(new Date(liveAlert.event.occurred_at)) }} JST</time>
                  <span class="live-alert-action">View event details →</span>
                </a>
                <button aria-label="Dismiss earthquake alert" @click="liveAlert = null">×</button>
              </div>
              <div v-if="loading" class="map-loading" role="status"><v-progress-circular indeterminate size="24" width="2" color="primary" /><span>Loading earthquakes…</span></div>
              </div>
              <div class="map-bottomline"><div class="intensity-legend"><span>JMA INTENSITY</span><span v-for="rank in [1, 2, 3, 4, 5, 7, 9]" :key="rank" class="legend-item"><i :style="{ background: intensityColor(rank) }" />{{ labels[rank] }}</span></div><button class="motion-button" :aria-pressed="captureMode || motion" :disabled="captureMode" @click="motion = !motion"><span>{{ captureMode || motion ? 'Ⅱ' : '▷' }}</span> {{ captureMode ? 'Capture motion enabled' : motion ? 'Pause motion' : 'Enable motion' }}</button></div>
            </div>

            <aside ref="tableSection" class="history-panel" aria-label="Earthquake history">
              <div class="history-heading"><h2>Earthquake history <span lang="ja">地震記録</span></h2><div class="history-actions"><button v-if="focused" class="clear-selection" @click="clearSelection">Clear ×</button><span class="log-count">{{ events.length }}</span></div></div>
              <div class="history-filters">
                <label class="filter-row"><span>Prefecture</span><select v-model="prefecture" aria-label="Affected prefecture"><option value="">All prefectures</option><option v-for="(english, japanese) in prefectureNames" :key="japanese" :value="japanese">{{ english }} · {{ japanese }}</option></select></label>
                <label class="filter-row"><span>Magnitude</span><select v-model.number="minimum" aria-label="Minimum magnitude"><option :value="0" :disabled="minimumForWindow > 0">All magnitudes</option><option :value="3" :disabled="minimumForWindow > 3">M 3+</option><option :value="4">M 4+</option><option :value="5">M 5+</option><option :value="6">M 6+</option></select></label>
                <label class="filter-row"><span>Time window</span><select v-model.number="days" aria-label="Earthquake time window"><option v-for="period in [1, 7, 30, 90, 180, 365]" :key="period" :value="period">{{ period === 1 ? '24 hours' : `${period} days` }}</option></select></label>
                <p v-if="minimumForWindow" class="filter-note">The {{ days }}-day view is limited to magnitude {{ minimumForWindow }} and above.</p>
              </div>
              <div class="table-hint">Hover to preview · Click to pin</div>
              <div class="event-table-scroll">
                <table class="event-table"><thead><tr><th>EVENT DETAILS</th></tr></thead>
                  <tbody @mouseleave="hovering = null">
                    <tr v-for="event in historyEvents" :key="event.id" :class="{ 'selected-row': selected?.id === event.id, 'pinned-row': pinned?.id === event.id }"
                      @mouseenter="hovering = event">
                      <td><button class="event-select" :aria-pressed="pinned?.id === event.id" @click="togglePin(event)" @focus="hovering = event" @blur="hovering = null" @keydown.esc="clearSelection">
                        <span class="event-top"><time class="event-date" :datetime="event.occurred_at">{{ eventDateFormatter.format(new Date(event.occurred_at)) }} · {{ timeFormatter.format(new Date(event.occurred_at)) }} JST</time><span class="event-mag">M{{ event.magnitude == null ? '—' : event.magnitude.toFixed(1) }}</span><span class="intensity-badge" :style="{ '--intensity-color': intensityColor(event.max_intensity) }">JMA {{ labels[event.max_intensity] }}</span></span>
                        <span class="event-place"><span class="event-name">{{ event.location }}</span><span v-if="event.location_ja" class="event-ja" lang="ja">{{ event.location_ja }}</span><span v-if="pinned?.id === event.id" class="pinned-label">PINNED</span><span v-if="outsideHistoryEvent?.id === event.id" class="pinned-label">OUTSIDE FILTERS</span></span>
                        <span class="event-meta"><span>Felt {{ event.observations.length }} pref.</span><span v-if="event.latitude != null && event.longitude != null">{{ Math.abs(event.latitude).toFixed(2) }}°{{ event.latitude >= 0 ? 'N' : 'S' }} / {{ Math.abs(event.longitude).toFixed(2) }}°{{ event.longitude >= 0 ? 'E' : 'W' }}</span><span v-else>Coordinates unavailable</span></span>
                      </button></td>
                    </tr>
                  </tbody>
                </table>
                <div v-if="loading" class="empty-state">Loading earthquake records…</div>
                <div v-else-if="!events.length" class="empty-state">{{ error ? 'Records unavailable. Retry the request above.' : 'No earthquakes match this window and filters.' }}<button v-if="prefecture || minimum > minimumForWindow" @click="prefecture = ''; minimum = minimumForWindow">Clear filters ↗</button></div>
              </div>
              <div class="table-footer"><span>{{ events.length }} events in this window</span><span>ALL TIMES JST <span class="tiny-clock">◷</span></span></div>
            </aside>
          </div>
          <div class="affiliate-placement"><AffiliateAd /></div>
        </section>
        <section v-else-if="page === 'about'" class="info-page">
          <h1>About YURE <span lang="ja">概要</span></h1>
          <p>YURE (揺れ, “shaking”) is a visual exploration of Japan's earthquake archive, not an early-warning or safety service.</p>
          <h2>Magnitude is not intensity</h2>
          <p>Magnitude describes an earthquake's size. JMA intensity describes shaking observed at a location. Colors show each prefecture's highest recorded intensity; halos highlight activity. Blue is lower intensity, red is higher.</p>
          <h2>Explore an individual tremor</h2>
          <p>Prefectures with observations shake by default, using their highest intensity in the selected window. Hover or keyboard-focus an event to preview it, or click an event or epicenter to pin it. Use “Pause motion” for a still view. Your system's reduced-motion preference is also respected.</p>
          <h2>Data and boundaries</h2>
          <p>YURE reads a local SQLite earthquake archive; some installations use synthetic demonstration data. All displayed times are Japan Standard Time. The atlas checks for new records every 30 seconds, but is not an early-warning service. Automatic refresh pauses on event links.</p>
          <p>Administrative geometry: MLIT National Land Numerical Information, simplified by SmartNews Media Research Institute. The Okinawa inset shows the main island region; remote islands are omitted from this display. Borders are for visualization, not legal or navigational use.</p>
          <p>JMA scale: 1, 2, 3, 4, 5−, 5+, 6−, 6+, 7. Missing observations are shown as unknown, never as measured zero.</p>
          <p><a href="/contact/">Contact YURE</a></p>
        </section>
        <section v-else class="info-page">
          <h1>Contact YURE <span lang="ja">お問い合わせ</span></h1>
          <p>Have a question, feedback, or an idea for the atlas? Get in touch or follow YURE on Twitter / X.</p>
          <p v-for="link in contactLinks" :key="link.href"><strong>{{ link.label }}:</strong> <a :href="link.href" :target="link.external ? '_blank' : undefined" :rel="link.external ? 'noopener noreferrer' : undefined">{{ link.text }}</a></p>
        </section>
      </main>
      <footer class="site-footer"><span>Colors: maximum JMA intensity<template v-if="payload?.demo"> · Synthetic demo data — not a live feed</template></span><span>MAP: <a href="https://nlftp.mlit.go.jp/ksj/" target="_blank" rel="noreferrer">MLIT NATIONAL LAND NUMERICAL INFORMATION</a> · VIA SMARTNEWS</span><button class="cookie-settings" @click="cookieSettings = true">Cookie settings</button><span>{{ latestTime }} JST</span></footer>
    </div>
    <CookieConsent v-model="cookieSettings" />
  </v-app>
</template>

<style scoped>
.cookie-settings{font-size:12px;min-height:44px;text-decoration:underline;white-space:nowrap;color:#59644f}
.live-alert{position:absolute;z-index:5;top:150px;right:16px;width:min(360px,calc(100% - 32px));background:#fffaf3;border:1px solid #dbb89c;border-left:5px solid #c84332;border-radius:8px;box-shadow:0 8px 26px #293d2440,0 0 0 3px #fffaf3b8;color:#354236;line-height:1.5}
.live-alert-link{display:block;padding:16px 46px 16px 18px;border-radius:4px;color:inherit;text-decoration:none}
.live-alert-link:hover{background:#f8eee3}
.live-alert-link:focus-visible{outline:3px solid #a63f30;outline-offset:2px}
.live-alert-heading{display:flex;align-items:center;gap:8px;color:#a63f30}
.live-alert-heading strong{font-size:12px;font-weight:700;letter-spacing:.8px;text-transform:uppercase}
.live-alert-indicator{width:9px;height:9px;flex:none;border-radius:50%;background:#c84332;box-shadow:0 0 0 4px #c8433226}
.live-alert-count{margin-left:auto;padding:2px 7px;border-radius:999px;background:#f2e5d6;color:#80543e;font-size:10px;font-weight:600}
.live-alert-event{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:8px}
.live-alert-event>span{min-width:0;font-size:18px;font-weight:600;line-height:1.3;overflow-wrap:anywhere}
.live-alert-event>strong{flex:none;padding:4px 8px;border-radius:5px;background:#c84332;color:#fff;font-size:15px;font-variant-numeric:tabular-nums}
.live-alert time{display:block;margin-top:8px;color:#66715f;font-size:12px;font-variant-numeric:tabular-nums}
.live-alert-action{display:block;margin-top:8px;color:#96392e;font-size:12px;font-weight:600;text-decoration:underline}
.live-alert button{position:absolute;right:8px;top:8px;min-width:32px;min-height:32px;border-radius:50%;background:#f2e5d6;font-size:20px;color:#684f3e}
@media(prefers-reduced-motion:no-preference){.live-alert-indicator{animation:live-alert-pulse 1.8s ease-out infinite}}
@keyframes live-alert-pulse{50%{box-shadow:0 0 0 7px #c8433200}}
.affiliate-nav{display:flex;align-items:center;gap:5px;text-decoration:none;white-space:nowrap}
.affiliate-nav:hover{text-decoration:underline}
.main-nav>a:not(.affiliate-nav){height:100%;position:relative;display:flex;align-items:center;text-decoration:none;font-size:14px;color:#465246;white-space:nowrap}
.main-nav>a:not(.affiliate-nav) span{font-size:12px;margin-left:5px;color:#586454}
.main-nav>a.active:after{content:'';position:absolute;bottom:-1px;height:2px;background:#c84332;left:0;right:0}
.info-page{max-width:760px;min-height:50vh;margin:36px auto 60px;font-size:15px;line-height:1.8;color:#455442}
.info-page h1{font-size:26px;color:#2c342e}.info-page h1 span{font-size:13px;color:#586454}
.info-page h2{font-size:18px;margin:24px 0 6px;color:#2c342e}
.info-page p{margin:12px 0}.info-page a{text-decoration:underline}
.affiliate-nav small{font-size:10px;color:#586454}
.affiliate-placement{display:grid;grid-template-columns:minmax(0,1fr) 370px;padding-top:20px}
.affiliate-placement>*{grid-column:2}
@media(min-width:1201px){.site-shell{width:95%;padding:0}}
@media(min-width:1300px){
  .atlas-section{display:grid;grid-template-columns:minmax(0,1fr) 260px;column-gap:20px;align-items:start}
  .affiliate-placement{display:block;padding-top:0}
}
@media(max-width:1200px){.affiliate-placement{grid-template-columns:minmax(0,1fr) 330px}}
@media(max-width:1050px){
  .site-header{height:auto;flex-wrap:wrap;gap:0;padding-top:8px}
  .brand{min-height:40px}
  .main-nav{width:100%;height:auto;min-height:44px;flex-wrap:wrap;justify-content:space-between;column-gap:12px;row-gap:0}
  .main-nav a,.affiliate-nav{min-height:44px}
}
@media(max-width:950px){.affiliate-placement{grid-template-columns:minmax(0,1fr) 305px}}
@media(max-width:740px){.affiliate-placement{grid-template-columns:minmax(0,1fr)}.affiliate-placement>*{grid-column:1}.main-nav>a:not(.affiliate-nav){font-size:12px}.main-nav>a:not(.affiliate-nav) span{display:none}}
</style>
