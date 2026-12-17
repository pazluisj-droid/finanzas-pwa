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
import type { Account, Currency, ExchangeRates } from '@/types'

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
type FxPurchaseKind = 'INTERVENCION' | 'MENUDEO'

const PM_FEE_RATES: Record<PagoMovilKind, number> = {
  P2P: 0.003, // 0.3%
  P2C: 0.015, // 1.5%
}

const FX_FEE_RATES: Record<FxPurchaseKind, number> = {
  INTERVENCION: 0.005, // 0.5% electrónica
  MENUDEO: 0.002, // 0.2% efectivo
}

export default function QuickAdd({ accounts, onSaved }: Props) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [txType, setTxType] = useState<'gasto' | 'ingreso' | 'divisas'>('gasto')
  const [isPagoMovil, setIsPagoMovil] = useState(false)
  const [pmKind, setPmKind] = useState<PagoMovilKind>('P2P')
  const [listening, setListening] = useState(false)
  const [saving, setSaving] = useState(false)

  // Estados dedicados para compra de divisas (Intervención 0,5% / Menudeo 0,2%)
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
    if (/\b(menudeo|efectivo|taquilla)\b/i.test(input)) return 'MENUDEO'
    if (/\b(intervenci[oó]n|electr[oó]nic[oa]s?|mesa)\b/i.test(input)) return 'INTERVENCION'
    return null
  }

  useEffect(() => {
    if (/\b(intervenci[oó]n|menudeo|comprar\s+d[oó]lares|divisas?)\b/i.test(text)) {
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

  const parse = (input: string) => {
    const clean = input.toLowerCase().trim()
    const amountMatch = clean.match(/(\d+[.,]?\d*)/)
    const amount = amountMatch ? parseFloat(amountMatch[1].replace(',', '.')) : 0

    let explicitCurrency: Currency | null = null
    if (/\b(bs|ves|bolivar|bolivares)\b/.test(clean)) explicitCurrency = 'BS'
    else if (/\b(eur|euro|euros|€)\b/.test(clean)) explicitCurrency = 'EUR'
    else if (/\b(cop|peso|pesos)\b/.test(clean)) explicitCurrency = 'COP'
    else if (/\b(usdt|tether)\b/.test(clean)) explicitCurrency = 'USDT'
    else if (/\b(usd|dolar|dolares)\b|\$/.test(clean)) explicitCurrency = 'USD'

    const matchedAccount =
      accounts.find((a) => clean.includes(a.name.toLowerCase())) ||
      (explicitCurrency
        ? accounts.find((a) => normalizeCurrency(a.currency) === explicitCurrency)
        : undefined) ||
      accounts[0]

    const currency: Currency = matchedAccount
      ? normalizeCurrency(matchedAccount.currency)
      : explicitCurrency || 'USD'

    const note = input
      .replace(/(\d+[.,]?\d*)/g, '')
      .replace(/\b(bs|ves|eur|euro|euros|cop|peso|pesos|usd|usdt|bolivares|bolivar|dolares|dolar|tether|\$|€)\b/gi, '')
      .replace(
        matchedAccount
          ? new RegExp(matchedAccount.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
          : /$^/,
        ''
      )
      .replace(/\s+/g, ' ')
      .trim()

    const applyPm = txType === 'gasto' && (isPagoMovil || detectPagoMovilInText(input))
    const activeKind: PagoMovilKind = detectPmKindInText(input) || pmKind
    const feeRate = PM_FEE_RATES[activeKind]
    const feePctLabel = activeKind === 'P2C' ? '1,5%' : '0,3%'
    const feeAmount = applyPm ? Number((amount * feeRate).toFixed(2)) : 0
    const totalAmount = Number((amount + feeAmount).toFixed(2))

    return {
      amount,
      feeAmount,
      totalAmount,
      applyPm,
      pmKind: activeKind,
      feePctLabel,
      currency,
      account: matchedAccount,
      note,
    }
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

      const feeRate = FX_FEE_RATES[fxKind]
      const feePctLabel = fxKind === 'INTERVENCION' ? '0,5%' : '0,2%'
      const labelShort = fxKind === 'INTERVENCION' ? 'Intervención' : 'Menudeo'

      const baseBs = Number((usdPurchased * rateUsed).toFixed(2))
      const feeBs = Number((baseBs * feeRate).toFixed(2))
      const totalBsDebited = Number((baseBs + feeBs).toFixed(2))

      const dstCurr = normalizeCurrency(dstAcc.currency)
      const customNote = text.trim() || `${labelShort} ${usdPurchased} ${dstCurr}`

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

      const nextSrcBalance = Number(srcAcc.balance) - totalBsDebited
      const nextDstBalance = Number(dstAcc.balance) + usdPurchased

      const [{ error: srcErr }, { error: dstErr }] = await Promise.all([
        supabase.from('accounts').update({ balance: nextSrcBalance }).eq('id', srcAcc.id),
        supabase.from('accounts').update({ balance: nextDstBalance }).eq('id', dstAcc.id),
      ])

      if (srcErr || dstErr) {
        alert(srcErr?.message || dstErr?.message || 'Error actualizando saldos.')
        return
      }

      setText('')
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

    if (!text.trim() || saving) return
    const parsed = parse(text)
    if (!parsed.account || parsed.amount <= 0) {
      alert('Escribe un monto válido y asegúrate de tener al menos una cuenta creada.')
      return
    }

    setSaving(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      const cleanConcept =
        parsed.note
          .replace(/\b(pago\s*m[oó]vil|pm|p2p|p2c)\b/gi, '')
          .replace(/\s+/g, ' ')
          .trim() || `Pago Móvil ${parsed.pmKind}`

      const finalNote = parsed.applyPm
        ? `[PM|kind=${parsed.pmKind}|base=${parsed.amount}|fee=${parsed.feeAmount}|total=${parsed.totalAmount}|curr=${parsed.currency}] ${cleanConcept}`
        : parsed.note || null

      const amountToStoreAndApply = parsed.applyPm ? parsed.totalAmount : parsed.amount

      const { error: txError } = await supabase.from('transactions').insert({
        user_id: user.id,
        account_id: parsed.account.id,
        type: txType,
        amount: amountToStoreAndApply,
        note: finalNote,
        date: new Date().toISOString().split('T')[0],
      })

      if (txError) {
        alert(txError.message)
        return
      }

      const currentBalance = Number(parsed.account.balance)
      const newBalance =
        txType === 'gasto'
          ? currentBalance - amountToStoreAndApply
          : currentBalance + amountToStoreAndApply

      const { error: accError } = await supabase
        .from('accounts')
        .update({ balance: newBalance })
        .eq('id', parsed.account.id)

      if (accError) {
        alert(accError.message)
        return
      }

      setText('')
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
        className="fixed bottom-24 right-5 bg-white text-black rounded-full w-14 h-14 text-2xl shadow-lg z-40 flex items-center justify-center"
      >
        +
      </button>
    )
  }

  const preview = parse(text)

  // Vista previa en vivo para Compra de Divisas
  const fxUsdVal = parseCommaNumber(fxUsdInput)
  const fxRateVal = parseCommaNumber(fxRateInput)
  const fxFeeRate = FX_FEE_RATES[fxKind]
  const fxFeePctLabel = fxKind === 'INTERVENCION' ? '0,5%' : '0,2%'
  const fxBaseBs = Number((fxUsdVal * fxRateVal).toFixed(2))
  const fxFeeBs = Number((fxBaseBs * fxFeeRate).toFixed(2))
  const fxTotalBs = Number((fxBaseBs + fxFeeBs).toFixed(2))
  const dstAccountObj = accounts.find((a) => a.id === destAccountId)
  const dstCurrLabel = dstAccountObj ? normalizeCurrency(dstAccountObj.currency) : 'USD'

  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-end md:items-center justify-center px-3 pt-3 pb-4">
      <div className="bg-zinc-900 w-full max-w-lg rounded-2xl p-5 pb-28 md:pb-5 border border-zinc-800 max-h-[82dvh] overflow-y-auto overscroll-contain">
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-lg font-medium">Registro rápido</h3>
          <button onClick={() => setOpen(false)} className="text-zinc-400">✕</button>
        </div>

        {/* Selector Gasto / Ingreso / Divisas */}
        <div className="grid grid-cols-3 gap-1.5 bg-zinc-800 p-1 rounded-xl mb-4">
          <button
            type="button"
            onClick={() => setTxType('gasto')}
            className={`py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
              txType === 'gasto' ? 'bg-zinc-950 text-red-400' : 'text-zinc-400'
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
              txType === 'ingreso' ? 'bg-zinc-950 text-emerald-400' : 'text-zinc-400'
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
              txType === 'divisas' ? 'bg-zinc-950 text-sky-400' : 'text-zinc-400'
            }`}
          >
            ⇄ Divisas
          </button>
        </div>

        {txType === 'divisas' ? (
          <div className="space-y-3">
            {/* Modalidad Intervención (0,5%) vs Menudeo (0,2%) */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFxKind('INTERVENCION')}
                className={`p-2.5 rounded-xl border text-left transition-colors ${
                  fxKind === 'INTERVENCION'
                    ? 'bg-sky-400/15 border-sky-400 text-white'
                    : 'bg-zinc-800/70 border-zinc-700 text-zinc-400'
                }`}
              >
                <p className="text-xs font-medium">Intervención (0,5%)</p>
                <p className="text-[10px] text-zinc-400 mt-0.5">Divisa electrónica</p>
              </button>

              <button
                type="button"
                onClick={() => setFxKind('MENUDEO')}
                className={`p-2.5 rounded-xl border text-left transition-colors ${
                  fxKind === 'MENUDEO'
                    ? 'bg-sky-400/15 border-sky-400 text-white'
                    : 'bg-zinc-800/70 border-zinc-700 text-zinc-400'
                }`}
              >
                <p className="text-xs font-medium">Menudeo (0,2%)</p>
                <p className="text-[10px] text-zinc-400 mt-0.5">Divisa en efectivo</p>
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
                  className="w-full bg-zinc-800 rounded-xl px-3 py-2.5 text-sm outline-none"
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
                  className="w-full bg-zinc-800 rounded-xl px-3 py-2.5 text-sm outline-none"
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
                  className="w-full bg-zinc-800 rounded-xl px-3 py-2.5 text-sm outline-none"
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
                  className="w-full bg-zinc-800 rounded-xl px-3 py-2.5 text-sm outline-none"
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
              className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            />

            <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 text-xs space-y-1.5">
              <div className="flex justify-between text-zinc-400">
                <span>Monto base en BS:</span>
                <span className="text-zinc-200">{formatMoney(fxBaseBs, 'BS')}</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Comisión {fxFeePctLabel}:</span>
                <span className="text-amber-300">+{formatMoney(fxFeeBs, 'BS')}</span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-zinc-800 font-medium">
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
              className="w-full bg-white text-black rounded-xl py-3 font-medium disabled:opacity-50"
            >
              {saving ? 'Registrando compra...' : 'Registrar compra de divisas'}
            </button>
          </div>
        ) : (
          <>
            {/* Toggle Pago Móvil + selector P2P (0,3%) / P2C (1,5%) solo en gastos */}
            {txType === 'gasto' && (
              <div className="bg-zinc-800/70 border border-zinc-700/60 rounded-xl px-3.5 py-2.5 mb-3 space-y-2.5">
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
                        ? 'bg-amber-400 text-black'
                        : 'bg-zinc-900 text-zinc-400 border border-zinc-700'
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
                        preview.pmKind === 'P2P'
                          ? 'bg-white text-black'
                          : 'bg-zinc-900 text-zinc-300 border border-zinc-700'
                      }`}
                    >
                      P2P (0,3%)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPmKind('P2C')}
                      className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        preview.pmKind === 'P2C'
                          ? 'bg-white text-black'
                          : 'bg-zinc-900 text-zinc-300 border border-zinc-700'
                      }`}
                    >
                      P2C (1,5%)
                    </button>
                  </div>
                )}
              </div>
            )}

            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Ej: Pago móvil P2C farmacia 800 BS · Café 450 BS"
              inputMode="text"
              autoFocus
              className="w-full bg-zinc-800 rounded-xl p-4 text-lg min-h-[100px] outline-none resize-none"
              style={{ fontSize: '18px' }}
            />

            <div className="flex gap-2 mt-4">
              <button
                type="button"
                onClick={startVoice}
                className={`px-4 py-3 rounded-xl ${listening ? 'bg-red-600' : 'bg-zinc-800'}`}
              >
                {listening ? 'Escuchando...' : '🎙️ Voz'}
              </button>
              <button
                type="button"
                onClick={save}
                disabled={saving}
                className="flex-1 bg-white text-black rounded-xl py-3 font-medium disabled:opacity-50"
              >
                {saving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>

            {text && (
              <div className="text-xs text-zinc-400 mt-3 space-y-1">
                <p>
                  Detectado ({txType}):{' '}
                  <span className="text-zinc-200">
                    {formatMoney(preview.amount, preview.currency)}
                  </span>{' '}
                  → <span className="text-zinc-200">{preview.account?.name || 'Sin cuenta'}</span>
                  {preview.note ? ` (${preview.note})` : ''}
                </p>
                {preview.applyPm && (
                  <p className="text-amber-300">
                    Pago Móvil {preview.pmKind}: {formatMoney(preview.amount, preview.currency)} + Comisión{' '}
                    {preview.feePctLabel} ({formatMoney(preview.feeAmount, preview.currency)}) = Total{' '}
                    <strong>{formatMoney(preview.totalAmount, preview.currency)}</strong>
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}