<script setup>
import { onMounted, ref } from 'vue'
import { applyAnalyticsConsent, readAnalyticsConsent, saveAnalyticsConsent } from '../analytics'

const settings = defineModel({ type: Boolean, default: false })
const choice = ref(null)
const error = ref('')
const ready = ref(false)
function reportError(message) { error.value = message }
function choose(value) {
  error.value = ''
  try {
    applyAnalyticsConsent(value, reportError)
    choice.value = value
    saveAnalyticsConsent(value)
    settings.value = false
  } catch (cause) {
    error.value = `${cause.message} Your preference could not be saved. Please try again.`
  }
}
onMounted(() => {
  try {
    choice.value = readAnalyticsConsent()
    applyAnalyticsConsent(choice.value || 'rejected', reportError)
  } catch (cause) {
    error.value = `${cause.message} Analytics remains off until you accept.`
  }
  ready.value = true
})
</script>

<template>
  <section v-if="ready && (!choice || settings || error)" class="cookie-banner" aria-labelledby="cookie-title">
    <button class="cookie-close" aria-label="Close and reject analytics" @click="choose('rejected')">&times;</button>
    <div class="cookie-copy">
      <h2 id="cookie-title">Analytics cookies</h2>
      <p>With your permission, YURE uses Google Analytics to measure visits and page views. Google receives usage data and stores analytics cookies in your browser. Analytics stays off unless you accept; the atlas works either way.</p>
      <p>Affiliate images are loaded from Rakuten independently of this analytics choice. Affiliate links may earn YURE a commission.</p>
      <p>We remember your choice on this device for 180 days using local storage. Change it anytime through Cookie settings in the footer.
        <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noopener noreferrer">How Google uses this data</a>
      </p>
      <p v-if="choice">Current preference: analytics {{ choice === 'accepted' ? 'accepted' : 'rejected' }}.</p>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <div class="cookie-actions">
      <v-btn variant="outlined" color="primary" @click="choose('rejected')">Reject analytics</v-btn>
      <v-btn variant="outlined" color="primary" @click="choose('accepted')">Accept analytics</v-btn>
    </div>
  </section>
</template>

<style scoped>
.cookie-banner{position:fixed;z-index:10;bottom:16px;left:16px;right:16px;max-width:960px;margin:auto;padding:52px 20px 20px;background:#fcfbf7;border:1px solid #d1d6ca;border-radius:7px;box-shadow:0 4px 24px #2c342e26;display:flex;align-items:center;gap:24px;max-height:calc(100dvh - 32px);overflow:auto}
.cookie-close{position:absolute;top:4px;right:4px;width:44px;height:44px;font-size:26px;line-height:1;color:#59644f;border-radius:4px}
.cookie-close:hover{background:#f0f1e7}
.cookie-copy{flex:1;min-width:0;color:#455442}
.cookie-copy h2{font-size:16px;color:#2c342e;margin-bottom:8px}
.cookie-copy p{font-size:14px;line-height:1.7;margin-top:6px}
.cookie-copy [role=alert]{color:#9c3d2d}
.cookie-actions{display:flex;flex-direction:column;gap:10px}
.cookie-actions .v-btn{text-transform:none;letter-spacing:0}
@media(max-width:740px){.cookie-banner{align-items:stretch;flex-direction:column;gap:16px;padding:52px 16px 16px}.cookie-actions{flex-direction:row;flex-wrap:wrap}.cookie-actions .v-btn{flex:1}}
</style>
