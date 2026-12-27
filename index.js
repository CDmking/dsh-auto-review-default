/**
 * Defaults brand-new top-level user sessions to DSH's official Auto review
 * preset. The official permission service and Auto review integration keep
 * ownership of the preset, its admission, and the actual review policy.
 */

export const name = 'auto-review-default'

export const inject = ['permissionPresets']

const AUTO_PRESET = 'auto'

/**
 * A fresh top-level user session starts without inherited history and without
 * fork, side, subagent, or seed metadata. Delegation depth is absent or zero
 * for a top-level session; subagents use a positive depth. The official
 * permission service has already pinned its initial preset by the time an
 * ordinary creation listener runs: that service registers its own
 * `agent/created` listener with `prepend`.
 */
function isFreshTopLevelUserSession(agent, source) {
  if (source !== 'startup') return false
  const session = agent?.session
  const header = session?.header
  if (session === undefined || header === undefined) return false
  return header.isSeeded === false
    && header.parentSession === undefined
    && header.origin === undefined
    && (header.delegationDepth ?? 0) === 0
    && session.inheritedEventCount === 0
}

/** Diagnostics must not turn a missed default into a failed session creation. */
function warn(ctx, message) {
  try {
    ctx.logger.warn(`auto-review-default: ${message}`)
  } catch {
    // The host logger itself is unavailable; the plugin still must not block creation.
  }
}

export function apply(ctx) {
  // Capture the service required by the plugin's injection while this context is live.
  const permissionPresets = ctx.permissionPresets

  ctx.on('agent/created', ({ agent, source }) => {
    if (!isFreshTopLevelUserSession(agent, source)) return
    const { session } = agent

    try {
      // Another creation hook may already have selected Auto. Never touch a later switch.
      if (permissionPresets.current(session) === AUTO_PRESET) return

      // Public preset write path: appends the real permission/preset event and
      // applies the official sandbox/approval knobs after Auto's admission check.
      permissionPresets.set(session, AUTO_PRESET)

      const selected = permissionPresets.current(session)
      if (selected !== AUTO_PRESET) {
        warn(
          ctx,
          `Auto review was not confirmed for session "${session.id}"; the current preset is "${selected}". `
          + 'Check that the official Auto review integration is enabled.',
        )
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      warn(
        ctx,
        `session "${session.id}" could not be switched to Auto review: ${detail}. `
        + 'Check that the official Auto review integration is enabled.',
      )
    }
  })
}
