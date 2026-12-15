import { useEffect, useState } from 'react'
import { DateTime } from 'luxon'
import { clearWinterCache, loadWinter, winterCopy } from './winterdienst'

export default function WinterStrip({ t, language }) {
  const [state, setState] = useState({ status: 'loading', copy: null, attempt: 0 })

  useEffect(() => {
    const controller = new AbortController()
    let gone = false
    loadWinter(controller.signal)
      .then((places) => {
        if (gone) return
        const now = DateTime.now().setZone('Europe/Berlin')
        setState(current => ({
          status: 'ready',
          copy: winterCopy(places, now, t, language),
          attempt: current.attempt,
        }))
      })
      .catch((error) => {
        if (gone || error?.name === 'AbortError') return
        setState(current => ({ status: 'error', copy: null, attempt: current.attempt }))
      })
    return () => {
      gone = true
      controller.abort()
    }
  }, [language, state.attempt, t])

  if (state.status === 'loading') {
    return (
      <section aria-label={t('winterTitle')} className="rounded-2xl border border-white/10 bg-slate-900/80 px-4 py-3">
        <p className="text-[11px] font-black uppercase tracking-[0.28em] text-sky-200">{t('winterTitle')}</p>
        <p className="mt-1 text-sm text-slate-400">{t('loading')}</p>
      </section>
    )
  }

  if (state.status === 'error') {
    return (
      <section aria-label={t('winterTitle')} className="rounded-2xl border border-white/10 bg-slate-900/80 px-4 py-3">
        <p className="text-[11px] font-black uppercase tracking-[0.28em] text-sky-200">{t('winterTitle')}</p>
        <p className="mt-1 text-sm text-slate-200">{t('winterFail')}</p>
        <button
          type="button"
          onClick={() => {
            clearWinterCache()
            setState(current => ({ status: 'loading', copy: null, attempt: current.attempt + 1 }))
          }}
          className="mt-2 min-h-11 text-sm font-semibold text-sky-100 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
        >
          {t('winterRetry')}
        </button>
      </section>
    )
  }

  const copy = state.copy
  return (
    <section
      aria-label={t('winterTitle')}
      className={`rounded-2xl border px-4 py-3 ${
        copy.urgent ? 'border-sky-300/40 bg-sky-400/10' : 'border-white/10 bg-slate-900/80'
      }`}
    >
      <p className="text-[11px] font-black uppercase tracking-[0.28em] text-sky-200">{t('winterTitle')}</p>
      <p className="mt-1 text-sm font-semibold text-white">{copy.headline}</p>
      {copy.detail ? <p className="mt-1 text-xs leading-5 text-slate-300">{copy.detail}</p> : null}
    </section>
  )
}
