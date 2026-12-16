/**
 * Utility meter readings — consumption & cost helpers.
 *
 * When is_meter_reset is true on a reading, it marks a new physical meter baseline.
 * Consumption for that reading is 0; the next reading compares only to this baseline.
 */

const DEFAULT_PRICES = { electricity: 0.35, gas: 1.20, water: 4.50 }

export function isMeterReset(reading) {
  return Boolean(reading?.is_meter_reset)
}

export function sortUtilityReadings(readings = [], type) {
  return readings
    .filter((r) => r.meter_type === type)
    .sort((a, b) => new Date(a.reading_date) - new Date(b.reading_date))
}

/** Consumption between two consecutive readings (chronological). */
export function computeReadingConsumption(current, previous) {
  if (isMeterReset(current)) {
    return { consumption: 0, isBaseline: true, isError: false }
  }
  if (!previous) {
    return { consumption: 0, isBaseline: false, isError: false }
  }
  const consumption = Number(current.value) - Number(previous.value)
  return {
    consumption,
    isBaseline: false,
    isError: consumption < 0,
  }
}

function unitPriceFor(type, settings = {}) {
  return Number(settings[`utility_price_${type}`] ?? DEFAULT_PRICES[type] ?? 0)
}

function monthlyPaymentFor(type, settings = {}) {
  return Number(settings[`utility_monthly_payment_${type}`] ?? 0)
}

/**
 * Stats for the dashboard cards (latest period between last two readings).
 */
export function computeLatestPeriodStats(readings = [], type, settings = {}) {
  const typeReadings = sortUtilityReadings(readings, type)
  const unitPrice = unitPriceFor(type, settings)
  const monthlyPayment = monthlyPaymentFor(type, settings)
  const latest = typeReadings[typeReadings.length - 1] || null

  if (!latest) {
    return { hasEnoughData: false, readings: typeReadings, latest: null }
  }

  if (typeReadings.length < 2) {
    return {
      hasEnoughData: false,
      readings: typeReadings,
      latest,
      isBaseline: isMeterReset(latest),
    }
  }

  const previous = typeReadings[typeReadings.length - 2]
  const { consumption, isBaseline, isError } = computeReadingConsumption(latest, previous)

  if (isBaseline) {
    return {
      hasEnoughData: false,
      readings: typeReadings,
      latest,
      isBaseline: true,
    }
  }

  const dateNew = new Date(latest.reading_date)
  const dateOld = new Date(previous.reading_date)
  const days = Math.max(1, Math.round((dateNew - dateOld) / (1000 * 60 * 60 * 24)))
  const costEstimat = consumption * unitPrice
  const medieZilnica = consumption / days
  const costMediuZilnic = costEstimat / days
  const fractionOfMonth = days / 30.44
  const platiEstimate = monthlyPayment * fractionOfMonth
  const diferenta = platiEstimate - costEstimat

  return {
    hasEnoughData: !isError,
    readings: typeReadings,
    latest,
    consum: consumption,
    costEstimat,
    days,
    medieZilnica,
    costMediuZilnic,
    plataLunara: monthlyPayment,
    platiEstimate,
    diferenta,
    isPlus: diferenta >= 0,
    diffAbs: Math.abs(diferenta),
    isError,
    previousWasReset: isMeterReset(previous),
  }
}

/**
 * Full history with per-reading consumption (newest first for display lists).
 */
export function computeUtilityData(readings = [], settings = {}) {
  const meterUnits = {
    electricity: 'kWh',
    gas: 'm³',
    water: 'm³',
  }

  const types = ['gas', 'electricity', 'water']
  const data = {}

  types.forEach((type) => {
    const typeReadings = sortUtilityReadings(readings, type)
    const unitPrice = unitPriceFor(type, settings)
    const monthlyPayment = monthlyPaymentFor(type, settings)
    const unit = meterUnits[type] || ''

    const processed = []
    for (let i = 0; i < typeReadings.length; i++) {
      const reading = typeReadings[i]
      const prev = i > 0 ? typeReadings[i - 1] : null
      const { consumption, isBaseline, isError } = computeReadingConsumption(reading, prev)

      let days = 0
      let months = 0
      let costCalculated = 0
      const costManual = reading.cost_estimate !== null && reading.cost_estimate !== undefined && reading.cost_estimate !== ''
        ? Number(reading.cost_estimate)
        : null
      let cost
      let estimatedPayments = 0
      let plusMinus = 0
      const prevReadingDate = prev?.reading_date ?? null

      if (i > 0 && !isBaseline) {
        const dateCurrent = new Date(reading.reading_date)
        const datePrev = new Date(prev.reading_date)
        days = Math.max(0, Math.round((dateCurrent - datePrev) / (1000 * 60 * 60 * 24)))
        months = days / 30.44
        costCalculated = consumption * unitPrice
        cost = costManual !== null ? costManual : costCalculated
        estimatedPayments = monthlyPayment * months
        plusMinus = estimatedPayments - cost
      } else {
        cost = costManual !== null ? costManual : 0
      }

      processed.push({
        ...reading,
        consumption,
        days,
        months,
        isError,
        isBaseline,
        costCalculated,
        costManual,
        cost,
        estimatedPayments,
        plusMinus,
        unit,
        prevReadingDate,
      })
    }

    const latest = processed[processed.length - 1] || null

    data[type] = {
      readings: [...processed].reverse(),
      latest,
      unitPrice,
      monthlyPayment,
      unit,
      hasEnoughData: processed.length >= 2 && latest && !latest.isBaseline && !latest.isError,
    }
  })

  return data
}

/** Consum și cost acumulat în anul calendaristic (per citire înregistrată în acel an). */
export function computeAnnualUtilityTotals(readings = [], settings = {}, referenceDate = new Date()) {
  const year = referenceDate.getFullYear()
  const data = computeUtilityData(readings, settings)
  const types = ['electricity', 'gas', 'water']
  const byType = {}
  let grandTotalCost = 0
  let grandTotalConsumption = { electricity: 0, gas: 0, water: 0 }

  types.forEach((type) => {
    const typeData = data[type]
    let consumption = 0
    let cost = 0
    let periods = 0

    typeData.readings.forEach((row) => {
      if (row.isBaseline || row.isError || !row.reading_date) return
      if (new Date(row.reading_date).getFullYear() !== year) return
      if (row.consumption <= 0 && row.cost <= 0) return
      consumption += Math.max(0, Number(row.consumption) || 0)
      cost += Math.max(0, Number(row.cost) || 0)
      periods += 1
    })

    byType[type] = {
      consumption,
      cost,
      periods,
      unit: typeData.unit,
    }
    grandTotalCost += cost
    grandTotalConsumption[type] = consumption
  })

  return { year, byType, grandTotalCost, hasAnyData: grandTotalCost > 0 || types.some((t) => byType[t].consumption > 0) }
}

const METER_TYPES = ['electricity', 'gas', 'water']
const SPIKE_RATIO = 1.5
const SPIKE_MIN_PREVIOUS_DAYS = 7

function monthKeyFromDate(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})/)
  return match ? `${match[1]}-${match[2]}` : ''
}

function shiftMonthKey(year, monthIndex) {
  const date = new Date(year, monthIndex, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function countedConsumption(row) {
  if (!row || row.isBaseline || row.isError || !row.reading_date) return null
  const consumption = Math.max(0, Number(row.consumption) || 0)
  const cost = Math.max(0, Number(row.cost) || 0)
  if (consumption <= 0 && cost <= 0) return null
  return { consumption, cost }
}

/**
 * Consumul citirii intră în luna datei citirii, la fel ca totalul anual.
 * Luna curentă fără nicio citire nu primește procent: lipsa citirii nu e o scădere.
 */
export function compareUtilityMonths(readings = [], settings = {}, referenceDate = new Date()) {
  const data = computeUtilityData(readings, settings)
  const currentKey = shiftMonthKey(referenceDate.getFullYear(), referenceDate.getMonth())
  const previousKey = shiftMonthKey(referenceDate.getFullYear(), referenceDate.getMonth() - 1)
  const byType = {}

  METER_TYPES.forEach((type) => {
    let current = 0
    let previous = 0
    let currentCost = 0
    let previousCost = 0
    let hasCurrentReading = false
    let currentProblem = false

    data[type].readings.forEach((row) => {
      const key = monthKeyFromDate(row.reading_date)
      if (key === currentKey && row.isError) currentProblem = true
      const counted = countedConsumption(row)
      if (!counted) return
      if (key === currentKey) {
        current += counted.consumption
        currentCost += counted.cost
        hasCurrentReading = true
      } else if (key === previousKey) {
        previous += counted.consumption
        previousCost += counted.cost
      }
    })

    const comparable = hasCurrentReading && previous > 0
    const delta = current - previous
    const percent = comparable ? (delta / previous) * 100 : null

    byType[type] = {
      current,
      previous,
      currentCost,
      previousCost,
      delta,
      percent,
      hasCurrentReading,
      currentProblem,
      unit: data[type].unit,
    }
  })

  return { currentKey, previousKey, byType }
}

/**
 * Ultima perioadă față de perioada comparabilă dinainte.
 * Scădere de index = citire greșită sau contor nou.
 * Creștere = consum zilnic de cel puțin 1,5 ori, doar dacă perioada anterioară are măcar 7 zile.
 */
export function detectMeterJumps(readings = [], settings = {}) {
  const data = computeUtilityData(readings, settings)
  const alerts = []

  METER_TYPES.forEach((type) => {
    const periods = data[type].readings.filter((row) => row.reading_date && !row.isBaseline)
    const latest = periods[0]
    if (!latest) return

    if (latest.isError) {
      alerts.push({
        type,
        kind: 'negative',
        unit: data[type].unit,
        date: latest.reading_date,
      })
      return
    }

    const previous = periods.slice(1).find((row) => (
      !row.isError && row.days >= SPIKE_MIN_PREVIOUS_DAYS && Number(row.consumption) > 0
    ))
    if (!previous || !(latest.days > 0) || !(Number(latest.consumption) > 0)) return

    const latestDaily = Number(latest.consumption) / latest.days
    const previousDaily = Number(previous.consumption) / previous.days
    if (!(previousDaily > 0)) return

    const ratio = latestDaily / previousDaily
    if (ratio < SPIKE_RATIO) return

    alerts.push({
      type,
      kind: 'spike',
      unit: data[type].unit,
      ratio,
      latestDaily,
      previousDaily,
      date: latest.reading_date,
    })
  })

  return alerts
}

export function utilityYearExportRows(readings = [], settings = {}, year = new Date().getFullYear()) {
  const data = computeUtilityData(readings, settings)
  const rows = []

  METER_TYPES.forEach((type) => {
    data[type].readings.forEach((row) => {
      if (Number(monthKeyFromDate(row.reading_date).slice(0, 4)) !== Number(year)) return
      const counted = countedConsumption(row)
      rows.push({
        type,
        date: String(row.reading_date).slice(0, 10),
        value: row.value,
        consumption: counted ? counted.consumption : '',
        unit: data[type].unit,
        days: row.days || '',
        cost: counted ? counted.cost : '',
        baseline: Boolean(row.isBaseline),
        error: Boolean(row.isError),
      })
    })
  })

  rows.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.type.localeCompare(b.type))
  return rows
}
