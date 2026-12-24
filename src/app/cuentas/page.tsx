'use client'

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import InstitutionLogo from '@/components/InstitutionLogo'
import {
  ALL_CURRENCIES,
  convertCurrency,
  DEFAULT_RATES,
  formatMoney,
  normalizeCurrency,
  parseCommaNumber,
} from '@/lib/rates'
import type { Account, Currency, ExchangeRates } from '@/types'

const ACCOUNT_ROLES = [
  'Banco',
  'Efectivo',
  'Billetera / Exchange',
  'Tarjeta',
] as const

type AccountRole = (typeof ACCOUNT_ROLES)[number]
type PagoMovilKind = 'P2P' | 'P2C'

const PM_FEE_RATES: Record<PagoMovilKind, number> = {
  P2P: 0.003,
  P2C: 0.015,
}

function getClientTodayIsoDate(): string {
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

function encodeAccountName(role: AccountRole, rawName: string): string {
  const clean = rawName.trim()
  if (/^\[(Banco|Efectivo|Billetera \/ Exchange|Tarjeta)\]\s*/i.test(clean)) {
    return clean
  }
  return `[${role}] ${clean}`
}

function parseAccountMeta(rawName: string): { role: AccountRole; displayName: string } {
  const match = rawName.match(/^\[(Banco|Efectivo|Billetera \/ Exchange|Tarjeta)\]\s*(.*)$/i)
  if (match) {
    const found = ACCOUNT_ROLES.find(
      (r) => r.toLowerCase() === match[1].toLowerCase()
    )
    return {
      role: found || 'Banco',
      displayName: match[2].trim() || rawName.trim(),
    }
  }
  return {
    role: 'Banco',
    displayName: rawName.trim(),
  }
}

export default function Cuentas() {
  const router = useRouter()
  const [mounted, setMounted] = useState(false)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [rates, setRates] = useState<ExchangeRates>(DEFAULT_RATES)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // Formulario de nueva cuenta
  const [role, setRole] = useState<AccountRole>('Banco')
  const [name, setName] = useState('')
  const [currency, setCurrency] = useState<Currency>('USD')
  const [balanceInput, setBalanceInput] = useState('')

  // Estado para edición rápida de saldo
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editBalanceInput, setEditBalanceInput] = useState('')

  // Modal de transferencia directa entre cuentas
  const [showTransfer, setShowTransfer] = useState(false)
  const [fromAccId, setFromAccId] = useState('')
  const [toAccId, setToAccId] = useState('')
  const [transferAmountInput, setTransferAmountInput] = useState('')
  const [transferDate, setTransferDate] = useState<string>('')
  const [isPagoMovil, setIsPagoMovil] = useState(false)
  const [pmKind, setPmKind] = useState<PagoMovilKind>('P2P')
  const [transferring, setTransferring] = useState(false)

  const loadRatesFromStorage = () => {
    const savedRaw = localStorage.getItem('app_exchange_rates')
    if (!savedRaw) return
    try {
      const parsed = JSON.parse(savedRaw) as Partial<ExchangeRates>
      setRates({
        usdToBs: Number(parsed.usdToBs) > 0 ? Number(parsed.usdToBs) : DEFAULT_RATES.usdToBs,
        eurToBs: Number(parsed.eurToBs) > 0 ? Number(parsed.eurToBs) : DEFAULT_RATES.eurToBs,
        usdToCop: Number(parsed.usdToCop) > 0 ? Number(parsed.usdToCop) : DEFAULT_RATES.usdToCop,
        usdtToBs:
          Number(parsed.usdtToBs) > 0
            ? Number(parsed.usdtToBs)
            : Number(parsed.usdToBs) > 0
              ? Number(parsed.usdToBs)
              : DEFAULT_RATES.usdtToBs,
      })
    } catch {}
  }

  const loadAccounts = async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      router.push('/login')
      return
    }

    const { data, error } = await supabase
      .from('accounts')
      .select('*')
      .eq('user_id', user.id)
      .order('name', { ascending: true })

    if (!error && data) {
      setAccounts(data)
      if (data.length >= 1) {
        setFromAccId((prev) => (data.some((a) => a.id === prev) ? prev : data[0].id))
      }
      if (data.length >= 2) {
        setToAccId((prev) => {
          if (prev && data.some((a) => a.id === prev)) return prev
          const alt = data.find((a) => a.id !== data[0].id)
          return alt ? alt.id : data[0].id
        })
      }
    }
    setLoading(false)
  }

  useEffect(() => {
    setMounted(true)
    setTransferDate(getClientTodayIsoDate())
    loadRatesFromStorage()
    loadAccounts()
  }, [])

  useEffect(() => {
    if (!showTransfer) return
    if (!transferDate) {
      setTransferDate(getClientTodayIsoDate())
    }
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [showTransfer, transferDate])

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || saving) return

    setSaving(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      const numericBalance = Number(parseCommaNumber(balanceInput).toFixed(2))
      const encodedName = encodeAccountName(role, name)

      const { error } = await supabase.from('accounts').insert({
        user_id: user.id,
        name: encodedName,
        currency,
        balance: numericBalance,
      })

      if (error) {
        alert(error.message)
        return
      }

      setName('')
      setBalanceInput('')
      await loadAccounts()
    } finally {
      setSaving(false)
    }
  }

  const handleUpdateBalance = async (id: string) => {
    const numericBalance = Number(parseCommaNumber(editBalanceInput).toFixed(2))
    if (isNaN(numericBalance)) return

    const { error } = await supabase
      .from('accounts')
      .update({ balance: numericBalance })
      .eq('id', id)

    if (error) {
      alert(error.message)
      return
    }

    setEditingId(null)
    setEditBalanceInput('')
    await loadAccounts()
  }

  const handleDelete = async (acc: Account) => {
    const { displayName } = parseAccountMeta(acc.name)
    const ok = confirm(`¿Eliminar la cuenta "${displayName}"?`)
    if (!ok) return

    const { error } = await supabase
      .from('accounts')
      .delete()
      .eq('id', acc.id)

    if (error) {
      alert(error.message)
      return
    }

    await loadAccounts()
  }

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault()
    if (transferring) return

    const baseAmount = Number(parseCommaNumber(transferAmountInput).toFixed(2))
    const origin = accounts.find((a) => a.id === fromAccId)
    const destination = accounts.find((a) => a.id === toAccId)

    if (!origin || !destination || origin.id === destination.id) {
      alert('Selecciona una cuenta de origen y otra de destino distintas.')
      return
    }
    if (baseAmount <= 0) {
      alert('Ingresa un monto válido para transferir.')
      return
    }

    setTransferring(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      const originCurr = normalizeCurrency(origin.currency)
      const destCurr = normalizeCurrency(destination.currency)
      const feeRate = PM_FEE_RATES[pmKind]
      const feeAmount = isPagoMovil ? Number((baseAmount * feeRate).toFixed(2)) : 0
      const totalDebited = Number((baseAmount + feeAmount).toFixed(2))
      const amountReceived = Number(
        convertCurrency(baseAmount, originCurr, destCurr, rates).toFixed(2)
      )

      const destMeta = parseAccountMeta(destination.name)
      const txDate = transferDate || getClientTodayIsoDate()
      const concept = `Transferencia a ${destMeta.displayName} (${formatMoney(amountReceived, destCurr)})`
      const finalNote = isPagoMovil
        ? `[PM|kind=${pmKind}|base=${baseAmount}|fee=${feeAmount}|total=${totalDebited}|curr=${originCurr}] ${concept}`
        : concept

      const { error: txErr } = await supabase.from('transactions').insert({
        user_id: user.id,
        account_id: origin.id,
        type: 'gasto',
        amount: totalDebited,
        note: finalNote,
        date: txDate,
      })

      if (txErr) {
        alert(txErr.message)
        return
      }

      const nextOriginBalance = Number((Number(origin.balance) - totalDebited).toFixed(2))
      const nextDestBalance = Number((Number(destination.balance) + amountReceived).toFixed(2))

      const [{ error: origErr }, { error: destErr }] = await Promise.all([
        supabase.from('accounts').update({ balance: nextOriginBalance }).eq('id', origin.id),
        supabase.from('accounts').update({ balance: nextDestBalance }).eq('id', destination.id),
      ])

      if (origErr || destErr) {
        alert(origErr?.message || destErr?.message || 'Error al actualizar saldos.')
        return
      }

      setTransferAmountInput('')
      setTransferDate(getClientTodayIsoDate())
      setIsPagoMovil(false)
      setPmKind('P2P')
      setShowTransfer(false)
      await loadAccounts()
    } finally {
      setTransferring(false)
    }
  }

  const currencyLabel = (curr: Currency) => {
    if (curr === 'BS') return 'BS (Bolívares)'
    if (curr === 'USD') return 'USD (Dólares)'
    if (curr === 'USDT') return 'USDT (Cripto)'
    if (curr === 'EUR') return 'EUR (Euros)'
    return 'COP (Pesos colombianos)'
  }

  const totalsByCurrency = useMemo(() => {
    const map: Record<Currency, number> = {
      USD: 0,
      BS: 0,
      USDT: 0,
      EUR: 0,
      COP: 0,
    }
    for (const acc of accounts) {
      const c = normalizeCurrency(acc.currency)
      map[c] = Number(((map[c] || 0) + Number(acc.balance)).toFixed(2))
    }
    return map
  }, [accounts])

  if (loading) return <div className="ios-ambient-bg min-h-dvh p-6 text-zinc-400">Cargando cuentas...</div>

  const selectedOriginAcc = accounts.find((a) => a.id === fromAccId)
  const selectedDestAcc = accounts.find((a) => a.id === toAccId)
  const originCurr = selectedOriginAcc ? normalizeCurrency(selectedOriginAcc.currency) : 'USD'
  const destCurr = selectedDestAcc ? normalizeCurrency(selectedDestAcc.currency) : 'USD'
  const previewSend = parseCommaNumber(transferAmountInput)
  const pmFeePctLabel = pmKind === 'P2C' ? '1,5%' : '0,3%'
  const previewFee = isPagoMovil ? Number((previewSend * PM_FEE_RATES[pmKind]).toFixed(2)) : 0
  const previewTotalDebit = Number((previewSend + previewFee).toFixed(2))
  const previewReceive =
    selectedOriginAcc && selectedDestAcc && previewSend > 0
      ? Number(convertCurrency(previewSend, originCurr, destCurr, rates).toFixed(2))
      : 0

  const transferModalNode =
    showTransfer && accounts.length >= 2 ? (
      <div
        style={{ position: 'fixed', inset: 0, zIndex: 2147483640 }}
        className="isolate bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
        onClick={() => setShowTransfer(false)}
      >
        <form
          onSubmit={handleTransfer}
          onClick={(e) => e.stopPropagation()}
          className="ios-glass-modal app-soft-enter w-full max-w-lg rounded-3xl p-5 max-h-[88dvh] overflow-y-auto overscroll-contain border-sky-400/35 space-y-3.5 text-white"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs text-sky-300 font-medium uppercase tracking-wider">
              Transferencia entre cuentas propias
            </p>
            <button
              type="button"
              onClick={() => setShowTransfer(false)}
              className="text-zinc-400 hover:text-white px-2"
            >
              ✕
            </button>
          </div>

          <div className="bg-white/[0.05] border border-white/10 rounded-xl px-3.5 py-2.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-zinc-200">Pago Móvil entre cuentas</p>
                <p className="text-[11px] text-zinc-400">P2P: 0,3% · P2C (comercio): 1,5%</p>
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
              <div className="grid grid-cols-2 gap-2 pt-1 app-soft-enter">
                <button
                  type="button"
                  onClick={() => setPmKind('P2P')}
                  className={`py-1.5 rounded-lg text-xs font-medium ${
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
                  className={`py-1.5 rounded-lg text-xs font-medium ${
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Desde cuenta</label>
              <div className="flex items-center gap-2">
                {selectedOriginAcc && (
                  <div className="shrink-0">
                    <InstitutionLogo
                      name={parseAccountMeta(selectedOriginAcc.name).displayName}
                      size="sm"
                    />
                  </div>
                )}
                <select
                  value={fromAccId}
                  onChange={(e) => setFromAccId(e.target.value)}
                  className="w-full bg-[#1a1d26] border border-white/12 rounded-xl px-3 py-2.5 text-sm outline-none"
                >
                  {accounts.map((acc) => {
                    const meta = parseAccountMeta(acc.name)
                    return (
                      <option key={acc.id} value={acc.id}>
                        {meta.displayName} ({normalizeCurrency(acc.currency)})
                      </option>
                    )
                  })}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Hacia cuenta</label>
              <div className="flex items-center gap-2">
                {selectedDestAcc && (
                  <div className="shrink-0">
                    <InstitutionLogo
                      name={parseAccountMeta(selectedDestAcc.name).displayName}
                      size="sm"
                    />
                  </div>
                )}
                <select
                  value={toAccId}
                  onChange={(e) => setToAccId(e.target.value)}
                  className="w-full bg-[#1a1d26] border border-white/12 rounded-xl px-3 py-2.5 text-sm outline-none"
                >
                  {accounts.map((acc) => {
                    const meta = parseAccountMeta(acc.name)
                    return (
                      <option key={acc.id} value={acc.id}>
                        {meta.displayName} ({normalizeCurrency(acc.currency)})
                      </option>
                    )
                  })}
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                Monto ({originCurr})
              </label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="0,00"
                value={transferAmountInput}
                onChange={(e) => setTransferAmountInput(sanitizeDecimalInput(e.target.value))}
                required
                className="w-full bg-white/[0.07] border border-white/12 rounded-xl px-3 py-2.5 text-sm outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Fecha</label>
              <input
                type="date"
                value={transferDate}
                onChange={(e) => setTransferDate(e.target.value || getClientTodayIsoDate())}
                required
                className="w-full bg-[#1a1d26] border border-white/12 rounded-xl px-3 py-2.5 text-sm outline-none"
              />
            </div>
          </div>

          {selectedOriginAcc && selectedDestAcc && previewSend > 0 && (
            <div
              key={`${fromAccId}-${toAccId}-${String(isPagoMovil)}-${pmKind}`}
              className="app-tab-sweep bg-white/[0.04] border border-white/10 rounded-xl p-3 text-xs space-y-1 tabular-nums"
            >
              <p className="text-zinc-400">
                Sale:{' '}
                <span className="text-red-400 font-medium">
                  -{formatMoney(previewTotalDebit, originCurr)}
                </span>{' '}
                → Entra:{' '}
                <span className="text-emerald-400 font-medium">
                  +{formatMoney(previewReceive, destCurr)}
                </span>
              </p>
              {isPagoMovil && (
                <p className="text-amber-300">
                  Pago Móvil {pmKind}: {formatMoney(previewSend, originCurr)} + Comisión{' '}
                  {pmFeePctLabel} ({formatMoney(previewFee, originCurr)}) = Total{' '}
                  <strong>{formatMoney(previewTotalDebit, originCurr)}</strong>
                </p>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowTransfer(false)}
              className="px-4 py-2.5 rounded-xl text-sm text-zinc-300 bg-white/[0.06] border border-white/10"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={transferring}
              className="bg-white/95 text-zinc-950 rounded-xl px-5 py-2.5 text-sm font-medium disabled:opacity-50"
            >
              {transferring ? 'Transfiriendo...' : 'Confirmar transferencia'}
            </button>
          </div>
        </form>
      </div>
    ) : null

  return (
    <div className="ios-ambient-bg min-h-dvh p-4 md:p-6 pb-28">
      <div className="mb-6">
        <h1 className="ios-page-title">Cuentas</h1>
        <p className="text-sm text-zinc-400 mt-1.5">
          Administra tus bancos, efectivo y billeteras
        </p>
      </div>

      {/* Subtotales por divisa + botón Transferir al lado de Total COP */}
      {accounts.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mb-6">
          {ALL_CURRENCIES.map((curr) => (
            <div
              key={curr}
              className="ios-glass-card app-soft-enter rounded-2xl px-3.5 py-3"
            >
              <p className="text-[11px] text-zinc-400">Total {curr}</p>
              <p className="text-sm md:text-base font-medium tabular-nums text-zinc-100 mt-0.5">
                {formatMoney(totalsByCurrency[curr], curr)}
              </p>
            </div>
          ))}

          {accounts.length >= 2 && (
            <button
              type="button"
              onClick={() => {
                setTransferDate(getClientTodayIsoDate())
                setShowTransfer(true)
              }}
              className="ios-glass-surface app-soft-enter hover:bg-white/15 border-sky-400/35 rounded-2xl px-3.5 py-3 flex flex-col items-start justify-center text-left transition-colors"
            >
              <span className="text-xs font-medium text-sky-300">⇄ Transferir</span>
              <span className="text-[11px] text-zinc-400 mt-0.5">Entre cuentas propias</span>
            </button>
          )}
        </div>
      )}

      {/* Formulario para agregar cuenta */}
      <form
        onSubmit={handleAdd}
        className="ios-glass-surface rounded-2xl p-4 mb-6 space-y-3"
      >
        <p className="ios-section-title text-zinc-400 uppercase tracking-wider">
          Nueva cuenta
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Tipo de cuenta</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as AccountRole)}
              className="w-full bg-[#1a1d26] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            >
              {ACCOUNT_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Nombre o banco</label>
            <input
              type="text"
              placeholder="Ej. Banesco, Zelle, Binance..."
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Moneda</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as Currency)}
              className="w-full bg-[#1a1d26] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            >
              {ALL_CURRENCIES.map((curr) => (
                <option key={curr} value={curr}>
                  {currencyLabel(curr)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Saldo inicial</label>
            <input
              type="text"
              inputMode="decimal"
              placeholder="0,00"
              value={balanceInput}
              onChange={(e) => setBalanceInput(sanitizeDecimalInput(e.target.value))}
              className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={saving || !name.trim()}
          className="w-full md:w-auto bg-white/95 text-zinc-950 rounded-xl px-6 py-2.5 text-sm font-medium disabled:opacity-50"
        >
          {saving ? 'Guardando...' : '+ Agregar cuenta'}
        </button>
      </form>

      {/* Lista de cuentas */}
      {accounts.length === 0 ? (
        <div className="ios-glass-card app-soft-enter rounded-2xl p-8 text-center text-zinc-400 text-sm">
          Aún no tienes cuentas creadas. Agrega la primera arriba para ver tu patrimonio en Inicio.
        </div>
      ) : (
        <div className="space-y-3">
          {accounts.map((acc) => {
            const normCurr = normalizeCurrency(acc.currency)
            const meta = parseAccountMeta(acc.name)

            return (
              <div
                key={acc.id}
                className="ios-glass-card app-soft-enter rounded-2xl p-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="shrink-0 mt-0.5">
                    <InstitutionLogo name={meta.displayName} size="md" />
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-base">{meta.displayName}</span>
                      <span className="text-[11px] bg-white/[0.08] border border-white/10 text-zinc-200 px-2 py-0.5 rounded-md">
                        {normCurr}
                      </span>
                      <span className="text-[11px] bg-white/[0.04] border border-white/10 text-zinc-400 px-2 py-0.5 rounded-md">
                        {meta.role}
                      </span>
                    </div>

                    {editingId === acc.id ? (
                      <div className="flex items-center gap-2 mt-2 app-soft-enter">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={editBalanceInput}
                          onChange={(e) =>
                            setEditBalanceInput(sanitizeDecimalInput(e.target.value))
                          }
                          autoFocus
                          className="bg-white/[0.08] border border-white/15 rounded-lg px-3 py-1.5 text-sm w-36 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleUpdateBalance(acc.id)}
                          className="text-xs bg-white/95 text-zinc-950 px-3 py-1.5 rounded-lg font-medium"
                        >
                          Guardar
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="text-xs text-zinc-400 px-2 py-1.5"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <p className="text-xl font-light tabular-nums mt-1">
                        {formatMoney(acc.balance, normCurr)}
                      </p>
                    )}
                  </div>
                </div>

                {editingId !== acc.id && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(acc.id)
                        setEditBalanceInput(
                          Number(acc.balance).toFixed(2).replace('.', ',')
                        )
                      }}
                      className="text-xs bg-white/10 hover:bg-white/15 border border-white/10 text-zinc-100 px-3 py-2 rounded-xl transition-colors"
                    >
                      Ajustar saldo
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(acc)}
                      className="text-xs text-zinc-400 hover:text-red-400 px-2 py-2"
                      title="Eliminar cuenta"
                    >
                      ✕
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {mounted && transferModalNode ? createPortal(transferModalNode, document.body) : null}
    </div>
  )
}