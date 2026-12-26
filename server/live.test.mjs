import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEarthquakeTracker } from '../src/live.js'

test('live tracker detects only newly seen IDs after its baseline', () => {
  const tracker = createEarthquakeTracker()
  tracker.reset([{ id: '1' }, { id: '2' }])
  assert.deepEqual(tracker.update([{ id: '2', magnitude: 5 }, { id: '1' }]), [])
  const added = [{ id: '4' }, { id: '3' }]
  assert.deepEqual(tracker.update([...added, { id: '2' }]), added)
  assert.deepEqual(tracker.update([{ id: '1' }, ...added]), [])
  tracker.reset([{ id: '1' }, { id: '3' }])
  assert.deepEqual(tracker.update([{ id: '3' }, { id: '1' }]), [])
})
