'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useRouter } from 'next/navigation'
import QuickAdd from '@/components/QuickAdd'
import NotesAndListsModal from '@/components/NotesAndListsModal'
import {
  ALL_CURRENCIES,
  convertCurrency,
  DEFAULT_RATES,
  DISPLAY_CURRENCIES,
  formatMoney,
  formatThousandsWithComma,
  normalizeCurrency,
  parseCommaNumber,
} from '@/lib/rates'
import type { Account, Currency, ExchangeRates, PlannedExpense } from '@/types'

export default function Home() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [planned, setPlanned] = useState<PlannedExpense[]>([])
  const [rates, setRates] = useState<ExchangeRates>(DEFAULT_RATES)
  const [displayCurrency, setDisplayCurrency] = useState<Currency>('USD')
  const [notesOpen, setNotesOpen] = useState(false)

  // Entradas para editar tasas manualmente
  const [usdBsInput, setUsdBsInput] = useState('')
  const [eurBsInput, setEurBsInput] = useState('')
  const [usdCopInput, setUsdCopInput] = useState('')
  const [usdtBsInput, setUsdtBsInput] = useState('')
  const [showRatesEditor, setShowRatesEditor] = useState(false)

  // Calculadora rápida de conversión en Inicio (puntos de miles + coma decimal)
  const [calcAmount, setCalcAmount] = useState('100')
  const [fromCurr, setFromCurr] = useState<Currency>('USD')
  const [toCurr, setToCurr] = useState<Currency>('BS')

  // Calculadora de fondeo con tarjeta USD hacia Binance
  const [cardAmountInput, setCardAmountInput] = useState('100')
  const [bankFeePct, setBankFeePct] = useState('1,5')
  const [binanceFeePct, setBinanceFeePct] = useState('4,1')
  const [cardMode, setCardMode] = useState<'send' | 'receive'>('send')

  const [loading, setLoading] = useState(true)
  const router = useRouter()

  const syncInputs = (r: ExchangeRates) => {
    setUsdBsInput(String(r.usdToBs))
    setEurBsInput(String(r.eurToBs))
    setUsdCopInput(String(r.usdToCop))
    setUsdtBsInput(String(r.usdtToBs))
  }

  const loadRates = async () => {
    const savedRaw = localStorage.getItem('app_exchange_rates')
    let baseRates: ExchangeRates = { ...DEFAULT_RATES }
    if (savedRaw) {
      try {
        const parsed = JSON.parse(savedRaw)
        baseRates = {
          usdToBs: Number(parsed.usdToBs) > 0 ? Number(parsed.usdToBs) : DEFAULT_RATES.usdToBs,
          eurToBs: Number(parsed.eurToBs) > 0 ? Number(parsed.eurToBs) : DEFAULT_RATES.eurToBs,
          usdToCop: Number(parsed.usdToCop) > 0 ? Number(parsed.usdToCop) : DEFAULT_RATES.usdToCop,
          usdtToBs:
            Number(parsed.usdtToBs) > 0
              ? Number(parsed.usdtToBs)
              : Number(parsed.usdToBs) > 0
                ? Number(parsed.usdToBs)
                : DEFAULT_RATES.usdtToBs,
        }
      } catch {}
    }

    const savedDisplay = localStorage.getItem('app_display_currency')
    if (savedDisplay) {
      const norm = normalizeCurrency(savedDisplay)
      if (DISPLAY_CURRENCIES.includes(norm)) {
        setDisplayCurrency(norm)
      }
    }

    try {
      const apiUrl = process.env.NEXT_PUBLIC_BCV_API_URL || 'https://ve.dolarapi.com/v1/dolares/oficial'
      const res = await fetch(apiUrl)
      const data = await res.json()
      const officialUsdBs = data.promedio || data.rate || data.dolar || data.USD || null
      if (officialUsdBs && Number(officialUsdBs) > 0) {
        baseRates.usdToBs = Number(officialUsdBs)
        if (!savedRaw) {
          baseRates.usdtToBs = Number(officialUsdBs)
        }
      }
    } catch {}

    try {
      const eurRes = await fetch('https://ve.dolarapi.com/v1/euros/oficial')
      if (eurRes.ok) {
        const eurData = await eurRes.json()
        const officialEurBs = eurData.promedio || eurData.rate || eurData.euro || eurData.EUR || null
        if (officialEurBs && Number(officialEurBs) > 0) {
          baseRates.eurToBs = Number(officialEurBs)
        }
      }
    } catch {}

    setRates(baseRates)
    syncInputs(baseRates)
  }

  const loadData = async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      router.push('/login')
      return
    }
    const [{ data: accs }, { data: pl }] = await Promise.all([
      supabase.from('accounts').select('*').eq('user_id', user.id),
      supabase.from('planned_expenses').select('*').eq('user_id', user.id).eq('is_paid', false),
    ])
    setAccounts(accs || [])
    setPlanned(pl || [])
    setLoading(false)
  }

  useEffect(() => {
    loadData()
    loadRates()
  }, [])

  const handleSaveRates = (e: React.FormEvent) => {
    e.preventDefault()
    const nextUsdBs = parseFloat(usdBsInput.replace(',', '.'))
    const nextEurBs = parseFloat(eurBsInput.replace(',', '.'))
    const nextUsdCop = parseFloat(usdCopInput.replace(',', '.'))
    const nextUsdtBs = parseFloat(usdtBsInput.replace(',', '.'))

    const updated: ExchangeRates = {
      usdToBs: !isNaN(nextUsdBs) && nextUsdBs > 0 ? nextUsdBs : rates.usdToBs,
      eurToBs: !isNaN(nextEurBs) && nextEurBs > 0 ? nextEurBs : rates.eurToBs,
      usdToCop: !isNaN(nextUsdCop) && nextUsdCop > 0 ? nextUsdCop : rates.usdToCop,
      usdtToBs: !isNaN(nextUsdtBs) && nextUsdtBs > 0 ? nextUsdtBs : rates.usdtToBs,
    }

    setRates(updated)
    syncInputs(updated)
    localStorage.setItem('app_exchange_rates', JSON.stringify(updated))
    setShowRatesEditor(false)
  }

  const handleChangeDisplayCurrency = (curr: Currency) => {
    setDisplayCurrency(curr)
    localStorage.setItem('app_display_currency', curr)
  }

  const handleSwapCurrencies = () => {
    const prevFrom = fromCurr
    setFromCurr(toCurr)
    setToCurr(prevFrom)
  }

  if (loading) return <div className="p-6 text-zinc-400">Cargando...</div>

  const sumByCurrency = (curr: Currency) =>
    accounts
      .filter((a) => normalizeCurrency(a.currency) === curr)
      .reduce((s, a) => s + Number(a.balance), 0)

  const totalBs = sumByCurrency('BS')
  const totalUsd = sumByCurrency('USD')
  const totalUsdt = sumByCurrency('USDT')
  const totalEur = sumByCurrency('EUR')
  const totalCop = sumByCurrency('COP')

  const totalInDisplay = accounts.reduce(
    (sum, acc) => sum + convertCurrency(Number(acc.balance), acc.currency, displayCurrency, rates),
    0
  )

  const plannedInDisplay = planned.reduce(
    (sum, item) => sum + convertCurrency(Number(item.amount), item.currency, displayCurrency, rates),
    0
  )

  const realAvailableInDisplay = totalInDisplay - plannedInDisplay

  // Cálculo calculadora general
  const parsedCalcAmount = parseCommaNumber(calcAmount)
  const convertedCalcValue =
    parsedCalcAmount > 0 ? convertCurrency(parsedCalcAmount, fromCurr, toCurr, rates) : 0

  // Cálculo fondeo tarjeta USD -> Binance
  const baseCardUsd = parseCommaNumber(cardAmountInput)
  const bankPct = Math.max(0, parseCommaNumber(bankFeePct)) / 100
  const binancePct = Math.min(0.99, Math.max(0, parseCommaNumber(binanceFeePct)) / 100)

  const sentUsd =
    cardMode === 'send'
      ? baseCardUsd
      : binancePct < 1
        ? baseCardUsd / (1 - binancePct)
        : 0

  const bankFeeUsd = sentUsd * bankPct
  const totalCardChargeUsd = sentUsd + bankFeeUsd
  const binanceFeeUsd = sentUsd * binancePct
  const netReceivedUsd = Math.max(0, sentUsd - binanceFeeUsd)
  const netReceivedInBs = convertCurrency(netReceivedUsd, 'USD', 'BS', rates)

  return (
    <div className="p-4 md:p-6 pb-28">
      {/* Encabezado, botón Notas/Listas y selector de moneda de visualización */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-2">
        <p className="text-sm text-zinc-400">Patrimonio total</p>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setNotesOpen(true)}
            className="bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-medium px-3.5 py-1.5 rounded-xl transition-colors"
          >
            Notas / Listas
          </button>
          <div className="flex items-center gap-1 bg-zinc-900 p-1 rounded-xl border border-zinc-800">
            {DISPLAY_CURRENCIES.map((curr) => (
              <button
                key={curr}
                type="button"
                onClick={() => handleChangeDisplayCurrency(curr)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                  displayCurrency === curr
                    ? 'bg-white text-black'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {curr}
              </button>
            ))}
          </div>
        </div>
      </div>

      <h1 className="text-4xl md:text-5xl font-light mb-2">
        {formatMoney(totalInDisplay, displayCurrency)}
      </h1>
      <p className="text-sm text-zinc-400 mb-6">
        Disponible real: {formatMoney(realAvailableInDisplay, displayCurrency)}
      </p>

      {/* Totales por divisa */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
        <div className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800/80">
          <p className="text-xs text-zinc-400">BS</p>
          <p className="text-lg md:text-xl mt-1">{formatMoney(totalBs, 'BS')}</p>
        </div>
        <div className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800/80">
          <p className="text-xs text-zinc-400">USD</p>
          <p className="text-lg md:text-xl mt-1">{formatMoney(totalUsd, 'USD')}</p>
        </div>
        <div className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800/80">
          <p className="text-xs text-zinc-400">USDT</p>
          <p className="text-lg md:text-xl mt-1">{formatMoney(totalUsdt, 'USDT')}</p>
        </div>
        <div className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800/80">
          <p className="text-xs text-zinc-400">EUR</p>
          <p className="text-lg md:text-xl mt-1">{formatMoney(totalEur, 'EUR')}</p>
        </div>
        <div className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800/80 col-span-2 sm:col-span-1">
          <p className="text-xs text-zinc-400">COP</p>
          <p className="text-lg md:text-xl mt-1">{formatMoney(totalCop, 'COP')}</p>
        </div>
      </div>

      {/* Tasas de referencia */}
      <div className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800/80 mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs text-zinc-400">Tasas de referencia</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 mt-2 text-sm text-zinc-200">
              <span>1 USD = <strong>{rates.usdToBs.toFixed(2)} BS</strong> (BCV)</span>
              <span>1 EUR = <strong>{rates.eurToBs.toFixed(2)} BS</strong> (BCV)</span>
              <span>1 USD = <strong>{rates.usdToCop.toLocaleString('es-CO')} COP</strong></span>
              <span>1 USDT = <strong>{rates.usdtToBs.toFixed(2)} BS</strong></span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowRatesEditor(!showRatesEditor)}
            className="bg-zinc-800 hover:bg-zinc-700 text-xs px-3 py-2 rounded-xl text-zinc-200"
          >
            {showRatesEditor ? 'Cerrar tasas' : 'Ajustar tasas'}
          </button>
        </div>

        {showRatesEditor && (
          <form onSubmit={handleSaveRates} className="mt-4 pt-4 border-t border-zinc-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">1 USD en BS (BCV)</label>
              <input
                type="number"
                step="any"
                value={usdBsInput}
                onChange={(e) => setUsdBsInput(e.target.value)}
                className="w-full bg-zinc-800 rounded-xl px-3 py-2 text-sm outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">1 EUR en BS (BCV)</label>
              <input
                type="number"
                step="any"
                value={eurBsInput}
                onChange={(e) => setEurBsInput(e.target.value)}
                className="w-full bg-zinc-800 rounded-xl px-3 py-2 text-sm outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">1 USD en COP</label>
              <input
                type="number"
                step="any"
                value={usdCopInput}
                onChange={(e) => setUsdCopInput(e.target.value)}
                className="w-full bg-zinc-800 rounded-xl px-3 py-2 text-sm outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">1 USDT en BS</label>
              <input
                type="number"
                step="any"
                value={usdtBsInput}
                onChange={(e) => setUsdtBsInput(e.target.value)}
                className="w-full bg-zinc-800 rounded-xl px-3 py-2 text-sm outline-none"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
              <button
                type="submit"
                className="bg-white text-black text-xs font-medium px-4 py-2 rounded-xl"
              >
                Guardar tasas
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Calculadora rápida de conversión */}
      <div className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800/80 mb-6">
        <div className="flex items-center justify-between mb-3">
          <div>
            <p className="text-xs text-zinc-400">Calculadora de conversión</p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              Miles con punto (.) y decimales con coma (,)
            </p>
          </div>
          <button
            type="button"
            onClick={handleSwapCurrencies}
            className="bg-zinc-800 hover:bg-zinc-700 text-xs px-3 py-1.5 rounded-xl text-zinc-200"
          >
            ⇅ Invertir
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Cantidad</label>
            <input
              type="text"
              inputMode="decimal"
              value={calcAmount}
              onChange={(e) => setCalcAmount(formatThousandsWithComma(e.target.value))}
              placeholder="0,00"
              className="w-full bg-zinc-800 rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">De</label>
            <select
              value={fromCurr}
              onChange={(e) => setFromCurr(e.target.value as Currency)}
              className="w-full bg-zinc-800 rounded-xl px-3 py-2.5 text-sm outline-none"
            >
              {ALL_CURRENCIES.map((curr) => (
                <option key={curr} value={curr}>
                  {curr}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">A</label>
            <select
              value={toCurr}
              onChange={(e) => setToCurr(e.target.value as Currency)}
              className="w-full bg-zinc-800 rounded-xl px-3 py-2.5 text-sm outline-none"
            >
              {ALL_CURRENCIES.map((curr) => (
                <option key={curr} value={curr}>
                  {curr}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="text-xs text-zinc-400">
            {formatMoney(parsedCalcAmount, fromCurr)} equivalen aprox. a:
          </span>
          <span className="text-xl font-medium text-white">
            {formatMoney(convertedCalcValue, toCurr)}
          </span>
        </div>
      </div>

      {/* Calculadora de fondeo con tarjeta USD -> Binance */}
      <div className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800/80">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div>
            <p className="text-xs text-zinc-400">Fondeo con tarjeta (USD → Binance)</p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              Calcula comisión del banco y comisión de recepción en Binance
            </p>
          </div>
          <div className="flex gap-1 bg-zinc-800 p-1 rounded-xl self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setCardMode('send')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium ${
                cardMode === 'send' ? 'bg-white text-black' : 'text-zinc-300'
              }`}
            >
              Paso X USD
            </button>
            <button
              type="button"
              onClick={() => setCardMode('receive')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium ${
                cardMode === 'receive' ? 'bg-white text-black' : 'text-zinc-300'
              }`}
            >
              Quiero recibir X
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">
              {cardMode === 'send' ? 'Monto a pasar (USD)' : 'Monto neto deseado (USD)'}
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={cardAmountInput}
              onChange={(e) => setCardAmountInput(formatThousandsWithComma(e.target.value))}
              placeholder="100"
              className="w-full bg-zinc-800 rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Comisión banco (%)</label>
            <input
              type="text"
              inputMode="decimal"
              value={bankFeePct}
              onChange={(e) => setBankFeePct(formatThousandsWithComma(e.target.value))}
              placeholder="1,5"
              className="w-full bg-zinc-800 rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Comisión Binance (%)</label>
            <input
              type="text"
              inputMode="decimal"
              value={binanceFeePct}
              onChange={(e) => setBinanceFeePct(formatThousandsWithComma(e.target.value))}
              placeholder="4,1"
              className="w-full bg-zinc-800 rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>
        </div>

        <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3.5 space-y-2 text-xs">
          <div className="flex justify-between text-zinc-400">
            <span>Monto base en operación:</span>
            <span className="text-zinc-200">{formatMoney(sentUsd, 'USD')}</span>
          </div>
          <div className="flex justify-between text-zinc-400">
            <span>Comisión banco ({bankFeePct || '0'}%):</span>
            <span className="text-amber-300">+{formatMoney(bankFeeUsd, 'USD')}</span>
          </div>
          <div className="flex justify-between text-zinc-400">
            <span>Comisión Binance ({binanceFeePct || '0'}%):</span>
            <span className="text-red-400">-{formatMoney(binanceFeeUsd, 'USD')}</span>
          </div>
          <div className="pt-2 border-t border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <span className="text-zinc-300 font-medium">Te cae neto en Binance:</span>
            <div className="sm:text-right">
              <p className="text-lg font-medium text-emerald-400">
                {formatMoney(netReceivedUsd, 'USD')}
              </p>
              <p className="text-[11px] text-zinc-400">
                Ref. total tarjeta: {formatMoney(totalCardChargeUsd, 'USD')} · Eq. {formatMoney(netReceivedInBs, 'BS')}
              </p>
            </div>
          </div>
        </div>
      </div>

      <QuickAdd accounts={accounts} onSaved={loadData} />
      <NotesAndListsModal open={notesOpen} onClose={() => setNotesOpen(false)} />
    </div>
  )
}