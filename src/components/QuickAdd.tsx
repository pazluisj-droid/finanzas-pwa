'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '@/lib/supabase'
import InstitutionLogo from '@/components/InstitutionLogo'
import {
  DEFAULT_RATES,
  formatMoney,
  formatThousandsWithComma,
  normalizeCurrency,
  parseCommaNumber,
} from '@/lib/rates'
import type { Account, ExchangeRates } from '@/types'

interface Props {
  accounts: Account[]
  onSaved: () => void
}

interface SpeechRecognitionAlternativeLike {
  transcript: string
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike
}

interface SpeechRecognitionEventLike {
  results: {
    0: SpeechRecognitionResultLike
  }
}

interface SpeechRecognitionInstanceLike {
  lang: string
  onstart: (() => void) | null
  onend: (() => void) | null
  onresult: ((e: SpeechRecognitionEventLike) => void) | null
  start: () => void
}

type SpeechRecognitionConstructorLike = new () => SpeechRecognitionInstanceLike

type PagoMovilKind = 'P2P' | 'P2C'
type FxPurchaseKind = 'INTERVENCION' | 'MENUDEO' | 'MESA_CAMBIO'
type TxTab = 'gasto' | 'ingreso' | 'divisas'

const PM_FEE_RATES: Record<PagoMovilKind, number> = {
  P2P: 0.003,
  P2C: 0.015,
}

const FX_FEE_RATES: Record<FxPurchaseKind, number> = {
  INTERVENCION: 0.005,
  MENUDEO: 0.002,
  MESA_CAMBIO: 0.0025,
}

const DEFAULT_USD_BANK_FEE_PCT = 1.5
const TX_TABS: TxTab[] = ['gasto', 'ingreso', 'divisas']
const OPEN_ANIM_MS = 380
const CLOSE_ANIM_MS = 270

function getTodayIsoDate(): string {
  if (typeof window === 'undefined') return ''
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function sanitizeDecimalInput(raw: string): string {
  const normalized = raw.replace(/\s+/g, '').replace(/\./g, ',')
  let result = ''
  let seenSeparator = false

  for (const ch of normalized) {
    if (/\d/.test(ch)) {
      result += ch
    } else if (ch === ',' && !seenSeparator) {
      result += result.length === 0 ? '0,' : ','
      seenSeparator = true
    }
  }

  const parts = result.split(',')
  if (parts.length === 2) {
    return `${parts[0]},${parts[1].slice(0, 2)}`
  }
  return result
}

function stripAccountRolePrefix(rawName: string): string {
  return rawName.replace(/^\[(Banco|Efectivo|Billetera \/ Exchange|Tarjeta)\]\s*/i, '').trim()
}

function isUsdBankAccount(account?: Account): boolean {
  if (!account) return false
  if (normalizeCurrency(account.currency) !== 'USD') return false

  const rawType = String((account as unknown as { type?: string; kind?: string }).type || (account as unknown as { kind?: string }).kind || '')
    .trim()
    .toLowerCase()

  if (rawType === 'bank' || rawType === 'banco') return true
  if (rawType === 'cash' || rawType === 'efectivo' || rawType === 'wallet') return false

  return /^\[banco\]/i.test(account.name.trim())
}

function readExchangeRatesFromStorage(): ExchangeRates {
  let baseRates: ExchangeRates = { ...DEFAULT_RATES }
  try {
    const savedRaw = localStorage.getItem('app_exchange_rates')
    if (savedRaw) {
      const parsed = JSON.parse(savedRaw) as Partial<ExchangeRates>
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
    }
  } catch {}
  return baseRates
}

function getSuggestedRateForCurrency(curr: string, rates: ExchangeRates): number {
  const norm = normalizeCurrency(curr)
  if (norm === 'EUR') return rates.eurToBs
  if (norm === 'USDT') return rates.usdtToBs
  return rates.usdToBs
}

function formatRateInput(val: number): string {
  return val.toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export default function QuickAdd({ accounts, onSaved }: Props) {
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const [entered, setEntered] = useState(false)
  const [originOffset, setOriginOffset] = useState<{ x: number; y: number }>({ x: 140, y: 240 })

  const fabRef = useRef<HTMLButtonElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)
  const enterRafRef = useRef<number | null>(null)

  const [text, setText] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [txDate, setTxDate] = useState<string>('')
  const [selectedAccountId, setSelectedAccountId] = useState('')
  const [txType, setTxType] = useState<TxTab>('gasto')
  const [isPagoMovil, setIsPagoMovil] = useState(false)
  const [pmKind, setPmKind] = useState<PagoMovilKind>('P2P')
  const [listening, setListening] = useState(false)
  const [saving, setSaving] = useState(false)

  // Comisión por defecto en gastos desde cuentas bancarias en USD (editable por transacción)
  const [usdBankFeeEnabled, setUsdBankFeeEnabled] = useState(false)
  const [usdBankFeeInput, setUsdBankFeeInput] = useState('1,5')
  const usdBankFeeEditedRef = useRef(false)

  const [fxKind, setFxKind] = useState<FxPurchaseKind>('INTERVENCION')
  const [fxUsdInput, setFxUsdInput] = useState('100')
  const [fxRateInput, setFxRateInput] = useState('')
  const fxRateEditedRef = useRef(false)
  const [sourceAccountId, setSourceAccountId] = useState('')
  const [destAccountId, setDestAccountId] = useState('')

  const bsAccounts = accounts.filter((a) => normalizeCurrency(a.currency) === 'BS')
  const foreignAccounts = accounts.filter((a) => normalizeCurrency(a.currency) !== 'BS')

  const activeAccount = accounts.find((a) => a.id === selectedAccountId) || accounts[0]
  const activeCurrency = activeAccount ? normalizeCurrency(activeAccount.currency) : 'USD'
  const activeIsUsdBank = isUsdBankAccount(activeAccount)

  const srcAccountObj = accounts.find((a) => a.id === sourceAccountId) || bsAccounts[0] || accounts[0]
  const dstAccountObj =
    accounts.find((a) => a.id === destAccountId) ||
    foreignAccounts.find((a) => a.id !== srcAccountObj?.id) ||
    accounts.find((a) => a.id !== srcAccountObj?.id)
  const dstCurrLabel = dstAccountObj ? normalizeCurrency(dstAccountObj.currency) : 'USD'

  const clearTimers = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    if (enterRafRef.current !== null) {
      window.cancelAnimationFrame(enterRafRef.current)
      enterRafRef.current = null
    }
  }

  const resetFeeState = () => {
    setUsdBankFeeEnabled(false)
    setUsdBankFeeInput('1,5')
    usdBankFeeEditedRef.current = false
  }

  const openModal = () => {
    clearTimers()
    const rect = fabRef.current?.getBoundingClientRect()
    if (rect) {
      const fabCenterX = rect.left + rect.width / 2
      const fabCenterY = rect.top + rect.height / 2
      const viewportCenterX = window.innerWidth / 2
      const viewportCenterY = window.innerHeight / 2
      setOriginOffset({
        x: fabCenterX - viewportCenterX,
        y: fabCenterY - viewportCenterY,
      })
    }
    setTxDate(getTodayIsoDate())
    setClosing(false)
    setEntered(false)
    setOpen(true)
    enterRafRef.current = window.requestAnimationFrame(() => {
      enterRafRef.current = window.requestAnimationFrame(() => {
        setEntered(true)
      })
    })
  }

  const closeModal = () => {
    if (!open || closing) return
    clearTimers()
    setClosing(true)
    setEntered(false)
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false)
      setClosing(false)
      closeTimerRef.current = null
    }, CLOSE_ANIM_MS)
  }

  useEffect(() => {
    setMounted(true)
    setTxDate(getTodayIsoDate())
    return () => clearTimers()
  }, [])

  useEffect(() => {
    if (!open) return
    if (!txDate) {
      setTxDate(getTodayIsoDate())
    }
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [open, txDate])

  useEffect(() => {
    if (!open) {
      fxRateEditedRef.current = false
      return
    }

    const syncFromRates = () => {
      if (fxRateEditedRef.current) return
      const currentRates = readExchangeRatesFromStorage()
      const targetCurr = dstAccountObj?.currency || 'USD'
      setFxRateInput(formatRateInput(getSuggestedRateForCurrency(targetCurr, currentRates)))
    }

    syncFromRates()

    window.addEventListener('storage', syncFromRates)
    window.addEventListener('app-rates-updated', syncFromRates)
    return () => {
      window.removeEventListener('storage', syncFromRates)
      window.removeEventListener('app-rates-updated', syncFromRates)
    }
  }, [open, dstAccountObj?.currency])

  useEffect(() => {
    if (!open) return

    if (!selectedAccountId && accounts.length > 0) {
      setSelectedAccountId((bsAccounts[0] || accounts[0]).id)
    }

    if (!sourceAccountId && accounts.length > 0) {
      setSourceAccountId((bsAccounts[0] || accounts[0]).id)
    }

    if (!destAccountId) {
      const usdAcc = foreignAccounts.find((a) => normalizeCurrency(a.currency) === 'USD')
      setDestAccountId(usdAcc?.id || foreignAccounts[0]?.id || accounts[0]?.id || '')
    }
  }, [open, accounts, selectedAccountId, sourceAccountId, destAccountId, bsAccounts, foreignAccounts])

  // Sincroniza el 1,5% por defecto solo cuando es gasto en cuenta bancaria USD
  useEffect(() => {
    if (!open) return

    if (txType === 'gasto' && activeIsUsdBank) {
      setUsdBankFeeEnabled(true)
      if (!usdBankFeeEditedRef.current) {
        setUsdBankFeeInput('1,5')
      }
    } else {
      setUsdBankFeeEnabled(false)
      if (!activeIsUsdBank) {
        usdBankFeeEditedRef.current = false
        setUsdBankFeeInput('1,5')
      }
    }
  }, [open, txType, activeAccount?.id, activeIsUsdBank])

  useEffect(() => {
    if (/\b(intervenci[oó]n|menudeo|mesa(\s+de)?\s*cambio|comprar\s+d[oó]lares|divisas?)\b/i.test(text)) {
      setTxType('divisas')
      if (/\b(mesa(\s+de)?\s*cambio)\b/i.test(text)) setFxKind('MESA_CAMBIO')
      else if (/\b(menudeo|efectivo|taquilla)\b/i.test(text)) setFxKind('MENUDEO')
      else if (/\b(intervenci[oó]n|electr[oó]nic[oa]s?)\b/i.test(text)) setFxKind('INTERVENCION')
      return
    }

    if (/\b(pago\s*m[oó]vil|pm|p2p|p2c)\b/i.test(text)) {
      setIsPagoMovil(true)
      setTxType('gasto')
      if (/\bp2c\b/i.test(text)) setPmKind('P2C')
      else if (/\bp2p\b/i.test(text)) setPmKind('P2P')
    }
  }, [text])

  const getFxMeta = (kind: FxPurchaseKind) => {
    if (kind === 'MESA_CAMBIO') return { feeRate: FX_FEE_RATES.MESA_CAMBIO, pctLabel: '0,25%', labelShort: 'Mesa de cambio' }
    if (kind === 'MENUDEO') return { feeRate: FX_FEE_RATES.MENUDEO, pctLabel: '0,2%', labelShort: 'Menudeo' }
    return { feeRate: FX_FEE_RATES.INTERVENCION, pctLabel: '0,5%', labelShort: 'Intervención' }
  }

  const saveFxPurchase = async () => {
    const usdPurchased = parseCommaNumber(fxUsdInput)
    const rateUsed = parseCommaNumber(fxRateInput)
    const srcAcc = accounts.find((a) => a.id === sourceAccountId) || bsAccounts[0] || accounts[0]
    const dstAcc =
      accounts.find((a) => a.id === destAccountId) ||
      foreignAccounts.find((a) => a.id !== srcAcc?.id) ||
      accounts.find((a) => a.id !== srcAcc?.id)

    if (!srcAcc || !dstAcc || srcAcc.id === dstAcc.id || usdPurchased <= 0 || rateUsed <= 0) {
      alert('Verifica las cuentas origen/destino, el monto y la tasa.')
      return
    }

    setSaving(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      const fxMeta = getFxMeta(fxKind)
      const baseBs = Number((usdPurchased * rateUsed).toFixed(2))
      const feeBs = Number((baseBs * fxMeta.feeRate).toFixed(2))
      const totalBsDebited = Number((baseBs + feeBs).toFixed(2))
      const dstCurr = normalizeCurrency(dstAcc.currency)
      const customNote = text.trim() || `${fxMeta.labelShort} ${usdPurchased} ${dstCurr}`
      const encodedNote = `[FX|kind=${fxKind}|usd=${usdPurchased}|dstCurr=${dstCurr}|rate=${rateUsed}|baseBs=${baseBs}|feeBs=${feeBs}|totalBs=${totalBsDebited}|src=${encodeURIComponent(srcAcc.name)}|dst=${encodeURIComponent(dstAcc.name)}] ${customNote}`

      const { error: txError } = await supabase.from('transactions').insert({
        user_id: user.id,
        account_id: srcAcc.id,
        type: 'gasto',
        amount: totalBsDebited,
        note: encodedNote,
        date: txDate || getTodayIsoDate(),
      })
      if (txError) return alert(txError.message)

      await Promise.all([
        supabase.from('accounts').update({ balance: Number((Number(srcAcc.balance) - totalBsDebited).toFixed(2)) }).eq('id', srcAcc.id),
        supabase.from('accounts').update({ balance: Number((Number(dstAcc.balance) + usdPurchased).toFixed(2)) }).eq('id', dstAcc.id),
      ])

      setText('')
      setAmountInput('')
      setTxDate(getTodayIsoDate())
      setTxType('gasto')
      resetFeeState()
      fxRateEditedRef.current = false
      closeModal()
      onSaved()
    } finally {
      setSaving(false)
    }
  }

  const save = async () => {
    if (txType === 'divisas') return saveFxPurchase()
    if (saving) return

    const baseAmount = Number(parseCommaNumber(amountInput).toFixed(2))
    if (!activeAccount || baseAmount <= 0) {
      alert('Selecciona una cuenta e ingresa un monto válido mayor a 0.')
      return
    }

    setSaving(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      const applyPm = txType === 'gasto' && isPagoMovil
      const pmFeeRate = PM_FEE_RATES[pmKind]
      const pmFeeAmount = applyPm ? Number((baseAmount * pmFeeRate).toFixed(2)) : 0

      const applyUsdBankFee = txType === 'gasto' && usdBankFeeEnabled
      const rawUsdFeePct = parseCommaNumber(usdBankFeeInput)
      const usdFeePct = applyUsdBankFee ? Math.max(0, rawUsdFeePct) : 0
      const usdFeeAmount = applyUsdBankFee ? Number((baseAmount * (usdFeePct / 100)).toFixed(2)) : 0

      const totalFeeAmount = Number((pmFeeAmount + usdFeeAmount).toFixed(2))
      const totalAmount = Number((baseAmount + totalFeeAmount).toFixed(2))

      const defaultConcept = applyPm
        ? `Pago Móvil ${pmKind}`
        : txType === 'gasto'
          ? 'Gasto'
          : 'Ingreso'
      const cleanConcept = text.trim() || defaultConcept

      const tags: string[] = []
      if (applyPm) {
        tags.push(`PM|kind=${pmKind}|base=${baseAmount}|fee=${pmFeeAmount}|total=${totalAmount}|curr=${activeCurrency}`)
      }
      if (applyUsdBankFee && usdFeePct > 0) {
        tags.push(`USD_FEE|pct=${usdFeePct}|base=${baseAmount}|fee=${usdFeeAmount}|total=${totalAmount}`)
      }

      const finalNote = tags.length > 0 ? `[${tags.join('][')}] ${cleanConcept}` : cleanConcept

      const { error: txError } = await supabase.from('transactions').insert({
        user_id: user.id,
        account_id: activeAccount.id,
        type: txType,
        amount: totalAmount,
        note: finalNote,
        date: txDate || getTodayIsoDate(),
      })
      if (txError) return alert(txError.message)

      const newBalance =
        txType === 'gasto'
          ? Number((Number(activeAccount.balance) - totalAmount).toFixed(2))
          : Number((Number(activeAccount.balance) + totalAmount).toFixed(2))

      await supabase.from('accounts').update({ balance: newBalance }).eq('id', activeAccount.id)

      setText('')
      setAmountInput('')
      setTxDate(getTodayIsoDate())
      setTxType('gasto')
      setIsPagoMovil(false)
      setPmKind('P2P')
      resetFeeState()
      fxRateEditedRef.current = false
      closeModal()
      onSaved()
    } finally {
      setSaving(false)
    }
  }

  const startVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionConstructorLike
      webkitSpeechRecognition?: SpeechRecognitionConstructorLike
    }
    const SpeechRecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition
    if (!SpeechRecognitionCtor) return alert('Voz no disponible en este navegador')

    const rec = new SpeechRecognitionCtor()
    rec.lang = 'es-VE'
    rec.onstart = () => setListening(true)
    rec.onend = () => setListening(false)
    rec.onresult = (e: SpeechRecognitionEventLike) => setText(e.results[0][0].transcript)
    rec.start()
  }

  const activeTabIndex = TX_TABS.indexOf(txType)
  const isExpanded = open && !closing && entered

  const fxUsdVal = parseCommaNumber(fxUsdInput)
  const fxRateVal = parseCommaNumber(fxRateInput)
  const fxMeta = getFxMeta(fxKind)
  const fxBaseBs = Number((fxUsdVal * fxRateVal).toFixed(2))
  const fxFeeBs = Number((fxBaseBs * fxMeta.feeRate).toFixed(2))
  const fxTotalBs = Number((fxBaseBs + fxFeeBs).toFixed(2))

  const baseAmountPreview = parseCommaNumber(amountInput)
  const applyPmPreview = txType === 'gasto' && isPagoMovil
  const pmFeePctLabel = pmKind === 'P2C' ? '1,5%' : '0,3%'
  const pmFeeAmount = applyPmPreview ? Number((baseAmountPreview * PM_FEE_RATES[pmKind]).toFixed(2)) : 0

  const applyUsdBankFeePreview = txType === 'gasto' && usdBankFeeEnabled
  const usdFeePctPreview = applyUsdBankFeePreview ? Math.max(0, parseCommaNumber(usdBankFeeInput)) : 0
  const usdFeeAmountPreview = applyUsdBankFeePreview
    ? Number((baseAmountPreview * (usdFeePctPreview / 100)).toFixed(2))
    : 0

  const totalFeePreview = Number((pmFeeAmount + usdFeeAmountPreview).toFixed(2))
  const finalAmountPreview = Number((baseAmountPreview + totalFeePreview).toFixed(2))

  const sweepTranslateX = Math.max(40, Math.min(220, originOffset.x * 0.72))
  const sweepTranslateY = Math.max(90, Math.min(340, originOffset.y * 0.78))
  const animDuration = closing ? CLOSE_ANIM_MS : OPEN_ANIM_MS
  const animEasing = closing
    ? 'cubic-bezier(0.36, 0, 0.66, -0.56)'
    : 'cubic-bezier(0.16, 1, 0.3, 1)'

  const modalNode = open ? (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2147483640,
        opacity: isExpanded ? 1 : 0,
        transition: `opacity ${closing ? CLOSE_ANIM_MS : 260}ms ease-out`,
      }}
      className="isolate bg-black/75 backdrop-blur-md flex items-center justify-center min-h-full p-4"
      onClick={closeModal}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          transformOrigin: '88% 92%',
          transform: isExpanded
            ? 'translate3d(0, 0, 0) scaleX(1) scaleY(1) skewY(0deg)'
            : `translate3d(${sweepTranslateX}px, ${sweepTranslateY}px, 0) scaleX(0.46) scaleY(0.16) skewY(-4deg)`,
          opacity: isExpanded ? 1 : 0,
          transition: `transform ${animDuration}ms ${closing ? 'cubic-bezier(0.4, 0, 0.85, 0.3)' : animEasing}, opacity ${closing ? 180 : 240}ms ease-out`,
          willChange: 'transform, opacity',
        }}
        className="ios-glass-modal rounded-3xl w-full max-w-lg p-5 max-h-[88dvh] overflow-y-auto overscroll-contain text-white"
      >
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-lg font-medium">Registro rápido</h3>
          <button type="button" onClick={closeModal} className="text-zinc-400 hover:text-white px-2">
            ✕
          </button>
        </div>

        <div className="relative grid grid-cols-3 bg-white/[0.07] border border-white/10 p-1 rounded-xl mb-4">
          <div
            aria-hidden="true"
            className="ios-pill-thumb absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-lg bg-white/95 shadow-sm"
            style={{ transform: `translateX(${activeTabIndex * 100}%)` }}
          />
          <button
            type="button"
            onClick={() => setTxType('gasto')}
            className={`relative z-10 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              txType === 'gasto' ? 'text-red-600' : 'text-white/80 hover:text-white'
            }`}
          >
            - Gasto
          </button>
          <button
            type="button"
            onClick={() => {
              setTxType('ingreso')
              setIsPagoMovil(false)
              setUsdBankFeeEnabled(false)
            }}
            className={`relative z-10 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              txType === 'ingreso' ? 'text-emerald-700' : 'text-white/80 hover:text-white'
            }`}
          >
            + Ingreso
          </button>
          <button
            type="button"
            onClick={() => {
              setTxType('divisas')
              setIsPagoMovil(false)
              setUsdBankFeeEnabled(false)
            }}
            className={`relative z-10 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              txType === 'divisas' ? 'text-sky-700' : 'text-white/80 hover:text-white'
            }`}
          >
            ⇄ Divisas
          </button>
        </div>

        {txType === 'divisas' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'INTERVENCION', title: 'Intervención', sub: '0,5% · Elect.' },
                  { id: 'MENUDEO', title: 'Menudeo', sub: '0,2% · Efect.' },
                  { id: 'MESA_CAMBIO', title: 'Mesa cambio', sub: '0,25% · Elect.' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFxKind(item.id)}
                  className={`p-2 rounded-xl border text-left transition-colors ${
                    fxKind === item.id
                      ? 'bg-sky-400/20 border-sky-400/70 text-white'
                      : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <p className="text-[11px] font-medium leading-tight">{item.title}</p>
                  <p className="text-[10px] text-zinc-400 mt-0.5">{item.sub}</p>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="min-w-0">
                <label className="block text-[11px] text-zinc-400 mb-1">Monto a comprar ({dstCurrLabel})</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={fxUsdInput}
                  onChange={(e) => setFxUsdInput(formatThousandsWithComma(e.target.value))}
                  className="w-full min-w-0 max-w-full bg-white/[0.07] border border-white/12 rounded-xl px-3 py-2.5 text-sm outline-none"
                />
              </div>
              <div className="min-w-0">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] text-zinc-400">Tasa (BS por {dstCurrLabel})</label>
                  <button
                    type="button"
                    onClick={() => {
                      fxRateEditedRef.current = false
                      const currentRates = readExchangeRatesFromStorage()
                      setFxRateInput(formatRateInput(getSuggestedRateForCurrency(dstCurrLabel, currentRates)))
                    }}
                    className="text-[10px] text-sky-300 hover:text-sky-200 underline"
                  >
                    Sync Inicio
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  value={fxRateInput}
                  onChange={(e) => {
                    fxRateEditedRef.current = true
                    setFxRateInput(formatThousandsWithComma(e.target.value))
                  }}
                  className="w-full min-w-0 max-w-full bg-white/[0.07] border border-white/12 rounded-xl px-3 py-2.5 text-sm outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="min-w-0">
                <label className="block text-[11px] text-zinc-400 mb-1">Debitar BS desde cuenta:</label>
                <div className="flex items-center gap-2 min-w-0">
                  {srcAccountObj && (
                    <div className="shrink-0">
                      <InstitutionLogo name={stripAccountRolePrefix(srcAccountObj.name)} size="sm" />
                    </div>
                  )}
                  <select
                    value={sourceAccountId}
                    onChange={(e) => setSourceAccountId(e.target.value)}
                    className="w-full min-w-0 bg-[#1a1d26] border border-white/12 rounded-xl px-3 py-2.5 text-sm outline-none"
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {stripAccountRolePrefix(acc.name)} ({normalizeCurrency(acc.currency)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] text-zinc-400 mb-1">Sumar divisa en cuenta:</label>
                <div className="flex items-center gap-2 min-w-0">
                  {dstAccountObj && (
                    <div className="shrink-0">
                      <InstitutionLogo name={stripAccountRolePrefix(dstAccountObj.name)} size="sm" />
                    </div>
                  )}
                  <select
                    value={destAccountId}
                    onChange={(e) => {
                      fxRateEditedRef.current = false
                      setDestAccountId(e.target.value)
                    }}
                    className="w-full min-w-0 bg-[#1a1d26] border border-white/12 rounded-xl px-3 py-2.5 text-sm outline-none"
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {stripAccountRolePrefix(acc.name)} ({normalizeCurrency(acc.currency)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="min-w-0 overflow-hidden">
                <label className="block text-[11px] text-zinc-400 mb-1">Fecha</label>
                <input
                  type="date"
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value || getTodayIsoDate())}
                  className="block w-full min-w-0 max-w-full appearance-none bg-[#1a1d26] border border-white/12 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] text-zinc-400 mb-1">Nota opcional</label>
                <input
                  type="text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Ej. Compra mesa de cambio"
                  className="w-full min-w-0 max-w-full bg-white/[0.07] border border-white/12 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
              </div>
            </div>

            <div className="bg-white/[0.04] border border-white/10 rounded-xl p-3 text-xs space-y-1.5 tabular-nums">
              <div className="flex justify-between text-zinc-400">
                <span>Monto base en BS:</span>
                <span className="text-zinc-200">{formatMoney(fxBaseBs, 'BS')}</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Comisión {fxMeta.pctLabel}:</span>
                <span className="text-amber-300">+{formatMoney(fxFeeBs, 'BS')}</span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-white/10 font-medium">
                <span className="text-zinc-200">Total a debitar en BS:</span>
                <span className="text-red-400">{formatMoney(fxTotalBs, 'BS')}</span>
              </div>
              <div className="flex justify-between font-medium">
                <span className="text-zinc-200">Acreditado en destino:</span>
                <span className="text-emerald-400">+{formatMoney(fxUsdVal, dstCurrLabel)}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={saveFxPurchase}
              disabled={saving}
              className="w-full bg-white/95 text-zinc-950 rounded-xl py-3 font-medium disabled:opacity-50"
            >
              {saving ? 'Registrando compra...' : 'Registrar compra de divisas'}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {txType === 'gasto' && (
              <div className="bg-white/[0.05] border border-white/10 rounded-xl px-3.5 py-2.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-zinc-200">Pago Móvil</p>
                    <p className="text-[11px] text-zinc-400">P2P: 0,3% · P2C (comercio): 1,5%</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPagoMovil(!isPagoMovil)}
                    className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                      isPagoMovil ? 'bg-amber-400 text-zinc-950' : 'bg-white/[0.06] text-zinc-300 border border-white/10'
                    }`}
                  >
                    {isPagoMovil ? 'Activado' : 'Activar'}
                  </button>
                </div>

                {isPagoMovil && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPmKind('P2P')}
                      className={`py-1.5 rounded-lg text-xs font-medium ${
                        pmKind === 'P2P' ? 'bg-white/95 text-zinc-950' : 'bg-white/[0.05] text-zinc-300 border border-white/10'
                      }`}
                    >
                      P2P (0,3%)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPmKind('P2C')}
                      className={`py-1.5 rounded-lg text-xs font-medium ${
                        pmKind === 'P2C' ? 'bg-white/95 text-zinc-950' : 'bg-white/[0.05] text-zinc-300 border border-white/10'
                      }`}
                    >
                      P2C (1,5%)
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="min-w-0">
              <label className="block text-[11px] text-zinc-400 mb-1">
                {txType === 'gasto' ? 'Cargar a cuenta / banco' : 'Abonar en cuenta / banco'}
              </label>
              <div className="flex items-center gap-2 min-w-0">
                {activeAccount && (
                  <div className="shrink-0">
                    <InstitutionLogo name={stripAccountRolePrefix(activeAccount.name)} size="sm" />
                  </div>
                )}
                <select
                  value={activeAccount?.id || ''}
                  onChange={(e) => setSelectedAccountId(e.target.value)}
                  className="w-full min-w-0 bg-[#1a1d26] border border-white/12 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {stripAccountRolePrefix(acc.name)} ({normalizeCurrency(acc.currency)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {txType === 'gasto' && activeIsUsdBank && (
              <div className="bg-amber-400/[0.08] border border-amber-300/25 rounded-xl px-3.5 py-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-amber-200">Comisión bancaria USD</p>
                    <p className="text-[11px] text-zinc-400">Por defecto 1,5% · Editable por transacción</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUsdBankFeeEnabled((prev) => !prev)}
                    className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                      usdBankFeeEnabled
                        ? 'bg-amber-400 text-zinc-950'
                        : 'bg-white/[0.06] text-zinc-300 border border-white/10'
                    }`}
                  >
                    {usdBankFeeEnabled ? 'Aplicada' : 'Omitir'}
                  </button>
                </div>

                {usdBankFeeEnabled && (
                  <div className="flex items-center gap-2 pt-0.5">
                    <label className="text-[11px] text-zinc-300 shrink-0">Porcentaje (%):</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={usdBankFeeInput}
                      onChange={(e) => {
                        usdBankFeeEditedRef.current = true
                        setUsdBankFeeInput(sanitizeDecimalInput(e.target.value))
                      }}
                      className="w-24 bg-[#141720] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        usdBankFeeEditedRef.current = false
                        setUsdBankFeeInput(String(DEFAULT_USD_BANK_FEE_PCT).replace('.', ','))
                      }}
                      className="text-[11px] text-amber-300 hover:text-amber-200 underline ml-auto"
                    >
                      Restaurar 1,5%
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="min-w-0">
                <label className="block text-[11px] text-zinc-400 mb-1">Monto ({activeCurrency})</label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={amountInput}
                  onChange={(e) => setAmountInput(sanitizeDecimalInput(e.target.value))}
                  className="w-full min-w-0 max-w-full bg-white/[0.07] border border-white/12 rounded-xl px-4 py-2.5 text-base outline-none"
                />
              </div>
              <div className="min-w-0 overflow-hidden">
                <label className="block text-[11px] text-zinc-400 mb-1">Fecha</label>
                <input
                  type="date"
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value || getTodayIsoDate())}
                  className="block w-full min-w-0 max-w-full appearance-none bg-[#1a1d26] border border-white/12 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
              </div>
            </div>

            <div className="min-w-0">
              <label className="block text-[11px] text-zinc-400 mb-1">Concepto o descripción</label>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Ej: Farmacia, café, pago de servicio..."
                inputMode="text"
                className="w-full min-w-0 max-w-full bg-white/[0.07] border border-white/12 rounded-xl px-4 py-3 text-sm min-h-[76px] outline-none resize-none"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={startVoice}
                className={`px-4 py-3 rounded-xl border border-white/10 ${
                  listening ? 'bg-red-600 text-white' : 'bg-white/[0.07] text-zinc-200 hover:bg-white/10'
                }`}
              >
                {listening ? 'Escuchando...' : '🎙️ Voz'}
              </button>
              <button
                type="button"
                onClick={save}
                disabled={saving}
                className="flex-1 bg-white/95 text-zinc-950 rounded-xl py-3 font-medium disabled:opacity-50"
              >
                {saving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>

            {baseAmountPreview > 0 && (
              <div className="text-xs text-zinc-400 pt-1 space-y-1 tabular-nums">
                <p>
                  Se {txType === 'gasto' ? 'debitará de' : 'sumará en'}{' '}
                  <span className="text-zinc-200">{activeAccount?.name || 'Sin cuenta'}</span>:{' '}
                  <span className="text-zinc-200">
                    {formatMoney(finalAmountPreview, activeCurrency)}
                  </span>
                </p>
                {applyPmPreview && (
                  <p className="text-amber-300">
                    Pago Móvil {pmKind}: {formatMoney(baseAmountPreview, activeCurrency)} + Comisión{' '}
                    {pmFeePctLabel} ({formatMoney(pmFeeAmount, activeCurrency)})
                  </p>
                )}
                {applyUsdBankFeePreview && usdFeePctPreview > 0 && (
                  <p className="text-amber-300">
                    Comisión banco USD ({usdFeePctPreview.toLocaleString('es-VE')}%): +
                    {formatMoney(usdFeeAmountPreview, activeCurrency)} · Total:{' '}
                    <strong>{formatMoney(finalAmountPreview, activeCurrency)}</strong>
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  ) : null

  const showCloseIcon = open && !closing

  const fabNode = (
    <button
      ref={fabRef}
      type="button"
      onClick={() => (showCloseIcon ? closeModal() : openModal())}
      aria-label={showCloseIcon ? 'Cerrar registro rápido' : 'Registro rápido'}
      aria-hidden={showCloseIcon}
      tabIndex={showCloseIcon ? -1 : 0}
      style={{
        position: 'fixed',
        right: '20px',
        left: 'auto',
        bottom: 'calc(88px + env(safe-area-inset-bottom, 0px))',
        zIndex: 40,
        touchAction: 'manipulation',
        pointerEvents: showCloseIcon ? 'none' : 'auto',
        transform: 'translateZ(0)',
      }}
      className={`rounded-full w-14 h-14 shadow-2xl flex items-center justify-center transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        showCloseIcon
          ? 'bg-white/25 text-white/70 opacity-30 scale-95 shadow-none'
          : 'bg-white/95 text-zinc-950 hover:bg-white opacity-100 scale-100 active:scale-95'
      }`}
    >
      <span
        aria-hidden="true"
        className={`inline-block text-2xl leading-none font-light transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          showCloseIcon ? 'rotate-45' : 'rotate-0'
        }`}
      >
        +
      </span>
    </button>
  )

  if (!mounted) return null

  return (
    <>
      {createPortal(fabNode, document.body)}
      {modalNode ? createPortal(modalNode, document.body) : null}
    </>
  )
}