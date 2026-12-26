const measurementId = import.meta.env?.VITE_GA_MEASUREMENT_ID || 'G-BJH49GTHLK'
const consentKey = 'yure-analytics-consent'
const consentLifetime = 180 * 86400000
let accepted = false
let initialized = false
let previousPage = ''
let scriptError = ''

export function readAnalyticsConsent() {
  const stored = window.localStorage.getItem(consentKey)
  if (!stored) return null
  const preference = JSON.parse(stored)
  if (!['accepted', 'rejected'].includes(preference.choice) || !Number.isFinite(preference.expiresAt)) {
    throw new Error('The saved cookie preference is invalid. Please choose again.')
  }
  return preference.expiresAt > Date.now() ? preference.choice : null
}

function gtag() {
  window.dataLayer.push(arguments)
}

export function trackAnalyticsPage() {
  if (!accepted || !initialized) return
  const page = window.location.origin + window.location.pathname
  if (page === previousPage) return
  gtag('event', 'page_view', {
    send_to: measurementId,
    page_location: page,
    page_title: document.title,
    page_referrer: previousPage,
  })
  previousPage = page
}

export function applyAnalyticsConsent(choice, onError) {
  if (!['accepted', 'rejected'].includes(choice)) throw new Error('Invalid analytics consent choice.')
  accepted = choice === 'accepted'
  window[`ga-disable-${measurementId}`] = !accepted
  if (!accepted) {
    if (initialized) gtag('consent', 'update', { analytics_storage: 'denied' })
    previousPage = ''
    for (const cookie of document.cookie.split(';')) {
      const name = cookie.trim().split('=')[0]
      if (name === '_ga' || name === `_ga_${measurementId.slice(2).replaceAll('-', '_')}`) {
        document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`
      }
    }
    return
  }
  if (!initialized) {
    if (!/^G-[A-Z0-9]+$/.test(measurementId)) throw new Error('The Google Analytics Measurement ID is invalid.')
    window.dataLayer = window.dataLayer || []
    window.gtag = gtag
    gtag('consent', 'default', {
      analytics_storage: 'denied', ad_storage: 'denied',
      ad_user_data: 'denied', ad_personalization: 'denied',
    })
    gtag('consent', 'update', { analytics_storage: 'granted' })
    gtag('js', new Date())
    gtag('config', measurementId, {
      send_page_view: false, cookie_domain: 'none',
      allow_google_signals: false, allow_ad_personalization_signals: false,
      page_location: window.location.origin + window.location.pathname,
      page_referrer: '',
    })
    const script = document.createElement('script')
    script.async = true
    script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`
    script.onerror = () => {
      scriptError = 'Google Analytics could not load. Your consent choice is still saved; reload to retry.'
      if (accepted) onError(scriptError)
    }
    document.head.append(script)
    initialized = true
  } else {
    gtag('consent', 'update', { analytics_storage: 'granted' })
    if (scriptError) onError(scriptError)
  }
  trackAnalyticsPage()
}

export function saveAnalyticsConsent(choice) {
  if (!['accepted', 'rejected'].includes(choice)) throw new Error('Invalid analytics consent choice.')
  window.localStorage.setItem(consentKey, JSON.stringify({ choice, expiresAt: Date.now() + consentLifetime }))
}
