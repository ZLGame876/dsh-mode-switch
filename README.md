# Session mode switch

Adds a **Mode** selector to the composer tool row of a started DSH session.

- The selector appears only once the session's Agent mode is locked (after the first turn starts).
- Changing it calls the host's `agentPresets.recompose()` and appends an `agent-preset/selected` event to the session log, so the current session continues under the new mode from the next turn.
- Switching is refused while a turn is running; wait for the turn to end and choose again.
- Modes list comes from the live Agent preset registry (Standard, Chat, PTC, Minimal, Creator, custom presets).
- This intentionally bypasses DSH's own `agentPresetSelectable` lock; the earlier history remains in the session, while prompt sections and tool set follow the new mode for subsequent turns.
