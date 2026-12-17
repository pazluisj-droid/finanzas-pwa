import type { Currency, ExchangeRates, LegacyOrCurrentCurrency } from '@/types'

export const DEFAULT_RATES: ExchangeRates = {
  usdToBs: 939.76,
  eurToBs: 1015.0,
  usdToCop: 3505.18,
  usdtToBs: 939.76,
}

export const DISPLAY_CURRENCIES: Currency[] = ['USD', 'BS', 'EUR', 'COP']
export const ALL_CURRENCIES: Currency[] = ['USD', 'USDT', 'BS', 'EUR', 'COP']

export function normalizeCurrency(curr?: string | null): Currency {
  if (!curr) return 'USD'
  if (
    curr === 'VES' ||
    curr === 'ves' ||
    curr === 'Bs' ||
    curr === 'BS' ||
    curr === 'bs'
  ) {
    return 'BS'
  }
  if (curr === 'EUR' || curr === 'eur') return 'EUR'
  if (curr === 'COP' || curr === 'cop') return 'COP'
  if (curr === 'USDT' || curr === 'usdt') return 'USDT'
  return 'USD'
}

/**
 * Convierte cualquier monto de `from` a `to` usando BS como pivote.
 */
export function convertCurrency(
  amount: number,
  from: LegacyOrCurrentCurrency,
  to: Currency,
  rates: ExchangeRates
): number {
  const numeric = Number(amount)
  if (isNaN(numeric) || numeric === 0) return 0

  const fromNorm = normalizeCurrency(from)
  const toNorm = normalizeCurrency(to)
  if (fromNorm === toNorm) return numeric

  const usdToBs = rates.usdToBs > 0 ? rates.usdToBs : DEFAULT_RATES.usdToBs
  const eurToBs = rates.eurToBs > 0 ? rates.eurToBs : DEFAULT_RATES.eurToBs
  const usdToCop = rates.usdToCop > 0 ? rates.usdToCop : DEFAULT_RATES.usdToCop
  const usdtToBs = rates.usdtToBs > 0 ? rates.usdtToBs : usdToBs

  let amountInBs = numeric
  if (fromNorm === 'USD') {
    amountInBs = numeric * usdToBs
  } else if (fromNorm === 'EUR') {
    amountInBs = numeric * eurToBs
  } else if (fromNorm === 'USDT') {
    amountInBs = numeric * usdtToBs
  } else if (fromNorm === 'COP') {
    amountInBs = (numeric / usdToCop) * usdToBs
  }

  if (toNorm === 'BS') return amountInBs
  if (toNorm === 'USD') return amountInBs / usdToBs
  if (toNorm === 'EUR') return amountInBs / eurToBs
  if (toNorm === 'USDT') return amountInBs / usdtToBs
  if (toNorm === 'COP') return (amountInBs / usdToBs) * usdToCop

  return amountInBs
}

export function formatMoney(amount: number, currency: LegacyOrCurrentCurrency): string {
  const curr = normalizeCurrency(currency)
  const val = Number(amount) || 0

  if (curr === 'BS') {
    return `BS ${val.toLocaleString('es-VE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`
  }

  if (curr === 'COP') {
    return `COP ${val.toLocaleString('es-CO', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })}`
  }

  if (curr === 'EUR') {
    return `€${val.toLocaleString('es-ES', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`
  }

  if (curr === 'USDT') {
    return `${val.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} USDT`
  }

  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

/**
 * Formatea un texto numérico con puntos de miles y coma decimal (ej. 1.000.000,50).
 */
export function formatThousandsWithComma(rawInput: string): string {
  const cleaned = rawInput.replace(/[^\d,]/g, '')
  if (!cleaned) return ''

  const firstCommaIdx = cleaned.indexOf(',')
  let intPartRaw = cleaned
  let decPartRaw: string | null = null

  if (firstCommaIdx !== -1) {
    intPartRaw = cleaned.slice(0, firstCommaIdx)
    decPartRaw = cleaned.slice(firstCommaIdx + 1).replace(/,/g, '')
  }

  const normalizedInt = intPartRaw.replace(/^0+(?=\d)/, '')
  const formattedInt = normalizedInt
    ? normalizedInt.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    : decPartRaw !== null
      ? '0'
      : ''

  if (decPartRaw !== null) {
    return `${formattedInt || '0'},${decPartRaw}`
  }
  return formattedInt
}

export function parseCommaNumber(formattedInput: string): number {
  if (!formattedInput) return 0
  const normalized = formattedInput.replace(/\./g, '').replace(',', '.')
  const num = parseFloat(normalized)
  return isNaN(num) ? 0 : num
}