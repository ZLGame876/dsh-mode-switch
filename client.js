/**
 * Client half of the session mode switch plugin.
 *
 * Adds a compact mode selector to the composer tool row for sessions whose
 * Agent preset is already locked after their first turn. A selection posts to
 * the host half, which recomposes the live Agent and logs the change.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-mode-switch',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect } = React

    const NS = 'modeSwitch'
    const API = '/api/mode-switch'

    const zh = {
      label: '模式',
      loading: '读取模式…',
      switching: '切换中…',
      hint: '切换本会话的 Agent 模式（从下一回合起生效；仅空闲时可用）',
      failed: '切换失败：{message}',
    }
    const en = {
      label: 'Mode',
      loading: 'Loading modes…',
      switching: 'Switching…',
      hint: 'Switch this session\'s Agent mode (takes effect from the next turn; idle sessions only)',
      failed: 'Switch failed: {message}',
    }

    const wrapStyle = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      minWidth: 0,
      maxWidth: '100%',
      fontSize: '12px',
      color: 'var(--dsw-alias-label-secondary)',
    }
    const labelStyle = { flex: '0 0 auto', whiteSpace: 'nowrap' }
    const selectStyle = {
      height: '24px',
      maxWidth: '160px',
      padding: '0 6px',
      borderRadius: '6px',
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-primary)',
      fontSize: '12px',
      fontFamily: 'inherit',
      cursor: 'pointer',
    }
    const errorStyle = {
      color: 'var(--dsw-alias-state-error-primary)',
      fontSize: '11px',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      maxWidth: '260px',
    }

    function ModeSwitch(props) {
      const { sessionId, useSessions, t } = props

      const locked = useSessions((sessions) => {
        const values = sessions.byId[sessionId]?.projectionValues
        return values?.agentPresetSelectable === false
      })
      const projected = useSessions((sessions) => {
        const value = sessions.byId[sessionId]?.projectionValues?.agentPreset
        return typeof value === 'string' ? value : ''
      })

      const [state, setState] = useState({
        loading: false,
        busy: false,
        pending: '',
        presets: [],
        current: '',
        error: '',
      })

      useEffect(() => {
        if (!locked || !sessionId) return undefined
        let alive = true
        setState((prev) => ({ ...prev, loading: true, error: '' }))
        fetch(API + '/state?session=' + encodeURIComponent(sessionId), { cache: 'no-store' })
          .then((res) => res.json())
          .then((data) => {
            if (!alive) return
            if (!data || data.ok !== true) throw new Error((data && data.error) || 'invalid response')
            setState((prev) => ({
              ...prev,
              loading: false,
              presets: Array.isArray(data.presets) ? data.presets : [],
              current: typeof data.current === 'string' ? data.current : '',
              error: data.live === false ? t('failed', { message: '当前会话未激活' }) : '',
            }))
          })
          .catch((error) => {
            if (!alive) return
            setState((prev) => ({
              ...prev,
              loading: false,
              error: t('failed', { message: String(error && error.message ? error.message : error) }),
            }))
          })
        return () => { alive = false }
      }, [locked, sessionId, t])

      if (!locked || !sessionId) return null

      const currentValue = state.busy && state.pending ? state.pending : (projected || state.current || '')
      const options = state.presets.slice()
      if (currentValue && !options.some((o) => o.id === currentValue)) {
        options.unshift({ id: currentValue, name: currentValue, broken: null })
      }

      const onChange = async (event) => {
        const target = event.target.value
        if (!target || state.busy || target === currentValue) return
        setState((prev) => ({ ...prev, busy: true, pending: target, error: '' }))
        try {
          const res = await fetch(API + '/switch', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, preset: target }),
          })
          const data = await res.json().catch(() => ({ ok: false, error: 'invalid response' }))
          if (!res.ok || !data || data.ok !== true) throw new Error((data && data.error) || ('HTTP ' + res.status))
          setState((prev) => ({
            ...prev,
            busy: false,
            pending: '',
            current: typeof data.preset === 'string' ? data.preset : target,
            error: '',
          }))
        } catch (error) {
          setState((prev) => ({
            ...prev,
            busy: false,
            pending: '',
            error: t('failed', { message: String(error && error.message ? error.message : error) }),
          }))
        }
      }

      return h('span', { style: wrapStyle, title: t('hint') },
        h('span', { style: labelStyle }, t('label')),
        options.length > 0
          ? h('select', {
              style: selectStyle,
              'aria-label': t('hint'),
              value: currentValue,
              disabled: state.busy,
              onChange,
            }, options.map((option) => h('option', {
              key: option.id,
              value: option.id,
              disabled: !!option.broken,
              title: option.description || undefined,
            }, option.name || option.id)))
          : h('span', { style: labelStyle }, state.loading ? t('loading') : t('switching')),
        state.error ? h('span', { style: errorStyle, title: state.error }, state.error) : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, {
          zh,
          en,
          ja: en,
          es: en,
          fr: en,
          de: en,
          ru: en,
          pt: en,
        }), 'dsh-mode-switch: locale')
        ctx.effect(() => ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'mode-switch',
          order: 10,
          locale: NS,
        }, ModeSwitch)), 'dsh-mode-switch: composer selector')
      },
    }
  },
})
