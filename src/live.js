export function createEarthquakeTracker() {
  let seen = new Set()
  return {
    reset(events) {
      seen = new Set(events.map(event => String(event.id)))
    },
    update(events) {
      const added = []
      for (const event of events) {
        const id = String(event.id)
        if (!seen.has(id)) added.push(event)
        seen.add(id)
      }
      return added
    },
  }
}
