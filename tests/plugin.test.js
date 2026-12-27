import assert from 'node:assert/strict'
import test from 'node:test'

import { apply, inject, name } from '../index.js'

const AUTO = 'auto'
const DEFAULT_PRESET = 'workspace-write'

function session(id = 'session-new', { header = {}, inheritedEventCount = 0 } = {}) {
  return {
    id,
    header: {
      version: 1,
      id,
      createdAt: 0,
      isSeeded: false,
      ...header,
    },
    inheritedEventCount,
  }
}

function harness(options = {}) {
  const listeners = new Map()
  const registeredEvents = []
  const warnings = []
  const selections = []
  const currentPresets = new Map()

  const ctx = {
    logger: options.throwingLogger
      ? { warn() { throw new Error('logger unavailable') } }
      : { warn(message) { warnings.push(message) } },
    permissionPresets: {
      current(subject) {
        if (options.currentError) throw options.currentError
        return currentPresets.get(subject) ?? options.initialPreset ?? DEFAULT_PRESET
      },
      set(subject, preset) {
        selections.push({ session: subject, preset })
        if (options.setError) throw options.setError
        if (options.onSet) {
          options.onSet(subject, preset, currentPresets)
          return
        }
        currentPresets.set(subject, preset)
      },
    },
    on(event, listener) {
      registeredEvents.push(event)
      listeners.set(event, listener)
      return () => listeners.delete(event)
    },
  }

  apply(ctx)

  return {
    currentPresets,
    listeners,
    registeredEvents,
    selections,
    warnings,
    create(payload) {
      const listener = listeners.get('agent/created')
      assert.equal(typeof listener, 'function', 'plugin must listen for agent/created')
      return listener(payload)
    },
    dispatch(event, payload) {
      return listeners.get(event)?.(payload)
    },
  }
}

test('exports a host plugin that injects the official permission preset service', () => {
  assert.equal(name, 'auto-review-default')
  assert.deepEqual(inject, ['permissionPresets'])
})

test('selects Auto once for a fresh top-level user session', () => {
  const subject = session('session-fresh')
  const h = harness()

  h.create({ agent: { session: subject }, source: 'startup' })

  assert.deepEqual(h.selections, [{ session: subject, preset: AUTO }])
  assert.equal(h.currentPresets.get(subject), AUTO)
  assert.deepEqual(h.warnings, [])
  assert.deepEqual(h.registeredEvents, ['agent/created'])
  assert.equal(typeof h.listeners.get('agent/created'), 'function')
})

test('accepts explicit zero delegation depth on a fresh top-level session', () => {
  const subject = session('session-zero-depth', { header: { delegationDepth: 0 } })
  const h = harness()

  h.create({ agent: { session: subject }, source: 'startup' })

  assert.deepEqual(h.selections, [{ session: subject, preset: AUTO }])
  assert.equal(h.currentPresets.get(subject), AUTO)
  assert.deepEqual(h.warnings, [])
})

const skippedLifecycles = [
  ['an ordinary resume', 'resume', {}],
  ['a clear lifecycle', 'clear', {}],
  ['a compaction lifecycle', 'compact', {}],
  ['a seeded or imported session', 'startup', { header: { isSeeded: true } }],
  ['a forked session', 'startup', { header: { parentSession: 'session-parent', origin: 'rewind' } }],
  ['a side conversation', 'startup', { header: { parentSession: 'session-parent', origin: 'side' } }],
  ['a subagent', 'startup', { header: { parentSession: 'session-parent', origin: 'subagent', delegationDepth: 1 } }],
  ['a delegated session without an origin', 'startup', { header: { delegationDepth: 1 } }],
  ['a session with a parent only', 'startup', { header: { parentSession: 'session-parent' } }],
  ['a session with inherited history', 'startup', { inheritedEventCount: 1 }],
  ['a session without explicit fresh seed metadata', 'startup', { header: { isSeeded: undefined } }],
]

for (const [label, source, overrides] of skippedLifecycles) {
  test(`does not touch ${label}`, () => {
    const h = harness()

    h.create({ agent: { session: session('session-skip', overrides) }, source })

    assert.deepEqual(h.selections, [])
    assert.deepEqual(h.warnings, [])
  })
}

test('does not touch an existing Auto selection', () => {
  const h = harness({ initialPreset: AUTO })

  h.create({ agent: { session: session() }, source: 'startup' })

  assert.deepEqual(h.selections, [])
  assert.deepEqual(h.warnings, [])
})

test('does not overwrite a later manual switch or an older session', () => {
  const first = session('session-first')
  const second = session('session-second')
  const h = harness()

  h.create({ agent: { session: first }, source: 'startup' })
  assert.equal(h.currentPresets.get(first), AUTO)

  // Simulate the user switching the first session after creation.
  h.currentPresets.set(first, DEFAULT_PRESET)
  h.dispatch('session/event', { session: first })
  h.dispatch('permission-presets/catalog-changed')
  assert.equal(h.currentPresets.get(first), DEFAULT_PRESET)

  h.create({ agent: { session: second }, source: 'startup' })
  assert.equal(h.currentPresets.get(first), DEFAULT_PRESET)
  assert.equal(h.currentPresets.get(second), AUTO)
  assert.deepEqual(h.selections.map(selection => selection.session.id), ['session-first', 'session-second'])
  assert.deepEqual(h.registeredEvents, ['agent/created'])
})

test('fails safely and warns when the official Auto preset is unavailable', () => {
  const subject = session('session-no-auto')
  const h = harness({
    setError: new Error('permission: unknown preset "auto" (known: workspace-write, danger-full-access)'),
  })

  assert.doesNotThrow(() => h.create({ agent: { session: subject }, source: 'startup' }))

  assert.deepEqual(h.selections, [{ session: subject, preset: AUTO }])
  assert.equal(h.currentPresets.get(subject), undefined, 'must not simulate Auto after a failed switch')
  assert.equal(h.warnings.length, 1)
  assert.match(h.warnings[0], /^auto-review-default: session "session-no-auto" could not be switched to Auto review/)
  assert.match(h.warnings[0], /unknown preset "auto"/)
  assert.match(h.warnings[0], /official Auto review integration/)
})

test('fails safely and warns when Auto admission rejects the switch', () => {
  const h = harness({ setError: new Error('auto-review: integration is closing') })

  assert.doesNotThrow(() => h.create({ agent: { session: session() }, source: 'startup' }))

  assert.equal(h.warnings.length, 1)
  assert.match(h.warnings[0], /integration is closing/)
})

test('warns when the write returns without leaving Auto effective', () => {
  const h = harness({ onSet() { /* stays workspace-write */ } })

  assert.doesNotThrow(() => h.create({ agent: { session: session('session-ineffective') }, source: 'startup' }))

  assert.equal(h.warnings.length, 1)
  assert.match(h.warnings[0], /Auto review was not confirmed for session "session-ineffective"/)
  assert.match(h.warnings[0], /current preset is "workspace-write"/)
})

test('warns and skips the write when the initial preset cannot be read', () => {
  const h = harness({ currentError: new Error('permission: presets are not ready') })

  assert.doesNotThrow(() => h.create({ agent: { session: session() }, source: 'startup' }))

  assert.deepEqual(h.selections, [])
  assert.equal(h.warnings.length, 1)
  assert.match(h.warnings[0], /presets are not ready/)
})

test('logging failures never block session creation', () => {
  const h = harness({ throwingLogger: true, setError: new Error('Auto unavailable') })

  assert.doesNotThrow(() => h.create({ agent: { session: session() }, source: 'startup' }))
})
