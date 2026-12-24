'use client'

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '@/lib/supabase'
import { useRouter } from 'next/navigation'
import QuickAdd from '@/components/QuickAdd'
import SegmentedGlassControl from '@/components/SegmentedGlassControl'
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

interface QuickNoteItem {
  id: string
  text: string
  createdAt: string
}

interface ShoppingItem {
  id: string
  text: string
  checked: boolean
}

const NOTES_STORAGE_KEY = 'app_quick_notes_v1'
const SHOPPING_STORAGE_KEY = 'app_shopping_list_v1'

async function fetchCopTrmRate(fallbackRate: number): Promise<number> {
  try {
    const res = await fetch('https://co.dolarapi.com/v1/trm', {
      cache: 'no-store',
    })
    if (!res.ok) return fallbackRate
    const data = (await res.json()) as { valor?: number | string }
    const parsed = Number(data?.valor)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackRate
  } catch {
    return fallbackRate
  }
}

export default function Home() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [planned, setPlanned] = useState<PlannedExpense[]>([])
  const [rates, setRates] = useState<ExchangeRates>(DEFAULT_RATES)
  const [displayCurrency, setDisplayCurrency] = useState<Currency>('USD')

  const [mounted, setMounted] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const [notesTab, setNotesTab] = useState<'notas' | 'compras'>('notas')
  const [quickNotes, setQuickNotes] = useState<QuickNoteItem[]>([])
  const [noteInput, setNoteInput] = useState('')
  const [shoppingList, setShoppingList] = useState<ShoppingItem[]>([])
  const [shoppingInput, setShoppingInput] = useState('')

  const [usdBsInput, setUsdBsInput] = useState('')
  const [eurBsInput, setEurBsInput] = useState('')
  const [usdCopInput, setUsdCopInput] = useState('')
  const [usdtBsInput, setUsdtBsInput] = useState('')
  const [showRatesEditor, setShowRatesEditor] = useState(false)

  const [calcAmount, setCalcAmount] = useState('100')
  const [fromCurr, setFromCurr] = useState<Currency>('USD')
  const [toCurr, setToCurr] = useState<Currency>('BS')

  const [cardAmountInput, setCardAmountInput] = useState('100')
  const [bankFeePct, setBankFeePct] = useState('1,5')
  const [binanceFeePct, setBinanceFeePct] = useState('4,1')
  const [cardMode, setCardMode] = useState<'send' | 'receive'>('send')

  const [loading, setLoading] = useState(true)
  const router = useRouter()

  const currencyOptions = useMemo(
    () => DISPLAY_CURRENCIES.map((curr) => ({ value: curr, label: curr })),
    []
  )

  const cardModeOptions = useMemo(
    () => [
      { value: 'send' as const, label: 'Paso X USD' },
      { value: 'receive' as const, label: 'Quiero recibir X' },
    ],
    []
  )

  const syncInputs = (r: ExchangeRates) => {
    setUsdBsInput(String(r.usdToBs))
    setEurBsInput(String(r.eurToBs))
    setUsdCopInput(String(r.usdToCop))
    setUsdtBsInput(String(r.usdtToBs))
  }

  const broadcastRates = (nextRates: ExchangeRates) => {
    try {
      localStorage.setItem('app_exchange_rates', JSON.stringify(nextRates))
      window.dispatchEvent(new Event('app-rates-updated'))
    } catch {}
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

    baseRates.usdToCop = await fetchCopTrmRate(baseRates.usdToCop)

    setRates(baseRates)
    syncInputs(baseRates)
    broadcastRates(baseRates)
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
    setMounted(true)
    try {
      const notesRaw = localStorage.getItem(NOTES_STORAGE_KEY)
      if (notesRaw) setQuickNotes(JSON.parse(notesRaw))
      const shopRaw = localStorage.getItem(SHOPPING_STORAGE_KEY)
      if (shopRaw) setShoppingList(JSON.parse(shopRaw))
    } catch {}

    loadData()
    loadRates()
  }, [])

  useEffect(() => {
    if (!notesOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [notesOpen])

  const persistNotes = (next: QuickNoteItem[]) => {
    setQuickNotes(next)
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(next))
  }

  const persistShopping = (next: ShoppingItem[]) => {
    setShoppingList(next)
    localStorage.setItem(SHOPPING_STORAGE_KEY, JSON.stringify(next))
  }

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = noteInput.trim()
    if (!clean) return
    const next: QuickNoteItem[] = [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text: clean,
        createdAt: new Date().toLocaleDateString('es-VE'),
      },
      ...quickNotes,
    ]
    persistNotes(next)
    setNoteInput('')
  }

  const handleDeleteNote = (id: string) => {
    persistNotes(quickNotes.filter((n) => n.id !== id))
  }

  const handleAddShoppingItem = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = shoppingInput.trim()
    if (!clean) return
    const next: ShoppingItem[] = [
      ...shoppingList,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text: clean,
        checked: false,
      },
    ]
    persistShopping(next)
    setShoppingInput('')
  }

  const handleToggleShoppingItem = (id: string) => {
    persistShopping(
      shoppingList.map((item) => (item.id === id ? { ...item, checked: !item.checked } : item))
    )
  }

  const handleDeleteShoppingItem = (id: string) => {
    persistShopping(shoppingList.filter((item) => item.id !== id))
  }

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
    broadcastRates(updated)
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

  if (loading) return <div className="p-6 text-zinc-400 ios-ambient-bg min-h-dvh">Cargando...</div>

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

  const parsedCalcAmount = parseCommaNumber(calcAmount)
  const convertedCalcValue =
    parsedCalcAmount > 0 ? convertCurrency(parsedCalcAmount, fromCurr, toCurr, rates) : 0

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

  const notesModalNode = notesOpen ? (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 2147483640 }}
      className="isolate bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      onClick={() => setNotesOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="ios-glass-modal app-soft-enter w-full max-w-lg rounded-3xl p-5 max-h-[86dvh] flex flex-col text-white"
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="ios-section-title">Notas y listas</h3>
          <button
            type="button"
            onClick={() => setNotesOpen(false)}
            className="text-zinc-400 hover:text-white px-2"
          >
            ✕
          </button>
        </div>

        <div className="relative grid grid-cols-2 bg-white/[0.07] border border-white/10 p-1 rounded-xl mb-4 shrink-0">
          <div
            aria-hidden="true"
            className="ios-pill-thumb absolute top-1 bottom-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-white/95 shadow-sm"
            style={{ transform: `translateX(${notesTab === 'compras' ? '100%' : '0%'})` }}
          />
          <button
            type="button"
            onClick={() => setNotesTab('notas')}
            className={`relative z-10 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              notesTab === 'notas' ? 'text-zinc-950' : 'text-white/80 hover:text-white'
            }`}
          >
            Notas rápidas
          </button>
          <button
            type="button"
            onClick={() => setNotesTab('compras')}
            className={`relative z-10 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              notesTab === 'compras' ? 'text-zinc-950' : 'text-white/80 hover:text-white'
            }`}
          >
            Listas de compras
          </button>
        </div>

        <div key={notesTab} className="app-tab-sweep overflow-y-auto overscroll-contain space-y-3 pr-0.5">
          {notesTab === 'notas' ? (
            <>
              <form onSubmit={handleAddNote} className="flex gap-2">
                <input
                  type="text"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Escribe una nota rápida..."
                  className="flex-1 bg-white/[0.07] border border-white/12 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
                <button
                  type="submit"
                  className="bg-white/95 text-zinc-950 text-sm font-medium px-4 py-2.5 rounded-xl shrink-0"
                >
                  Agregar
                </button>
              </form>

              {quickNotes.length === 0 ? (
                <p className="text-sm text-zinc-400 text-center py-6">
                  Aún no tienes notas rápidas.
                </p>
              ) : (
                <div className="space-y-2">
                  {quickNotes.map((n) => (
                    <div
                      key={n.id}
                      className="bg-white/[0.05] border border-white/10 rounded-xl px-3.5 py-2.5 flex items-start justify-between gap-2"
                    >
                      <div>
                        <p className="text-sm text-zinc-100">{n.text}</p>
                        <p className="text-[11px] text-zinc-500 mt-0.5">{n.createdAt}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteNote(n.id)}
                        className="text-xs text-zinc-400 hover:text-red-400 px-1.5"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <form onSubmit={handleAddShoppingItem} className="flex gap-2">
                <input
                  type="text"
                  value={shoppingInput}
                  onChange={(e) => setShoppingInput(e.target.value)}
                  placeholder="Agregar producto a la lista..."
                  className="flex-1 bg-white/[0.07] border border-white/12 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
                <button
                  type="submit"
                  className="bg-white/95 text-zinc-950 text-sm font-medium px-4 py-2.5 rounded-xl shrink-0"
                >
                  Agregar
                </button>
              </form>

              {shoppingList.length === 0 ? (
                <p className="text-sm text-zinc-400 text-center py-6">
                  Tu lista de compras está vacía.
                </p>
              ) : (
                <div className="space-y-2">
                  {shoppingList.map((item) => (
                    <div
                      key={item.id}
                      className="bg-white/[0.05] border border-white/10 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleShoppingItem(item.id)}
                        className="flex items-center gap-2.5 text-left flex-1"
                      >
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center text-[10px] ${
                            item.checked
                              ? 'bg-emerald-400 border-emerald-400 text-zinc-950 font-bold'
                              : 'border-white/30 text-transparent'
                          }`}
                        >
                          ✓
                        </span>
                        <span
                          className={`text-sm ${
                            item.checked ? 'line-through text-zinc-500' : 'text-zinc-100'
                          }`}
                        >
                          {item.text}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteShoppingItem(item.id)}
                        className="text-xs text-zinc-400 hover:text-red-400 px-1.5"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  ) : null

  return (
    <div className="ios-ambient-bg min-h-dvh p-4 md:p-6 pb-28">
      <div className="mb-3">
        <h1 className="ios-page-title">Patrimonio total</h1>
      </div>

      <div className="flex items-center justify-between gap-2 mb-4">
        <SegmentedGlassControl
          ariaLabel="Moneda de visualización"
          options={currencyOptions}
          value={displayCurrency}
          onChange={handleChangeDisplayCurrency}
        />

        <button
          type="button"
          onClick={() => setNotesOpen(true)}
          className="ios-glass-surface hover:bg-white/10 text-zinc-100 text-xs font-medium px-3.5 py-2 rounded-xl transition-colors shrink-0 ml-auto"
        >
          Notas / Listas
        </button>
      </div>

      <div key={displayCurrency} className="app-tab-sweep mb-6">
        <p className="text-3xl md:text-4xl font-semibold tracking-tight text-white tabular-nums">
          {formatMoney(totalInDisplay, displayCurrency)}
        </p>
        <p className="text-sm text-zinc-400 mt-1">
          Disponible real: {formatMoney(realAvailableInDisplay, displayCurrency)}
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
        <div className="ios-glass-surface app-soft-enter rounded-2xl p-4">
          <p className="text-xs text-zinc-400">BS</p>
          <p className="text-lg md:text-xl font-semibold tabular-nums mt-1">{formatMoney(totalBs, 'BS')}</p>
        </div>
        <div className="ios-glass-surface app-soft-enter rounded-2xl p-4">
          <p className="text-xs text-zinc-400">USD</p>
          <p className="text-lg md:text-xl font-semibold tabular-nums mt-1">{formatMoney(totalUsd, 'USD')}</p>
        </div>
        <div className="ios-glass-surface app-soft-enter rounded-2xl p-4">
          <p className="text-xs text-zinc-400">USDT</p>
          <p className="text-lg md:text-xl font-semibold tabular-nums mt-1">{formatMoney(totalUsdt, 'USDT')}</p>
        </div>
        <div className="ios-glass-surface app-soft-enter rounded-2xl p-4">
          <p className="text-xs text-zinc-400">EUR</p>
          <p className="text-lg md:text-xl font-semibold tabular-nums mt-1">{formatMoney(totalEur, 'EUR')}</p>
        </div>
        <div className="ios-glass-surface app-soft-enter rounded-2xl p-4 col-span-2 sm:col-span-1">
          <p className="text-xs text-zinc-400">COP</p>
          <p className="text-lg md:text-xl font-semibold tabular-nums mt-1">{formatMoney(totalCop, 'COP')}</p>
        </div>
      </div>

      <div className="ios-glass-surface rounded-2xl p-4 mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="ios-section-title">Tasas de referencia</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 mt-2 text-sm text-zinc-200 tabular-nums">
              <span>1 USD = <strong>{rates.usdToBs.toFixed(2)} BS</strong> (BCV)</span>
              <span>1 EUR = <strong>{rates.eurToBs.toFixed(2)} BS</strong> (BCV)</span>
              <span>1 USD = <strong>{rates.usdToCop.toLocaleString('es-CO')} COP</strong> (TRM)</span>
              <span>1 USDT = <strong>{rates.usdtToBs.toFixed(2)} BS</strong></span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowRatesEditor(!showRatesEditor)}
            className="bg-white/10 hover:bg-white/15 border border-white/10 text-xs px-3 py-2 rounded-xl text-zinc-100 transition-colors"
          >
            {showRatesEditor ? 'Cerrar tasas' : 'Ajustar tasas'}
          </button>
        </div>

        {showRatesEditor && (
          <form onSubmit={handleSaveRates} className="app-soft-enter mt-4 pt-4 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">1 USD en BS (BCV)</label>
              <input
                type="number"
                step="any"
                value={usdBsInput}
                onChange={(e) => setUsdBsInput(e.target.value)}
                className="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-3 py-2 text-base outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">1 EUR en BS (BCV)</label>
              <input
                type="number"
                step="any"
                value={eurBsInput}
                onChange={(e) => setEurBsInput(e.target.value)}
                className="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-3 py-2 text-base outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">1 USD en COP (TRM)</label>
              <input
                type="number"
                step="any"
                value={usdCopInput}
                onChange={(e) => setUsdCopInput(e.target.value)}
                className="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-3 py-2 text-base outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">1 USDT en BS</label>
              <input
                type="number"
                step="any"
                value={usdtBsInput}
                onChange={(e) => setUsdtBsInput(e.target.value)}
                className="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-3 py-2 text-base outline-none"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
              <button
                type="submit"
                className="bg-white text-zinc-950 text-xs font-medium px-4 py-2 rounded-xl"
              >
                Guardar tasas
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="ios-glass-surface rounded-2xl p-4 mb-6">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="ios-section-title">Calculadora de conversión</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Miles con punto (.) y decimales con coma (,)
            </p>
          </div>
          <button
            type="button"
            onClick={handleSwapCurrencies}
            className="bg-white/10 hover:bg-white/15 border border-white/10 text-xs px-3 py-1.5 rounded-xl text-zinc-100 transition-colors"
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
              className="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-3 py-2.5 text-base outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">De</label>
            <select
              value={fromCurr}
              onChange={(e) => setFromCurr(e.target.value as Currency)}
              className="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-3 py-2.5 text-base outline-none"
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
              className="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-3 py-2.5 text-base outline-none"
            >
              {ALL_CURRENCIES.map((curr) => (
                <option key={curr} value={curr}>
                  {curr}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="bg-zinc-950/60 border border-white/10 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="text-xs text-zinc-400">
            {formatMoney(parsedCalcAmount, fromCurr)} equivalen aprox. a:
          </span>
          <span className="text-xl font-semibold tabular-nums text-white">
            {formatMoney(convertedCalcValue, toCurr)}
          </span>
        </div>
      </div>

      <div className="ios-glass-surface rounded-2xl p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="ios-section-title">Fondeo con tarjeta (USD → Binance)</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Calcula comisión del banco y comisión de recepción en Binance
            </p>
          </div>
          <SegmentedGlassControl
            ariaLabel="Modo de cálculo"
            options={cardModeOptions}
            value={cardMode}
            onChange={setCardMode}
            className="self-start sm:self-auto"
          />
        </div>

        <div key={cardMode} className="app-tab-sweep">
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
                className="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-3 py-2.5 text-base outline-none"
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
                className="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-3 py-2.5 text-base outline-none"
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
                className="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-3 py-2.5 text-base outline-none"
              />
            </div>
          </div>

          <div className="bg-zinc-950/60 border border-white/10 rounded-xl p-3.5 space-y-2 text-xs tabular-nums">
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
            <div className="pt-2 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-zinc-300 font-medium">Te cae neto en Binance:</span>
              <div className="sm:text-right">
                <p className="text-lg font-semibold text-emerald-400">
                  {formatMoney(netReceivedUsd, 'USD')}
                </p>
                <p className="text-[11px] text-zinc-400">
                  Ref. total tarjeta: {formatMoney(totalCardChargeUsd, 'USD')} · Eq. {formatMoney(netReceivedInBs, 'BS')}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <QuickAdd accounts={accounts} onSaved={loadData} />
      {mounted && notesModalNode ? createPortal(notesModalNode, document.body) : null}
    </div>
  )
}