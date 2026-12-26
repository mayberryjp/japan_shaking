<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import JapanMap from './components/JapanMap.vue'
import CookieConsent from './components/CookieConsent.vue'
import AffiliateAd from './components/AffiliateAd.vue'
import { trackAnalyticsPage } from './analytics'
import { createEarthquakeTracker } from './live'
import { aggregatePrefectures, approximateIntensityLabels, createEventSnapshot, dateFormatter, eventDateFormatter, timeFormatter, intensityColor, intensityLabels, matchesEarthquake, prefectureNames } from './utils'

const days = ref(365)
const payload = ref(null)
const loading = ref(true)
const error = ref('')
const hovering = ref(null)
const pinned = ref(null)
const liveEvent = ref(null)
const liveAlert = ref(null)
const liveError = ref('')
const routeEventId = ref(window.location.pathname.match(/^\/(\d{14})\/?$/)?.[1] || '')
const captureMode = computed(() => Boolean(routeEventId.value))
const selected = computed(() => captureMode.value ? pinned.value : hovering.value || pinned.value || liveEvent.value)
const focused = computed(() => pinned.value || liveEvent.value)
const map = ref(null)
const captureSnapshot = ref(null)
const snapshot = computed(() => !loading.value && !error.value && pinned.value?.id === routeEventId.value ? captureSnapshot.value : null)
const motion = ref(true)
const about = ref(false)
const contact = ref(false)
const cookieSettings = ref(false)
const contactLinks = [
  { label: 'Email', text: 'yurefyi@gmail.com', href: 'mailto:yurefyi@gmail.com' },
  { label: 'Twitter / X', text: '@yurefyi', href: 'https://twitter.com/yurefyi', external: true },
]
const search = ref('')
const prefecture = ref('')
const minimum = ref(0)
const tableSection = ref(null)
const activeNav = ref('map')
let requestId = 0
let selectionRequestId = 0
let refreshInFlight = false
let refreshTimer
const liveTracker = createEarthquakeTracker()
const events = computed(() => (payload.value?.events || []).filter(event =>
  (minimum.value === 0 || event.magnitude != null && event.magnitude >= minimum.value) && matchesEarthquake(event, search.value, prefecture.value)))
const aggregate = computed(() => aggregatePrefectures(events.value))
const strongest = computed(() => {
  const magnitudes = events.value.map(event => event.magnitude).filter(value => value != null)
  return magnitudes.length ? Math.max(...magnitudes).toFixed(1) : '—'
})
const labels = computed(() => payload.value?.intensity_ambiguous ? approximateIntensityLabels : intensityLabels)
const detail = computed(() => selected.value || events.value[0])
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
    const response = await fetch(`/api/earthquakes?days=${days.value}`)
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
    const response = await fetch(`/api/earthquakes?days=${days.value}`, { cache: 'no-store' })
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
function navigate(section) {
  activeNav.value = section
  if (section === 'archive') tableSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  else document.getElementById('atlas')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
function updateUrl(path) {
  routeEventId.value = path.match(/^\/(\d{14})\/?$/)?.[1] || ''
  if (window.location.pathname !== path) {
    window.history.pushState(null, '', path)
    trackAnalyticsPage()
  }
  if (path !== '/') liveError.value = ''
}
function handlePopState() { trackAnalyticsPage(); loadEvents() }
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
  updateUrl('/')
}
watch(days, () => { clearSelection(); loadEvents() })
watch([search, prefecture, minimum], clearSelection)
onMounted(() => {
  window.addEventListener('popstate', handlePopState)
  loadEvents()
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
        <a class="brand" href="#" aria-label="Yure home" @click.prevent="navigate('map')">
          <span class="brand-mark"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="17" fill="currentColor"/><path d="M2 19h8l4-8 6 16 4-11 3 3h7" fill="none" stroke="#f5f3ed" stroke-width="1.8"/></svg></span>
          <span class="brand-name">YURE<span class="brand-ja">揺れ</span></span>
          <span class="brand-divider" /><span class="brand-caption">JAPAN<br>SEISMIC ATLAS</span>
        </a>
        <nav class="main-nav" aria-label="Main navigation">
          <button :class="{ active: activeNav === 'map' }" @click="navigate('map')">Map <span>地図</span></button>
          <button :class="{ active: activeNav === 'archive' }" @click="navigate('archive')">History <span>記録</span></button>
          <button @click="about = true">About <span>概要</span></button>
          <button aria-haspopup="dialog" @click="contact = true">Contact <span lang="ja">お問い合わせ</span></button>
          <a class="affiliate-nav" href="https://hb.afl.rakuten.co.jp/hgc/5b867c51.6c760c01.5b867c52.ab207a1d/?pc=http%3A%2F%2Fwww.rakuten.co.jp%2Fat-rescue%2F&amp;link_type=text&amp;ut=eyJwYWdlIjoic2hvcCIsInR5cGUiOiJ0ZXh0IiwiY29sIjoxLCJjYXQiOjEsImJhbiI6Im5hbWUiLCJhbXAiOmZhbHNlfQ%3D%3D" target="_blank" rel="nofollow sponsored noopener">Disaster preparedness supplies <small>Ad</small></a>
        </nav>
      </header>

      <main>
        <section id="atlas" class="atlas-section">
          <div v-if="error" class="data-error" role="alert"><span>{{ error }}</span><v-btn variant="outlined" size="small" @click="loadEvents">Retry</v-btn></div>
          <div v-if="liveError" class="data-error" role="status"><span>{{ liveError }}</span><v-btn variant="outlined" size="small" @click="refreshEvents">Retry</v-btn></div>
          <div class="workspace-grid" :aria-busy="loading">
            <div class="map-panel">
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
              <JapanMap ref="map" :events="events" :selected="selected" :focused="focused" :loading="loading" :motion="motion" :labels="labels" :capture="captureMode" :snapshot="snapshot" @select="togglePin" />
              <div v-if="liveAlert" class="live-alert" role="status">
                <div><strong>{{ payload?.demo ? 'New demo event' : 'New earthquake' }}</strong><span v-if="liveAlert.count > 1"> · {{ liveAlert.count }} new events</span></div>
                <div>{{ liveAlert.event.location }} · M{{ liveAlert.event.magnitude == null ? '—' : liveAlert.event.magnitude.toFixed(1) }}</div>
                <time :datetime="liveAlert.event.occurred_at">{{ eventDateFormatter.format(new Date(liveAlert.event.occurred_at)) }} · {{ timeFormatter.format(new Date(liveAlert.event.occurred_at)) }} JST</time>
                <button aria-label="Dismiss earthquake alert" @click="liveAlert = null">×</button>
              </div>
              <div v-if="loading" class="map-loading" role="status"><v-progress-circular indeterminate size="24" width="2" color="primary" /><span>Loading earthquakes…</span></div>
              <div class="map-bottomline"><div class="intensity-legend"><span>JMA INTENSITY</span><span v-for="rank in [1, 2, 3, 4, 5, 7, 9]" :key="rank" class="legend-item"><i :style="{ background: intensityColor(rank) }" />{{ labels[rank] }}</span></div><button class="motion-button" :aria-pressed="captureMode || motion" :disabled="captureMode" @click="motion = !motion"><span>{{ captureMode || motion ? 'Ⅱ' : '▷' }}</span> {{ captureMode ? 'Capture motion enabled' : motion ? 'Pause motion' : 'Enable motion' }}</button></div>
            </div>

            <aside ref="tableSection" class="history-panel" aria-label="Earthquake history">
              <div class="history-heading"><h2>Earthquake history <span lang="ja">地震記録</span></h2><span class="log-count">{{ events.length }}</span></div>
              <div class="history-filters">
                <label class="filter-row"><span>Prefecture</span><select v-model="prefecture" aria-label="Affected prefecture"><option value="">All prefectures</option><option v-for="(english, japanese) in prefectureNames" :key="japanese" :value="japanese">{{ english }} · {{ japanese }}</option></select></label>
                <label class="filter-row"><span>Magnitude</span><select v-model.number="minimum" aria-label="Minimum magnitude"><option :value="0">All magnitudes</option><option :value="3">M 3+</option><option :value="4">M 4+</option><option :value="5">M 5+</option><option :value="6">M 6+</option></select></label>
                <label class="filter-row"><span>Time window</span><select v-model.number="days" aria-label="Earthquake time window"><option v-for="period in [1, 7, 30, 365]" :key="period" :value="period">{{ period === 1 ? '24 hours' : `${period} days` }}</option></select></label>
              </div>
              <div class="search-row"><span aria-hidden="true">⌕</span><input v-model="search" aria-label="Search locations or affected prefectures" placeholder="Place or prefecture · 東京 / Tokyo" /></div>
              <div class="table-hint">Hover to preview · Click to pin</div>
              <div class="event-table-scroll">
                <table class="event-table"><thead><tr><th>TIME / EPICENTER</th><th>MAG.</th><th>JMA</th></tr></thead>
                  <tbody @mouseleave="hovering = null">
                    <tr v-for="event in events" :key="event.id" :class="{ 'selected-row': selected?.id === event.id, 'pinned-row': pinned?.id === event.id }"
                      @mouseenter="hovering = event">
                      <td><button class="event-select" :aria-pressed="pinned?.id === event.id" @click="togglePin(event)" @focus="hovering = event" @blur="hovering = null" @keydown.esc="clearSelection">
                        <span class="event-date">{{ dateFormatter.format(new Date(event.occurred_at)) }} <span>{{ timeFormatter.format(new Date(event.occurred_at)).slice(0, 5) }}</span><span v-if="pinned?.id === event.id" class="pinned-label">PINNED</span></span>
                        <span class="event-name">{{ event.location }}</span><span v-if="event.location_ja" class="event-ja" lang="ja">{{ event.location_ja }}</span>
                      </button></td>
                      <td class="event-mag">{{ event.magnitude == null ? '—' : event.magnitude.toFixed(1) }}</td>
                      <td><span class="intensity-badge" :style="{ '--intensity-color': intensityColor(event.max_intensity) }">{{ labels[event.max_intensity] }}</span></td>
                    </tr>
                  </tbody>
                </table>
                <div v-if="loading" class="empty-state">Loading earthquake records…</div>
                <div v-else-if="!events.length" class="empty-state">{{ error ? 'Records unavailable. Retry the request above.' : 'No earthquakes match this window and filters.' }}<button v-if="search || prefecture || minimum" @click="search = ''; prefecture = ''; minimum = 0">Clear filters ↗</button></div>
              </div>
              <div class="table-footer"><span>{{ events.length }} events in this window</span><span>ALL TIMES JST <span class="tiny-clock">◷</span></span></div>
              <div class="event-detail">
                <div class="detail-eyebrow"><span>{{ selected ? 'SELECTED EVENT' : 'LATEST EVENT' }}</span><button v-if="selected" aria-label="Clear selected earthquake" @click="clearSelection">Clear ×</button></div>
                <template v-if="detail">
                  <h3>{{ detail.location_ja || detail.location }}</h3><p v-if="detail.location_ja">{{ detail.location }}</p>
                  <time class="detail-time" :datetime="detail.occurred_at">{{ eventDateFormatter.format(new Date(detail.occurred_at)) }} · {{ timeFormatter.format(new Date(detail.occurred_at)) }} JST</time>
                  <div class="detail-metrics"><div><span>DEPTH</span><strong>{{ detail.depth_km == null ? '—' : detail.depth_km }}<small v-if="detail.depth_km != null"> km</small></strong></div><div><span>MAX. INTENSITY</span><strong>{{ labels[detail.max_intensity] }}<small> JMA</small></strong></div><div><span>FELT IN</span><strong>{{ detail.observations.length }}<small> pref.</small></strong></div></div>
                  <div class="coordinates"><template v-if="detail.latitude != null && detail.longitude != null">{{ Math.abs(detail.latitude).toFixed(2) }}°{{ detail.latitude >= 0 ? 'N' : 'S' }} <span>/</span> {{ Math.abs(detail.longitude).toFixed(2) }}°{{ detail.longitude >= 0 ? 'E' : 'W' }}</template><template v-else>Coordinates unavailable</template> <span class="coordinate-cross">⌖</span></div>
                </template>
                <p v-else class="no-detail">Select a time window with records to explore an event.</p>
              </div>
            </aside>
          </div>
          <div class="affiliate-placement"><AffiliateAd /></div>
        </section>
      </main>
      <footer class="site-footer"><span>Colors: maximum JMA intensity<template v-if="payload?.demo"> · Synthetic demo data — not a live feed</template></span><span>MAP: <a href="https://nlftp.mlit.go.jp/ksj/" target="_blank" rel="noreferrer">MLIT NATIONAL LAND NUMERICAL INFORMATION</a> · VIA SMARTNEWS</span><button class="cookie-settings" @click="cookieSettings = true">Cookie settings</button><span>{{ latestTime }} JST</span></footer>
    </div>
    <v-dialog v-model="about" scrollable>
      <v-card class="about-card">
        <v-card-title>Reading the atlas <span lang="ja">地図の読み方</span></v-card-title>
        <v-card-text>
          <p>YURE (揺れ, “shaking”) is a visual exploration of Japan's earthquake archive, not an early-warning or safety service.</p>
          <h3>Magnitude is not intensity.</h3>
          <p>Magnitude describes an earthquake's size. JMA intensity describes shaking observed at a location. Colors show each prefecture's highest recorded intensity; halos highlight activity. Blue is lower intensity, red is higher.</p>
          <h3>Explore an individual tremor.</h3>
          <p>Prefectures with observations shake by default, using their highest intensity in the selected window. Hover or keyboard-focus an event to preview it, or click an event or epicenter to pin it. Use “Pause motion” for a still view. Your system's reduced-motion preference is also respected.</p>
          <h3>Data & boundaries</h3>
          <p>{{ payload?.demo ? 'This installation uses synthetic demonstration earthquakes in a local SQLite database. Dates are generated when the demo database is first created. These are not real earthquake reports.' : 'This installation reads a local SQLite earthquake archive through a Node.js API. The time windows end at the time of each request.' }} All displayed times are Japan Standard Time. The atlas checks for new records every 30 seconds, but is not an early-warning service. Automatic refresh pauses on event links.</p>
          <p>Administrative geometry: MLIT National Land Numerical Information, simplified by SmartNews Media Research Institute. The Okinawa inset shows the main island region; remote islands are omitted from this display. Borders are for visualization, not legal or navigational use.</p>
          <p>JMA scale: 1, 2, 3, 4, 5−, 5+, 6−, 6+, 7. Missing observations are shown as unknown, never as measured zero.</p>
          <h3>Contact & social feed</h3>
          <p>Get in touch by email or follow YURE on Twitter / X.</p>
          <p v-for="link in contactLinks" :key="link.href">{{ link.label }}: <a :href="link.href" :target="link.external ? '_blank' : undefined" :rel="link.external ? 'noopener noreferrer' : undefined">{{ link.text }}</a></p>
        </v-card-text>
        <v-card-actions><v-spacer/><v-btn color="primary" variant="flat" @click="about = false">Back to the atlas</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
    <v-dialog v-model="contact" max-width="520" scrollable aria-labelledby="contact-title">
      <v-card class="about-card">
        <v-card-title id="contact-title">Contact YURE <span lang="ja">お問い合わせ</span></v-card-title>
        <v-card-text>
          <p>Have a question, feedback, or an idea for the atlas? Get in touch or follow our social feed.</p>
          <h3 v-for="link in contactLinks" :key="link.href">{{ link.label }}<br><a :href="link.href" :target="link.external ? '_blank' : undefined" :rel="link.external ? 'noopener noreferrer' : undefined">{{ link.text }}</a></h3>
        </v-card-text>
        <v-card-actions><v-spacer/><v-btn color="primary" variant="flat" @click="contact = false">Back to the atlas</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
    <CookieConsent v-model="cookieSettings" />
  </v-app>
</template>

<style scoped>
.cookie-settings{font-size:12px;min-height:44px;text-decoration:underline;white-space:nowrap;color:#59644f}
.live-alert{position:absolute;z-index:4;top:150px;right:16px;max-width:min(310px,calc(100% - 32px));padding:12px 38px 12px 14px;background:#fcfbf7f5;border:1px solid #d6d9cd;border-left:3px solid #c84332;border-radius:4px;box-shadow:0 3px 14px #293d2420;color:#4f5c46;font-size:12px;line-height:1.6}
.live-alert strong{color:#a63f30}.live-alert time,.live-alert div:first-child span{font-size:10px;color:#7a8471}
.live-alert button{position:absolute;right:8px;top:4px;min-width:28px;min-height:32px;font-size:20px;color:#79856c}
.affiliate-nav{display:flex;align-items:center;gap:5px;color:#465246;font-size:12px;text-decoration:none;white-space:nowrap}
.affiliate-nav:hover{text-decoration:underline}
.affiliate-nav small{font-size:10px;color:#586454}
.affiliate-placement{display:grid;grid-template-columns:minmax(0,1fr) 370px;padding-top:20px}
.affiliate-placement>*{grid-column:2}
@media(max-width:1200px){.affiliate-placement{grid-template-columns:minmax(0,1fr) 330px}}
@media(max-width:1050px){
  .site-header{height:auto;flex-wrap:wrap;gap:0;padding-top:8px}
  .brand{min-height:40px}
  .main-nav{width:100%;height:auto;min-height:44px;flex-wrap:wrap;justify-content:space-between;column-gap:12px;row-gap:0}
  .main-nav button,.affiliate-nav{min-height:44px}
}
@media(max-width:950px){.affiliate-placement{grid-template-columns:minmax(0,1fr) 305px}}
@media(max-width:740px){.affiliate-placement{grid-template-columns:minmax(0,1fr)}.affiliate-placement>*{grid-column:1}}
</style>
