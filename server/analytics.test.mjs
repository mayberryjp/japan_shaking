import { test } from 'node:test'
import assert from 'node:assert/strict'

test('analytics requires consent, tracks URL changes once, and stops after rejection', async t => {
  const storage = new Map()
  const scripts = []
  let cookies = '_ga=client; _ga_BJH49GTHLK=session; unrelated=value'
  const deleted = []
  globalThis.window = {
    location: { origin: 'https://example.test', pathname: '/123', search: '?private=value', hash: '#private' },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
  }
  globalThis.document = {
    title: 'YURE',
    createElement: () => ({}),
    head: { append: script => scripts.push(script) },
    get cookie() { return cookies },
    set cookie(value) { deleted.push(value); cookies = cookies.split(';').filter(cookie => !cookie.trim().startsWith(value.split('=')[0] + '=')).join(';') },
  }
  t.after(() => { delete globalThis.window; delete globalThis.document })
  const analytics = await import('../src/analytics.js')
  assert.equal(analytics.readAnalyticsConsent(), null)
  analytics.trackAnalyticsPage()
  analytics.applyAnalyticsConsent('rejected', assert.fail)
  assert.equal(scripts.length, 0)
  assert.equal(window.dataLayer, undefined)
  assert.ok(deleted.some(cookie => cookie.startsWith('_ga=')))
  assert.ok(deleted.some(cookie => cookie.startsWith('_ga_BJH49GTHLK=')))
  assert.equal(cookies, ' unrelated=value')

  let loadingError = ''
  analytics.applyAnalyticsConsent('accepted', message => { loadingError = message })
  analytics.saveAnalyticsConsent('accepted')
  assert.equal(analytics.readAnalyticsConsent(), 'accepted')
  assert.equal(scripts.length, 1)
  assert.equal(scripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-BJH49GTHLK')
  const entries = () => window.dataLayer.map(args => [...args])
  assert.deepEqual(entries()[0], ['consent', 'default', {
    analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
  }])
  assert.equal(entries().find(entry => entry[0] === 'config')[2].send_page_view, false)
  const views = () => entries().filter(entry => entry[0] === 'event')
  assert.equal(views().length, 1)
  assert.equal(views()[0][2].page_location, 'https://example.test/123')
  analytics.trackAnalyticsPage()
  assert.equal(views().length, 1)
  window.location.pathname = '/456'
  analytics.trackAnalyticsPage()
  assert.equal(views().length, 2)
  assert.equal(views()[1][2].page_referrer, 'https://example.test/123')
  analytics.applyAnalyticsConsent('rejected', assert.fail)
  analytics.saveAnalyticsConsent('rejected')
  window.location.pathname = '/'
  analytics.trackAnalyticsPage()
  assert.equal(views().length, 2)
  assert.equal(window['ga-disable-G-BJH49GTHLK'], true)
  assert.equal(analytics.readAnalyticsConsent(), 'rejected')
  assert.equal(scripts.length, 1)

  analytics.applyAnalyticsConsent('accepted', message => { loadingError = message })
  scripts[0].onerror()
  assert.match(loadingError, /could not load/)
  loadingError = ''
  analytics.applyAnalyticsConsent('accepted', message => { loadingError = message })
  assert.match(loadingError, /reload to retry/)
  analytics.applyAnalyticsConsent('rejected', assert.fail)
  loadingError = ''
  scripts[0].onerror()
  assert.equal(loadingError, '')
})

test('expired, invalid and unavailable consent storage do not silently grant consent', async t => {
  let stored = JSON.stringify({ choice: 'accepted', expiresAt: Date.now() - 1000 })
  globalThis.window = { localStorage: {
    getItem: () => stored,
    setItem: () => { throw new Error('Storage blocked') },
  } }
  t.after(() => { delete globalThis.window })
  const analytics = await import('../src/analytics.js')
  assert.equal(analytics.readAnalyticsConsent(), null)
  stored = JSON.stringify({ choice: 'invalid', expiresAt: Date.now() + 1000 })
  assert.throws(analytics.readAnalyticsConsent, /invalid/)
  stored = 'not json'
  assert.throws(analytics.readAnalyticsConsent, SyntaxError)
  assert.throws(() => analytics.saveAnalyticsConsent('rejected'), /Storage blocked/)
})
