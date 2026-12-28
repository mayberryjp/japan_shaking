<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { geoMercator, geoPath, geoGraticule } from 'd3-geo'
import { aggregatePrefectures, eventDateFormatter, timeFormatter, fitMapBounds, mapViewportBounds, pinchMapView, intensityColor, intensityLabels, prefectureNames } from '../utils'

const props = defineProps({ events: { type: Array, required: true }, selected: Object, focused: Object, pinned: Object, loading: Boolean, motion: Boolean, capture: Boolean, snapshot: Object, labels: { type: Array, default: () => intensityLabels } })
const emit = defineEmits(['select'])
const features = ref([])
const error = ref('')
const mapLoading = ref(true)
const renderedSnapshot = ref(null)
let renderVersion = 0
const hovered = ref(null)
const stage = ref(null)
const viewport = ref(null)
const svg = ref(null)
const visibleBounds = ref(mapViewportBounds(0, 0))
const tooltip = ref(null)
const tooltipPosition = ref({ left: '12px', top: '12px' })
const overview = { zoom: 1, pan: { x: 0, y: 0 } }
const zoom = ref(overview.zoom)
const pan = ref({ ...overview.pan })
let drag = null
const pointers = new Map()
let gestureMoved = false
const projection = geoMercator().center([137.4, 37.6]).scale(1840).translate([465, 360])
const insetProjection = geoMercator().center([127.6, 26.1]).scale(2250).translate([126, 562])
const path = geoPath(projection)
const insetPath = geoPath(insetProjection)
const graticule = path(geoGraticule().step([4, 4])())
const scaleWidth = 200 * projection.scale() / (6371 * Math.cos(37.6 * Math.PI / 180))
const aggregate = computed(() => aggregatePrefectures(props.events))
const activity = computed(() => props.selected
  ? Object.fromEntries(props.selected.observations.map(o => [o.prefecture, { intensity: o.intensity, count: 1 }]))
  : aggregate.value)
const points = computed(() => (props.selected ? [props.selected] : props.events).filter(event => event.latitude != null && event.longitude != null).map(event => {
  const coordinates = (event.latitude < 30 ? insetProjection : projection)([event.longitude, event.latitude])
  return { ...event, source: event, x: coordinates[0], y: coordinates[1] }
}))
function eventLabel(event) {
  return { name: event.location_ja || event.location, english: event.location_ja ? event.location : '', intensity: event.max_intensity, event, caption: 'Epicenter', timeLabel: 'Event time' }
}
const label = computed(() => {
  if (!hovered.value) return null
  if (hovered.value.type === 'event') {
    return eventLabel(hovered.value.event)
  }
  const name = hovered.value.name
  const observations = (props.selected ? [props.selected] : props.events).flatMap(event => {
    const observation = event.observations.find(row => row.prefecture === name)
    return observation ? [{ event, intensity: observation.intensity }] : []
  })
  const strongest = observations.reduce((best, row) => !best || row.intensity > best.intensity ||
    (row.intensity === best.intensity && new Date(row.event.occurred_at) > new Date(best.event.occurred_at)) ? row : best, null)
  return {
    name, english: prefectureNames[name], intensity: strongest?.intensity || 0, event: strongest?.event,
    caption: props.selected ? 'Event observation' : `${observations.length} recorded ${observations.length === 1 ? 'event' : 'events'}`,
    timeLabel: props.selected ? 'Event time' : 'Strongest event',
  }
})
const cards = computed(() => [
  ...(props.pinned ? [{ kind: 'pinned', label: eventLabel(props.pinned) }] : []),
  ...(label.value ? [{ kind: 'hover', label: label.value }] : []),
])
function setTooltip(element) {
  tooltip.value = element
}
function positionTooltip(clientX, clientY) {
  if (!viewport.value || !tooltip.value) return
  const bounds = viewport.value.getBoundingClientRect()
  const card = tooltip.value.getBoundingClientRect()
  const left = Math.max(12, Math.min(clientX - bounds.left + 18, bounds.width - card.width - 12))
  const top = Math.max(12, Math.min(clientY - bounds.top + 18, bounds.height - card.height - 12))
  tooltipPosition.value = { left: `${left}px`, top: `${top}px` }
}
async function showTooltip(value, event) {
  if (value.type === 'event' && String(value.event.id) === String(props.pinned?.id)) {
    hovered.value = null
    return
  }
  hovered.value = value
  const bounds = event.currentTarget.getBoundingClientRect()
  const x = event.type === 'focus' ? bounds.right : event.clientX
  const y = event.type === 'focus' ? bounds.top : event.clientY
  await nextTick()
  positionTooltip(x, y)
}
watch(() => props.events, () => { hovered.value = null })
watch(svg, (element, _previous, onCleanup) => {
  if (!element) return
  const observer = new ResizeObserver(([entry]) => {
    visibleBounds.value = mapViewportBounds(entry.contentRect.width, entry.contentRect.height)
  })
  observer.observe(element)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
const cities = [
  { name: 'SAPPORO', ja: '札幌', coordinate: [141.35, 43.06] },
  { name: 'SENDAI', ja: '仙台', coordinate: [140.87, 38.27] },
  { name: 'TOKYO', ja: '東京', coordinate: [139.69, 35.68] },
  { name: 'OSAKA', ja: '大阪', coordinate: [135.5, 34.69] },
  { name: 'FUKUOKA', ja: '福岡', coordinate: [130.4, 33.59] },
].map(city => ({ ...city, point: projection(city.coordinate) }))

async function loadMap() {
  mapLoading.value = true
  error.value = ''
  try {
    const response = await fetch('/data/japan.geojson')
    if (!response.ok) throw new Error(`Map request failed (${response.status})`)
    const data = await response.json()
    if (!Object.keys(prefectureNames).every(name => data.features.some(feature => feature.properties.N03_001 === name))) {
      throw new Error('Map geometry must include all 47 prefectures.')
    }
    // d3's spherical polygons require clockwise exterior rings.
    features.value = data.features.map(feature => ({
      ...feature,
      geometry: {
        ...feature.geometry,
        type: 'MultiPolygon',
        coordinates: (feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates)
          .map(polygon => polygon.map(ring => [...ring].reverse())),
      },
    }))
  } catch (cause) { error.value = cause.message }
  finally { mapLoading.value = false }
}
function displayedFeature(feature) {
  const isOkinawa = feature.properties.N03_001 === '沖縄県'
  const coordinates = feature.geometry.coordinates.filter(polygon => isOkinawa
    ? polygon[0][0][0] > 126 && polygon[0][0][0] < 129.5
    : polygon[0][0][1] > 30 && polygon[0][0][0] < 147)
  return { ...feature, geometry: { ...feature.geometry, coordinates } }
}
function featurePath(feature) {
  return (feature.properties.N03_001 === '沖縄県' ? insetPath : path)(displayedFeature(feature))
}
function focusEvent() {
  drag = null
  pointers.clear()
  hovered.value = null
  if (!props.focused) {
    resetMapView()
    return
  }
  const affected = new Set(props.focused.observations.map(observation => observation.prefecture))
  const bounds = features.value.filter(feature => affected.has(feature.properties.N03_001)).map(feature =>
    (feature.properties.N03_001 === '沖縄県' ? insetPath : path).bounds(displayedFeature(feature)))
    .filter(bound => bound.flat().every(Number.isFinite))
  if (!bounds.length && props.focused.latitude != null && props.focused.longitude != null) {
    const [x, y] = (props.focused.latitude < 30 ? insetProjection : projection)([props.focused.longitude, props.focused.latitude])
    bounds.push([[x - 60, y - 60], [x + 60, y + 60]])
  }
  const view = fitMapBounds(bounds)
  zoom.value = Math.max(1, view.zoom * .55)
  const ratio = zoom.value / view.zoom
  pan.value = { x: view.pan.x * ratio, y: view.pan.y * ratio }
}
watch([() => props.focused, features], focusEvent, { immediate: true })
function resetMapView() {
  zoom.value = overview.zoom
  pan.value = { ...overview.pan }
}
function changeZoom(delta) {
  const previous = zoom.value
  zoom.value = Math.max(1, Math.min(8, previous + delta))
  pan.value = zoom.value === 1 ? { x: 0, y: 0 }
    : { x: pan.value.x * zoom.value / previous, y: pan.value.y * zoom.value / previous }
}
function wheelZoom(event) {
  if (event.ctrlKey || event.metaKey || !event.deltaY ||
    (event.deltaY > 0 && zoom.value <= 1) || (event.deltaY < 0 && zoom.value >= 8)) return
  event.preventDefault()
  changeZoom(event.deltaY < 0 ? .3 : -.3)
}
function pointerDown(event) {
  if (!pointers.size) gestureMoved = false
  if (event.button !== 0 || event.pointerType !== 'touch' &&
    (zoom.value <= 1 || event.target.closest('[data-epicenter]'))) return
  pointers.set(event.pointerId, {
    ...mapPosition(event), clientX: event.clientX, clientY: event.clientY,
  })
  // Capture on the original target so an unmoved epicenter tap still clicks it.
  event.target.setPointerCapture(event.pointerId)
  if (pointers.size >= 2) { gestureMoved = true; hovered.value = null }
  startGesture()
}
function mapPosition(event) {
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(event.currentTarget.getScreenCTM().inverse())
  return { x: point.x, y: point.y }
}
function startGesture() {
  drag = pointers.size ? {
    points: [...pointers.values()].slice(0, 2).map(point => ({ x: point.x, y: point.y })),
    zoom: zoom.value, pan: { ...pan.value },
  } : null
}
function pointerMove(event) {
  if (hovered.value) positionTooltip(event.clientX, event.clientY)
  const pointer = pointers.get(event.pointerId)
  if (!pointer || !drag) return
  const position = mapPosition(event)
  pointer.x = position.x
  pointer.y = position.y
  if (Math.hypot(event.clientX - pointer.clientX, event.clientY - pointer.clientY) > 5) {
    gestureMoved = true
    hovered.value = null
  }
  const current = [...pointers.values()].slice(0, 2)
  if (current.length === 2) {
    const view = pinchMapView(drag, drag.points, current)
    zoom.value = view.zoom
    pan.value = view.pan
  } else if (zoom.value > 1 && gestureMoved) {
    pan.value = { x: drag.pan.x + current[0].x - drag.points[0].x, y: drag.pan.y + current[0].y - drag.points[0].y }
  }
}
function pointerEnd(event) {
  if (!pointers.delete(event.pointerId)) return
  if (event.type === 'pointercancel' || event.type === 'lostpointercapture') gestureMoved = true
  startGesture()
}
function selectEpicenter(point, event) {
  if (!gestureMoved || event.detail === 0) emit('select', point.source)
}
function invalidateSnapshot() {
  ++renderVersion
  renderedSnapshot.value = null
  // Vue patches attributes on the next tick; stale capture markers must disappear now.
  stage.value?.removeAttribute('data-event-id')
  stage.value?.removeAttribute('data-event-snapshot')
}
defineExpose({ invalidateSnapshot })
watch([() => props.snapshot, () => props.selected, () => props.events, () => props.loading, () => props.capture, features, error, mapLoading, visibleBounds], async () => {
  invalidateSnapshot()
  const version = renderVersion
  if (!props.capture || !props.snapshot || props.loading || mapLoading.value || error.value ||
    props.selected !== props.snapshot.event) return
  const json = JSON.stringify(props.snapshot)
  await nextTick()
  // Publish only after the updated map has had a chance to paint.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (version !== renderVersion || !stage.value || JSON.stringify(props.snapshot) !== json) return
    const paths = [...stage.value.querySelectorAll('path.prefecture')]
    const observed = new Set(props.selected.observations.map(observation => observation.prefecture))
    if (paths.length < 47 || paths.length !== features.value.length ||
      paths.some((element, index) => element.classList.contains('shaking') !== observed.has(features.value[index].properties.N03_001))) {
      error.value = 'The event map did not render all prefectures and observations. Retry the map before capturing.'
      return
    }
    renderedSnapshot.value = { id: props.selected.id, json }
  }))
}, { deep: true, flush: 'sync', immediate: true })
onMounted(loadMap)
onUnmounted(invalidateSnapshot)
</script>

<template>
  <div ref="stage" class="map-stage" :class="{ 'motion-off': !motion && !capture, 'is-previewing': selected, 'capture-mode': capture }"
    :data-event-id="renderedSnapshot?.id" :data-event-snapshot="renderedSnapshot?.json">
    <div ref="viewport" class="map-viewport">
    <div v-if="error" class="map-error" role="alert">{{ error }} <v-btn variant="text" @click="loadMap">Retry map</v-btn></div>
    <svg v-else ref="svg" viewBox="0 0 940 700" role="img" aria-label="Interactive map of Japan's 47 prefectures and earthquake epicenters"
      @wheel="wheelZoom" @pointerdown="pointerDown" @pointermove="pointerMove" @pointerleave="hovered = null" @keydown.esc="hovered = null" @pointerup="pointerEnd" @pointercancel="pointerEnd" @lostpointercapture="pointerEnd">
      <defs>
        <pattern id="ocean-dots" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".65" fill="#b9c9c7" opacity=".35" /></pattern>
        <filter id="halo" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="7" /></filter>
        <clipPath id="map-clip"><rect :x="visibleBounds.x" :y="visibleBounds.y" :width="visibleBounds.width" :height="visibleBounds.height" /></clipPath>
      </defs>
      <rect :x="visibleBounds.x" :y="visibleBounds.y" :width="visibleBounds.width" :height="visibleBounds.height" fill="url(#ocean-dots)" />
      <g class="map-rising-sun" clip-path="url(#map-clip)" aria-hidden="true" pointer-events="none" fill="#c84332" opacity=".09">
        <path v-for="ray in 16" :key="ray" d="M470 295L385-440H555Z"
          :transform="`rotate(${ray * 22.5} 470 295)`" opacity=".035" />
        <circle cx="470" cy="295" r="118" opacity=".1" />
      </g>
      <g clip-path="url(#map-clip)">
        <g :transform="`translate(${470 + pan.x}, ${350 + pan.y}) scale(${zoom}) translate(-470, -350)`">
          <path :d="graticule" fill="none" stroke="#a8bfbd" stroke-width=".7" stroke-dasharray="3 7" opacity=".28" />
          <text x="720" y="456" class="ocean-label" transform="rotate(-63 720 456)">PACIFIC OCEAN</text>
          <text x="217" y="230" class="ocean-label" transform="rotate(-48 217 230)">SEA OF JAPAN</text>
          <g v-for="feature in features" :key="feature.properties.N03_001">
            <path v-if="activity[feature.properties.N03_001]" :d="featurePath(feature)"
              :fill="intensityColor(activity[feature.properties.N03_001].intensity)" class="prefecture-halo" filter="url(#halo)" />
            <path :d="featurePath(feature)" class="prefecture"
              :class="{ shaking: activity[feature.properties.N03_001], 'is-active': activity[feature.properties.N03_001] }"
              :style="{ '--shake': `${.35 + (activity[feature.properties.N03_001]?.intensity || 0) * .55}px`, '--speed': `${.31 - (activity[feature.properties.N03_001]?.intensity || 0) * .02}s` }"
              :fill="activity[feature.properties.N03_001] ? intensityColor(activity[feature.properties.N03_001].intensity) : '#dedfd2'"
              :aria-label="`${feature.properties.N03_001} · Maximum JMA intensity ${labels[activity[feature.properties.N03_001]?.intensity || 0]}`"
              :aria-describedby="hovered?.name === feature.properties.N03_001 ? 'map-tooltip' : undefined"
              @mouseenter="showTooltip({ type: 'prefecture', name: feature.properties.N03_001 }, $event)" @mouseleave="hovered = null" />
          </g>
          <path d="M50 489H191L225 524V637H50Z" fill="none" stroke="#98aaa5" stroke-dasharray="4 5" opacity=".55" />
          <text x="65" y="511" class="inset-label">OKINAWA / 沖縄</text>
          <g v-for="city in cities" :key="city.name" class="city" :transform="`translate(${city.point})`" pointer-events="none">
            <circle r="2.7" fill="#424d47" stroke="#fcfbf7" stroke-width="1" />
            <text x="9" y="-3" class="city-ja">{{ city.ja }}</text>
            <text x="9" y="10" class="city-en">{{ city.name }}</text>
          </g>
          <g v-for="(point, index) in points" :key="point.id" :transform="`translate(${point.x}, ${point.y})`"
            class="epicenter" :class="{ 'selected-epicenter': selected }" :style="{ '--epicenter-color': intensityColor(point.max_intensity), '--delay': `${index * -.29}s` }"
            data-epicenter tabindex="0" role="button" :aria-label="`${point.location}, magnitude ${point.magnitude ?? 'unknown'}. Preview shaking`"
            :aria-describedby="String(pinned?.id) === String(point.id) ? 'map-selected-details' : hovered?.event?.id === point.id ? 'map-tooltip' : undefined"
            @mouseenter="showTooltip({ type: 'event', event: point }, $event)" @mouseleave="hovered = null"
            @focus="showTooltip({ type: 'event', event: point }, $event)" @blur="hovered = null"
            @click="selectEpicenter(point, $event)" @keydown.enter.prevent="emit('select', point.source)" @keydown.space.prevent="emit('select', point.source)">
            <circle class="epicenter-target" r="10" fill="transparent" />
            <circle class="pulse-ring" :r="selected ? 22 : 12" />
            <circle class="pulse-ring second" :r="selected ? 22 : 12" />
            <circle class="epicenter-core" :r="selected ? 5 : 3.5" />
          </g>
        </g>
      </g>
      <g transform="translate(875 45)" class="compass"><path d="M0 26V0M-5 9L0 0 5 9" fill="none" stroke="#586b65" stroke-width="1.3"/><text x="0" y="-10" text-anchor="middle">N</text></g>
      <g transform="translate(756 658)" class="scale"><path :d="`M0-5V0H${scaleWidth}V-5M${scaleWidth / 2} 0V-4`" fill="none" stroke="#74847d"/><text x="0" y="15">0</text><text :x="scaleWidth" y="15" text-anchor="end">~{{ Math.round(200 / zoom) }} km</text></g>
    </svg>
    <div class="map-coordinate">日本列島 <span>36° N &nbsp; 138° E</span></div>
    <div class="map-zoom">
      <v-btn size="small" variant="text" aria-label="Zoom in" :disabled="zoom >= 8" @click="changeZoom(.3)">+</v-btn>
      <v-btn size="small" variant="text" aria-label="Zoom out" :disabled="zoom <= 1" @click="changeZoom(-.3)">−</v-btn>
      <v-btn size="small" variant="text" aria-label="Reset map view" @click="resetMapView">⌖</v-btn>
    </div>
    <div v-if="selected" class="preview-notice"><span class="live-dot" /> Event preview · intensity-proportional shaking</div>
    </div>
    <div v-for="card in cards" :id="card.kind === 'pinned' ? 'map-selected-details' : 'map-tooltip'" :key="card.kind"
      :ref="card.kind === 'hover' ? setTooltip : undefined" class="map-tooltip" :class="{ 'pinned-details': card.kind === 'pinned' }"
      :role="card.kind === 'pinned' ? 'region' : 'tooltip'" :aria-label="card.kind === 'pinned' ? 'Selected earthquake details' : undefined"
      :style="{ ...(card.kind === 'hover' ? tooltipPosition : {}), '--tooltip-accent': intensityColor(card.label.intensity) }">
      <div class="tooltip-caption"><i />{{ card.label.caption }}</div>
      <div class="tooltip-heading"><div><strong>{{ card.label.name }}</strong><span>{{ card.label.english }}</span></div><div class="tooltip-intensity"><span>JMA</span><b>{{ labels[card.label.intensity] }}</b></div></div>
      <template v-if="card.label.event">
        <div class="tooltip-event"><span>{{ card.label.timeLabel }}</span><time :datetime="card.label.event.occurred_at">{{ eventDateFormatter.format(new Date(card.label.event.occurred_at)) }}<strong>{{ timeFormatter.format(new Date(card.label.event.occurred_at)) }} <small>JST</small></strong></time></div>
        <div class="tooltip-footer"><span>M{{ card.label.event.magnitude == null ? '—' : card.label.event.magnitude.toFixed(1) }} <template v-if="card.label.event.depth_km != null"><i /> {{ card.label.event.depth_km }} km deep</template></span><span>{{ card.label.event.location }}</span></div>
      </template>

      <p v-else class="tooltip-empty">{{ selected ? 'No observation for this event.' : 'No observations in this time window.' }}</p>
    </div>
  </div>
</template>

<style scoped>
.map-viewport{position:relative;display:flex;align-items:center;align-self:stretch;flex:1;min-width:0}
.map-viewport>svg{display:block;width:100%;max-height:637px;touch-action:none}
.pinned-details{top:12px;right:12px}
@media(min-width:741px){.map-viewport>svg{max-height:min(100%,637px)}}
@media(max-width:740px){
  .map-stage{flex-direction:column;align-items:stretch}
  .map-viewport{flex:none;min-height:300px}
  .map-viewport>svg{max-height:540px}
  .pinned-details{position:relative;top:auto;right:auto;width:auto;max-width:none;margin:0 12px 12px}
}
.capture-mode .shaking{animation:shake var(--speed) ease-in-out infinite alternate!important}
.capture-mode .prefecture-halo{animation:breathe 3s ease-in-out infinite!important}
.capture-mode .pulse-ring{animation:pulse 3.4s ease-out infinite!important;animation-delay:var(--delay)!important}
.capture-mode .pulse-ring.second{animation-delay:calc(var(--delay) - 1.7s)!important}
</style>
