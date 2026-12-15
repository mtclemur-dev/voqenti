import { DateTime } from 'luxon'

const ZONE = 'Europe/Berlin'
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86])
const ICE_CODES = new Set([56, 57, 66, 67])

export const WINTER_PLACES = [
  { name: 'Jena', latitude: 50.9309, longitude: 11.5701 },
  { name: 'Weimar', latitude: 50.9803, longitude: 11.32903 },
  { name: 'Eisenberg', latitude: 50.9686, longitude: 11.90207 },
]

export function hourKind({ temperature, precipitation, snowfall, code }) {
  const snow = Number(snowfall) || 0
  const rain = Number(precipitation) || 0
  const temp = Number(temperature)
  const weather = Number(code)
  if (SNOW_CODES.has(weather) || snow >= 0.1) return 'snow'
  if (ICE_CODES.has(weather)) return 'ice'
  if (Number.isFinite(temp) && temp <= 0 && rain >= 0.2) return 'ice'
  return ''
}

function keepWindow(window) {
  if (window.kinds.has('snow')) return true
  if (window.iceCode) return true
  return window.hours >= 2
}

export function windowsFromHourly(hourly, now, horizonHours = 48) {
  const times = hourly?.time || []
  const start = now.setZone(ZONE)
  const end = start.plus({ hours: horizonHours })
  const hits = []
  for (let index = 0; index < times.length; index += 1) {
    const at = DateTime.fromISO(times[index], { zone: ZONE })
    if (!at.isValid || at < start.minus({ hours: 1 }) || at > end) continue
    const code = Number(hourly.weather_code?.[index])
    const kind = hourKind({
      temperature: hourly.temperature_2m?.[index],
      precipitation: hourly.precipitation?.[index],
      snowfall: hourly.snowfall?.[index],
      code,
    })
    if (!kind) continue
    hits.push({ at, kind, iceCode: ICE_CODES.has(code) })
  }
  const windows = []
  for (const hit of hits) {
    const last = windows[windows.length - 1]
    if (last && hit.at.diff(last.end, 'hours').hours <= 1) {
      last.end = hit.at.plus({ hours: 1 })
      last.kinds.add(hit.kind)
      last.hours += 1
      last.iceCode = last.iceCode || hit.iceCode
      continue
    }
    windows.push({
      start: hit.at,
      end: hit.at.plus({ hours: 1 }),
      kinds: new Set([hit.kind]),
      hours: 1,
      iceCode: hit.iceCode,
    })
  }
  return windows.filter(keepWindow)
}

function overlaps(left, right) {
  const gap = right.start.diff(left.end, 'hours').hours
  return gap <= 2 && left.start < right.end && right.start < left.end.plus({ hours: 2 })
}

export function clusterWindows(placeWindows) {
  const rows = placeWindows
    .flatMap(place => place.windows.map(window => ({ ...window, places: [place.name] })))
    .sort((a, b) => a.start.toMillis() - b.start.toMillis())
  const clusters = []
  for (const row of rows) {
    const last = clusters[clusters.length - 1]
    if (last && overlaps(last, row)) {
      if (row.start < last.start) last.start = row.start
      if (row.end > last.end) last.end = row.end
      for (const kind of row.kinds) last.kinds.add(kind)
      for (const name of row.places) {
        if (!last.places.includes(name)) last.places.push(name)
      }
      continue
    }
    clusters.push({
      start: row.start,
      end: row.end,
      kinds: new Set(row.kinds),
      places: [...row.places],
    })
  }
  return clusters.slice(0, 2)
}

function clockLabel(at, now, t, language) {
  const day = at.setZone(ZONE).startOf('day')
  const today = now.setZone(ZONE).startOf('day')
  const time = at.setZone(ZONE).toFormat('HH:mm')
  if (day.equals(today)) return t('winterTodayTime').replace('{time}', time)
  if (day.equals(today.plus({ days: 1 }))) return t('winterTomorrowTime').replace('{time}', time)
  const locale = language === 'ro' ? 'ro' : language === 'ru' ? 'ru' : 'de'
  return t('winterDayTime')
    .replace('{day}', at.setZone(ZONE).setLocale(locale).toFormat('ccc'))
    .replace('{time}', time)
}

function whatLabel(kinds, t) {
  if (kinds.has('snow') && kinds.has('ice')) return t('winterBoth')
  if (kinds.has('snow')) return t('winterSnow')
  return t('winterIce')
}

export function winterCopy(placeWindows, now, t, language) {
  const clusters = clusterWindows(placeWindows)
  const temps = placeWindows
    .filter(place => Number.isFinite(place.currentTemp))
    .map(place => `${place.name} ${Math.round(place.currentTemp)}°`)
    .join(' · ')
  const detail = [temps && t('winterTemps').replace('{temps}', temps), t('winterSource')].filter(Boolean).join(' · ')
  if (!clusters.length) {
    return { urgent: false, headline: t('winterCalm'), detail }
  }
  const first = clusters[0]
  const started = first.start <= now
  const soon = first.start <= now.plus({ hours: 6 })
  const key = started ? 'winterNow' : soon ? 'winterSoon' : 'winterLater'
  const headline = t(key)
    .replace('{what}', whatLabel(first.kinds, t))
    .replace('{place}', first.places.join(' · '))
    .replace('{start}', clockLabel(first.start, now, t, language))
    .replace('{end}', clockLabel(first.end, now, t, language))
  const second = clusters[1]
  const extra = second
    ? t('winterLater')
      .replace('{what}', whatLabel(second.kinds, t))
      .replace('{place}', second.places.join(' · '))
      .replace('{start}', clockLabel(second.start, now, t, language))
      .replace('{end}', clockLabel(second.end, now, t, language))
    : ''
  return {
    urgent: true,
    headline,
    detail: [extra, detail].filter(Boolean).join(' · '),
  }
}

let cached = null
const CACHE_MS = 20 * 60 * 1000

export function clearWinterCache() {
  cached = null
}

export async function loadWinter(signal) {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.places
  const forecasts = await Promise.all(WINTER_PLACES.map(async (place) => {
    const url = new URL('https://api.open-meteo.com/v1/forecast')
    url.searchParams.set('latitude', String(place.latitude))
    url.searchParams.set('longitude', String(place.longitude))
    url.searchParams.set('current', 'temperature_2m,weather_code')
    url.searchParams.set('hourly', 'temperature_2m,precipitation,snowfall,weather_code')
    url.searchParams.set('timezone', ZONE)
    url.searchParams.set('forecast_days', '3')
    const response = await fetch(url, { signal })
    if (!response.ok) throw new Error(`weather ${response.status}`)
    const body = await response.json()
    const now = DateTime.now().setZone(ZONE)
    return {
      name: place.name,
      currentTemp: Number(body.current?.temperature_2m),
      windows: windowsFromHourly(body.hourly, now),
    }
  }))
  cached = { at: Date.now(), places: forecasts }
  return forecasts
}
