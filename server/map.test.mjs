import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createServer } from 'vite'

test('pinned earthquake details are visible without hover', async t => {
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom' })
  t.after(() => vite.close())
  const { default: JapanMap } = await vite.ssrLoadModule('/src/components/JapanMap.vue')
  const event = {
    id: '20261228000300', location: 'Ibaraki', location_ja: '', occurred_at: '2026-12-27T15:03:00Z',
    latitude: null, longitude: null, magnitude: 3.8, depth_km: null, max_intensity: 3, observations: [],
  }
  const render = pinned => {
    const app = createSSRApp(JapanMap, { events: [event], selected: pinned, focused: pinned, pinned })
    app.component('v-btn', { render: () => null })
    return renderToString(app)
  }
  const html = await render(event)
  assert.match(html, /id="map-selected-details"/)
  assert.match(html, /Selected earthquake details/)
  assert.match(html, /Ibaraki/)
  assert.match(html, /M3\.8/)
  assert.doesNotMatch(await render(null), /id="map-selected-details"/)
})

test('pinned events keep the full map visible while live events still zoom', async t => {
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom' })
  t.after(() => vite.close())
  const { default: JapanMap } = await vite.ssrLoadModule('/src/components/JapanMap.vue')
  const event = {
    id: '20261228000300', location: 'Ibaraki', location_ja: '', occurred_at: '2026-12-27T15:03:00Z',
    latitude: 36.3, longitude: 141.1, magnitude: 3.8, depth_km: null, max_intensity: 3, observations: [],
  }
  const render = pinned => {
    const app = createSSRApp(JapanMap, { events: [event], selected: event, focused: event, pinned })
    app.component('v-btn', { render: () => null })
    return renderToString(app)
  }
  const overview = /transform="translate\(470, 350\) scale\(1\) translate\(-470, -350\)"/
  assert.match(await render(event), overview)
  assert.doesNotMatch(await render(null), overview)
})
