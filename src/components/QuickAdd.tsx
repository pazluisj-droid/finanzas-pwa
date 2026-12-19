'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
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

const PM_FEE_RATES: Record<PagoMovilKind, number> = {
  P2P: 0.003, // 0.3%
  P2C: 0.015, // 1.5%
}

const FX_FEE_RATES: Record<FxPurchaseKind, number> = {
  INTERVENCION: 0.005, // 0.5% electrónica
  MENUDEO: 0.002, // 0.2% efectivo
  MESA_CAMBIO: 0.0025, // 0.25% electrónica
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

export default function QuickAdd({ accounts, onSaved }: Props) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [selectedAccountId, setSelectedAccountId] = useState('')
  const [txType, setTxType] = useState<'gasto' | 'ingreso' | 'divisas'>('gasto')
  const [isPagoMovil, setIsPagoMovil] = useState(false)
  const [pmKind, setPmKind] = useState<PagoMovilKind>('P2P')
  const [listening, setListening] = useState(false)
  const [saving, setSaving] = useState(false)

  // Estados dedicados para compra de divisas (Intervención 0,5% / Menudeo 0,2% / Mesa de cambio 0,25%)
  const [fxKind, setFxKind] = useState<FxPurchaseKind>('INTERVENCION')
  const [fxUsdInput, setFxUsdInput] = useState('100')
  const [fxRateInput, setFxRateInput] = useState('')
  const [sourceAccountId, setSourceAccountId] = useState('')
  const [destAccountId, setDestAccountId] = useState('')

  const bsAccounts = accounts.filter((a) => normalizeCurrency(a.currency) === 'BS')
  const foreignAccounts = accounts.filter((a) => normalizeCurrency(a.currency) !== 'BS')

  useEffect(() => {
    if (!open) return

    let initialRate = DEFAULT_RATES.usdToBs
    const savedRaw = localStorage.getItem('app_exchange_rates')
    if (savedRaw) {
      try {
        const parsed = JSON.parse(savedRaw) as Partial<ExchangeRates>
        if (Number(parsed.usdToBs) > 0) {
          initialRate = Number(parsed.usdToBs)
        }
      } catch {}
    }

    setFxRateInput(
      initialRate.toLocaleString('es-VE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    )

    if (!selectedAccountId && accounts.length > 0) {
      const defaultAcc = bsAccounts[0] || accounts[0]
      setSelectedAccountId(defaultAcc.id)
    }

    if (!sourceAccountId && bsAccounts.length > 0) {
      setSourceAccountId(bsAccounts[0].id)
    } else if (!sourceAccountId && accounts.length > 0) {
      setSourceAccountId(accounts[0].id)
    }

    if (!destAccountId) {
      const usdAcc = foreignAccounts.find((a) => normalizeCurrency(a.currency) === 'USD')
      setDestAccountId(usdAcc?.id || foreignAccounts[0]?.id || accounts[0]?.id || '')
    }
  }, [open, accounts])

  const detectPagoMovilInText = (input: string) =>
    /\b(pago\s*m[oó]vil|pm|p2p|p2c)\b/i.test(input)

  const detectPmKindInText = (input: string): PagoMovilKind | null => {
    if (/\bp2c\b/i.test(input)) return 'P2C'
    if (/\bp2p\b/i.test(input)) return 'P2P'
    return null
  }

  const detectFxKindInText = (input: string): FxPurchaseKind | null => {
    if (/\b(mesa(\s+de)?\s*cambio)\b/i.test(input)) return 'MESA_CAMBIO'
    if (/\b(menudeo|efectivo|taquilla)\b/i.test(input)) return 'MENUDEO'
    if (/\b(intervenci[oó]n|electr[oó]nic[oa]s?)\b/i.test(input)) return 'INTERVENCION'
    return null
  }

  useEffect(() => {
    if (/\b(intervenci[oó]n|menudeo|mesa(\s+de)?\s*cambio|comprar\s+d[oó]lares|divisas?)\b/i.test(text)) {
      setTxType('divisas')
      const detectedFx = detectFxKindInText(text)
      if (detectedFx) setFxKind(detectedFx)
      return
    }

    if (detectPagoMovilInText(text)) {
      setIsPagoMovil(true)
      setTxType('gasto')
      const detectedKind = detectPmKindInText(text)
      if (detectedKind) {
        setPmKind(detectedKind)
      }
    }
  }, [text])

  const activeAccount =
    accounts.find((a) => a.id === selectedAccountId) || accounts[0]
  const activeCurrency = activeAccount
    ? normalizeCurrency(activeAccount.currency)
    : 'USD'

  const getFxMeta = (kind: FxPurchaseKind) => {
    if (kind === 'MESA_CAMBIO') {
      return { feeRate: FX_FEE_RATES.MESA_CAMBIO, pctLabel: '0,25%', labelShort: 'Mesa de cambio' }
    }
    if (kind === 'MENUDEO') {
      return { feeRate: FX_FEE_RATES.MENUDEO, pctLabel: '0,2%', labelShort: 'Menudeo' }
    }
    return { feeRate: FX_FEE_RATES.INTERVENCION, pctLabel: '0,5%', labelShort: 'Intervención' }
  }

  const saveFxPurchase = async () => {
    const usdPurchased = parseCommaNumber(fxUsdInput)
    const rateUsed = parseCommaNumber(fxRateInput)

    const srcAcc =
      accounts.find((a) => a.id === sourceAccountId) ||
      bsAccounts[0] ||
      accounts[0]

    const dstAcc =
      accounts.find((a) => a.id === destAccountId) ||
      foreignAccounts.find((a) => a.id !== srcAcc?.id) ||
      accounts.find((a) => a.id !== srcAcc?.id)

    if (!srcAcc || !dstAcc || srcAcc.id === dstAcc.id) {
      alert('Selecciona una cuenta origen (BS) y una cuenta destino distinta para la divisa.')
      return
    }

    if (usdPurchased <= 0 || rateUsed <= 0) {
      alert('Ingresa un monto en USD y una tasa válidos.')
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
        date: new Date().toISOString().split('T')[0],
      })

      if (txError) {
        alert(txError.message)
        return
      }

      const nextSrcBalance = Number((Number(srcAcc.balance) - totalBsDebited).toFixed(2))
      const nextDstBalance = Number((Number(dstAcc.balance) + usdPurchased).toFixed(2))

      const [{ error: srcErr }, { error: dstErr }] = await Promise.all([
        supabase.from('accounts').update({ balance: nextSrcBalance }).eq('id', srcAcc.id),
        supabase.from('accounts').update({ balance: nextDstBalance }).eq('id', dstAcc.id),
      ])

      if (srcErr || dstErr) {
        alert(srcErr?.message || dstErr?.message || 'Error actualizando saldos.')
        return
      }

      setText('')
      setAmountInput('')
      setTxType('gasto')
      setOpen(false)
      onSaved()
    } finally {
      setSaving(false)
    }
  }

  const save = async () => {
    if (txType === 'divisas') {
      await saveFxPurchase()
      return
    }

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
      const feeRate = PM_FEE_RATES[pmKind]
      const feeAmount = applyPm ? Number((baseAmount * feeRate).toFixed(2)) : 0
      const totalAmount = Number((baseAmount + feeAmount).toFixed(2))

      const cleanConcept =
        text.trim() || (applyPm ? `Pago Móvil ${pmKind}` : txType === 'gasto' ? 'Gasto' : 'Ingreso')

      const finalNote = applyPm
        ? `[PM|kind=${pmKind}|base=${baseAmount}|fee=${feeAmount}|total=${totalAmount}|curr=${activeCurrency}] ${cleanConcept}`
        : cleanConcept

      const { error: txError } = await supabase.from('transactions').insert({
        user_id: user.id,
        account_id: activeAccount.id,
        type: txType,
        amount: totalAmount,
        note: finalNote,
        date: new Date().toISOString().split('T')[0],
      })

      if (txError) {
        alert(txError.message)
        return
      }

      const currentBalance = Number(activeAccount.balance)
      const newBalance =
        txType === 'gasto'
          ? Number((currentBalance - totalAmount).toFixed(2))
          : Number((currentBalance + totalAmount).toFixed(2))

      const { error: accError } = await supabase
        .from('accounts')
        .update({ balance: newBalance })
        .eq('id', activeAccount.id)

      if (accError) {
        alert(accError.message)
        return
      }

      setText('')
      setAmountInput('')
      setTxType('gasto')
      setIsPagoMovil(false)
      setPmKind('P2P')
      setOpen(false)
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

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        aria-label="Registro rápido"
        className="fixed bottom-24 right-5 ios-glass-surface border-white/25 text-white hover:bg-white/15 rounded-full w-14 h-14 text-2xl shadow-xl z-40 flex items-center justify-center transition-all duration-200 active:scale-95"
      >
        +
      </button>
    )
  }

  // Vista previa en vivo para Compra de Divisas
  const fxUsdVal = parseCommaNumber(fxUsdInput)
  const fxRateVal = parseCommaNumber(fxRateInput)
  const fxMeta = getFxMeta(fxKind)
  const fxBaseBs = Number((fxUsdVal * fxRateVal).toFixed(2))
  const fxFeeBs = Number((fxBaseBs * fxMeta.feeRate).toFixed(2))
  const fxTotalBs = Number((fxBaseBs + fxFeeBs).toFixed(2))
  const dstAccountObj = accounts.find((a) => a.id === destAccountId)
  const dstCurrLabel = dstAccountObj ? normalizeCurrency(dstAccountObj.currency) : 'USD'

  // Vista previa en vivo para Gasto / Ingreso / Pago Móvil
  const baseAmountPreview = parseCommaNumber(amountInput)
  const applyPmPreview = txType === 'gasto' && isPagoMovil
  const pmFeePctLabel = pmKind === 'P2C' ? '1,5%' : '0,3%'
  const pmFeeAmount = applyPmPreview
    ? Number((baseAmountPreview * PM_FEE_RATES[pmKind]).toFixed(2))
    : 0
  const pmTotalAmount = Number((baseAmountPreview + pmFeeAmount).toFixed(2))

  return (
    <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-50 flex items-end md:items-center justify-center px-3 pt-3 pb-4">
      <div className="ios-glass-modal w-full max-w-lg rounded-3xl p-5 pb-28 md:pb-5 max-h-[82dvh] overflow-y-auto overscroll-contain">
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-lg font-medium">Registro rápido</h3>
          <button onClick={() => setOpen(false)} className="text-zinc-400 hover:text-white">✕</button>
        </div>

        {/* Selector Gasto / Ingreso / Divisas */}
        <div className="grid grid-cols-3 gap-1.5 bg-white/[0.06] border border-white/10 p-1 rounded-xl mb-4">
          <button
            type="button"
            onClick={() => setTxType('gasto')}
            className={`py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              txType === 'gasto' ? 'bg-white/95 text-red-600 shadow-sm' : 'text-zinc-300 hover:text-white'
            }`}
          >
            - Gasto
          </button>
          <button
            type="button"
            onClick={() => {
              setTxType('ingreso')
              setIsPagoMovil(false)
            }}
            className={`py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              txType === 'ingreso' ? 'bg-white/95 text-emerald-700 shadow-sm' : 'text-zinc-300 hover:text-white'
            }`}
          >
            + Ingreso
          </button>
          <button
            type="button"
            onClick={() => {
              setTxType('divisas')
              setIsPagoMovil(false)
            }}
            className={`py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              txType === 'divisas' ? 'bg-white/95 text-sky-700 shadow-sm' : 'text-zinc-300 hover:text-white'
            }`}
          >
            ⇄ Divisas
          </button>
        </div>

        {txType === 'divisas' ? (
          <div className="space-y-3">
            {/* Modalidad Intervención (0,5%) / Menudeo (0,2%) / Mesa de cambio (0,25%) */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => setFxKind('INTERVENCION')}
                className={`p-2 rounded-xl border text-left transition-colors ${
                  fxKind === 'INTERVENCION'
                    ? 'bg-sky-400/20 border-sky-400/70 text-white'
                    : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <p className="text-[11px] font-medium leading-tight">Intervención</p>
                <p className="text-[10px] text-zinc-400 mt-0.5">0,5% · Elect.</p>
              </button>

              <button
                type="button"
                onClick={() => setFxKind('MENUDEO')}
                className={`p-2 rounded-xl border text-left transition-colors ${
                  fxKind === 'MENUDEO'
                    ? 'bg-sky-400/20 border-sky-400/70 text-white'
                    : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <p className="text-[11px] font-medium leading-tight">Menudeo</p>
                <p className="text-[10px] text-zinc-400 mt-0.5">0,2% · Efect.</p>
              </button>

              <button
                type="button"
                onClick={() => setFxKind('MESA_CAMBIO')}
                className={`p-2 rounded-xl border text-left transition-colors ${
                  fxKind === 'MESA_CAMBIO'
                    ? 'bg-sky-400/20 border-sky-400/70 text-white'
                    : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <p className="text-[11px] font-medium leading-tight">Mesa cambio</p>
                <p className="text-[10px] text-zinc-400 mt-0.5">0,25% · Elect.</p>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Monto a comprar ({dstCurrLabel})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={fxUsdInput}
                  onChange={(e) => setFxUsdInput(formatThousandsWithComma(e.target.value))}
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Tasa (BS por {dstCurrLabel})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={fxRateInput}
                  onChange={(e) => setFxRateInput(formatThousandsWithComma(e.target.value))}
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Debitar BS desde cuenta:
                </label>
                <select
                  value={sourceAccountId}
                  onChange={(e) => setSourceAccountId(e.target.value)}
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({normalizeCurrency(acc.currency)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Sumar divisa en cuenta:
                </label>
                <select
                  value={destAccountId}
                  onChange={(e) => setDestAccountId(e.target.value)}
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({normalizeCurrency(acc.currency)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Nota opcional (ej. Compra mesa de cambio)"
              className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            />

            <div className="ios-glass-card rounded-xl p-3 text-xs space-y-1.5">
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
            {/* Toggle Pago Móvil + selector P2P (0,3%) / P2C (1,5%) solo en gastos */}
            {txType === 'gasto' && (
              <div className="bg-white/[0.05] border border-white/10 rounded-xl px-3.5 py-2.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-zinc-200">Pago Móvil</p>
                    <p className="text-[11px] text-zinc-400">
                      P2P: 0,3% · P2C (comercio): 1,5%
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPagoMovil(!isPagoMovil)}
                    className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                      isPagoMovil
                        ? 'bg-amber-400 text-zinc-950'
                        : 'bg-white/[0.06] text-zinc-300 border border-white/10'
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
                      className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        pmKind === 'P2P'
                          ? 'bg-white/95 text-zinc-950'
                          : 'bg-white/[0.05] text-zinc-300 border border-white/10'
                      }`}
                    >
                      P2P (0,3%)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPmKind('P2C')}
                      className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        pmKind === 'P2C'
                          ? 'bg-white/95 text-zinc-950'
                          : 'bg-white/[0.05] text-zinc-300 border border-white/10'
                      }`}
                    >
                      P2C (1,5%)
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Selector explícito de cuenta / banco / billetera */}
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {txType === 'gasto' ? 'Cargar a cuenta / banco' : 'Abonar en cuenta / banco'}
              </label>
              <select
                value={activeAccount?.id || ''}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({normalizeCurrency(acc.currency)})
                  </option>
                ))}
              </select>
            </div>

            {/* Monto con divisa automática de la cuenta seleccionada */}
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                Monto ({activeCurrency})
              </label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="0,00"
                value={amountInput}
                onChange={(e) => setAmountInput(sanitizeDecimalInput(e.target.value))}
                className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-4 py-3 text-lg outline-none"
                style={{ fontSize: '18px' }}
              />
            </div>

            {/* Concepto o descripción */}
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                Concepto o descripción
              </label>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Ej: Farmacia, café, pago de servicio..."
                inputMode="text"
                className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-4 py-3 text-sm min-h-[76px] outline-none resize-none"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={startVoice}
                className={`px-4 py-3 rounded-xl border border-white/10 ${
                  listening ? 'bg-red-600 text-white' : 'bg-white/[0.06] text-zinc-200 hover:bg-white/10'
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
              <div className="text-xs text-zinc-400 pt-1 space-y-1">
                <p>
                  Se {txType === 'gasto' ? 'debitará de' : 'sumará en'}{' '}
                  <span className="text-zinc-200">{activeAccount?.name || 'Sin cuenta'}</span>:{' '}
                  <span className="text-zinc-200">
                    {formatMoney(applyPmPreview ? pmTotalAmount : baseAmountPreview, activeCurrency)}
                  </span>
                </p>
                {applyPmPreview && (
                  <p className="text-amber-300">
                    Pago Móvil {pmKind}: {formatMoney(baseAmountPreview, activeCurrency)} + Comisión{' '}
                    {pmFeePctLabel} ({formatMoney(pmFeeAmount, activeCurrency)}) = Total{' '}
                    <strong>{formatMoney(pmTotalAmount, activeCurrency)}</strong>
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}