'use client'

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import InstitutionLogo from '@/components/InstitutionLogo'
import QuickAdd from '@/components/QuickAdd'
import SegmentedGlassControl from '@/components/SegmentedGlassControl'
import { formatMoney, normalizeCurrency, parseCommaNumber } from '@/lib/rates'
import type { Account, Currency, Transaction } from '@/types'

type PagoMovilKind = 'P2P' | 'P2C'
type FxPurchaseKind = 'INTERVENCION' | 'MENUDEO' | 'MESA_CAMBIO'

interface ParsedNoteMeta {
  isPagoMovil: boolean
  pmKind: PagoMovilKind
  feePctLabel: string
  baseAmount: number
  feeAmount: number
  totalAmount: number
  pmCurrency: Currency | null
  isUsdBankFee: boolean
  usdFeePct: number
  usdFeeBase: number
  usdFeeAmount: number
  usdFeeTotal: number
  isFxPurchase: boolean
  fxKind: FxPurchaseKind
  fxFeePctLabel: string
  fxUsdPurchased: number
  fxDstCurrency: Currency
  fxRate: number
  fxBaseBs: number
  fxFeeBs: number
  fxTotalBs: number
  fxSrcName: string
  fxDstName: string
  concept: string
  rawPrefix: string
}

const MONTH_NAMES: Record<string, string> = {
  '01': 'Enero',
  '02': 'Febrero',
  '03': 'Marzo',
  '04': 'Abril',
  '05': 'Mayo',
  '06': 'Junio',
  '07': 'Julio',
  '08': 'Agosto',
  '09': 'Septiembre',
  '10': 'Octubre',
  '11': 'Noviembre',
  '12': 'Diciembre',
}

const MONTH_OPTIONS = Object.entries(MONTH_NAMES).map(([value, label]) => ({
  value,
  label,
}))

function stripAccountRolePrefix(rawName: string): string {
  return rawName.replace(/^\[(Banco|Efectivo|Billetera \/ Exchange|Tarjeta)\]\s*/i, '').trim()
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

function extractYearMonth(rawDate: string): { year: string; month: string } {
  const isoMatch = rawDate?.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (isoMatch) {
    return { year: isoMatch[1], month: isoMatch[2] }
  }
  const d = new Date(rawDate)
  if (!isNaN(d.getTime())) {
    return {
      year: String(d.getUTCFullYear()),
      month: String(d.getUTCMonth() + 1).padStart(2, '0'),
    }
  }
  return { year: '0000', month: '01' }
}

function getFxLabelAndFee(kind: FxPurchaseKind): { label: string; pct: string } {
  if (kind === 'MESA_CAMBIO') return { label: 'Mesa de cambio', pct: '0,25%' }
  if (kind === 'MENUDEO') return { label: 'Menudeo', pct: '0,2%' }
  return { label: 'Intervención', pct: '0,5%' }
}

function parseTransactionNote(
  rawNote: string | null,
  fallbackAmount: number,
  curr: Currency
): ParsedNoteMeta {
  const emptyFx = {
    isFxPurchase: false,
    fxKind: 'INTERVENCION' as FxPurchaseKind,
    fxFeePctLabel: '0,5%',
    fxUsdPurchased: 0,
    fxDstCurrency: 'USD' as Currency,
    fxRate: 0,
    fxBaseBs: 0,
    fxFeeBs: 0,
    fxTotalBs: fallbackAmount,
    fxSrcName: '',
    fxDstName: '',
  }

  const emptyUsdFee = {
    isUsdBankFee: false,
    usdFeePct: 0,
    usdFeeBase: fallbackAmount,
    usdFeeAmount: 0,
    usdFeeTotal: fallbackAmount,
  }

  if (!rawNote) {
    return {
      isPagoMovil: false,
      pmKind: 'P2P',
      feePctLabel: '0,3%',
      baseAmount: fallbackAmount,
      feeAmount: 0,
      totalAmount: fallbackAmount,
      pmCurrency: null,
      ...emptyUsdFee,
      ...emptyFx,
      concept: '',
      rawPrefix: '',
    }
  }

  const fxMatch = rawNote.match(
    /^(\[FX\|kind=(INTERVENCION|MENUDEO|MESA_CAMBIO)\|usd=([\d.]+)\|dstCurr=([A-Za-z]+)\|rate=([\d.]+)\|baseBs=([\d.]+)\|feeBs=([\d.]+)\|totalBs=([\d.]+)\|src=([^|]*)\|dst=([^\]]*)\])\s*(.*)$/i
  )

  if (fxMatch) {
    const rawKind = fxMatch[2].toUpperCase()
    const kind: FxPurchaseKind =
      rawKind === 'MESA_CAMBIO'
        ? 'MESA_CAMBIO'
        : rawKind === 'MENUDEO'
          ? 'MENUDEO'
          : 'INTERVENCION'
    const fxMeta = getFxLabelAndFee(kind)
    return {
      isPagoMovil: false,
      pmKind: 'P2P',
      feePctLabel: '0,3%',
      baseAmount: fallbackAmount,
      feeAmount: 0,
      totalAmount: fallbackAmount,
      pmCurrency: null,
      ...emptyUsdFee,
      isFxPurchase: true,
      fxKind: kind,
      fxFeePctLabel: fxMeta.pct,
      fxUsdPurchased: parseFloat(fxMatch[3]) || 0,
      fxDstCurrency: normalizeCurrency(fxMatch[4]),
      fxRate: parseFloat(fxMatch[5]) || 0,
      fxBaseBs: parseFloat(fxMatch[6]) || 0,
      fxFeeBs: parseFloat(fxMatch[7]) || 0,
      fxTotalBs: parseFloat(fxMatch[8]) || fallbackAmount,
      fxSrcName: decodeURIComponent(fxMatch[9] || ''),
      fxDstName: decodeURIComponent(fxMatch[10] || ''),
      concept: fxMatch[11]?.trim() || `Compra ${fxMeta.label}`,
      rawPrefix: fxMatch[1],
    }
  }

  const tagMatches = Array.from(rawNote.matchAll(/\[(?:PM|USD_FEE)\|[^\]]*\]/gi))
  const rawPrefix = tagMatches.map((m) => m[0]).join('')
  const concept = rawNote
    .replace(/\[(?:PM|USD_FEE)\|[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()

  let isPagoMovil = false
  let pmKind: PagoMovilKind = 'P2P'
  let feePctLabel = '0,3%'
  let baseAmount = fallbackAmount
  let feeAmount = 0
  let totalAmount = fallbackAmount
  let pmCurrency: Currency | null = null

  const pmNewMatch = rawNote.match(
    /\[PM\|kind=(P2P|P2C)\|base=([\d.]+)\|fee=([\d.]+)\|total=([\d.]+)(?:\|curr=([A-Za-z]+))?\]/i
  )
  const pmLegacyMatch = rawNote.match(
    /\[PM\|base=([\d.]+)\|fee=([\d.]+)\|total=([\d.]+)(?:\|curr=([A-Za-z]+))?\]/i
  )

  if (pmNewMatch) {
    isPagoMovil = true
    pmKind = pmNewMatch[2].toUpperCase() === 'P2C' ? 'P2C' : 'P2P'
    feePctLabel = pmKind === 'P2C' ? '1,5%' : '0,3%'
    baseAmount = parseFloat(pmNewMatch[3]) || fallbackAmount
    feeAmount = parseFloat(pmNewMatch[4]) || 0
    totalAmount = parseFloat(pmNewMatch[5]) || fallbackAmount
    pmCurrency = pmNewMatch[6] ? normalizeCurrency(pmNewMatch[6]) : curr
  } else if (pmLegacyMatch) {
    isPagoMovil = true
    pmKind = 'P2P'
    feePctLabel = '0,3%'
    baseAmount = parseFloat(pmLegacyMatch[1]) || fallbackAmount
    feeAmount = parseFloat(pmLegacyMatch[2]) || 0
    totalAmount = parseFloat(pmLegacyMatch[3]) || fallbackAmount
    pmCurrency = pmLegacyMatch[4] ? normalizeCurrency(pmLegacyMatch[4]) : curr
  }

  let isUsdBankFee = false
  let usdFeePct = 0
  let usdFeeBase = fallbackAmount
  let usdFeeAmount = 0
  let usdFeeTotal = fallbackAmount

  const usdFeeMatch = rawNote.match(
    /\[USD_FEE\|pct=([\d.]+)\|base=([\d.]+)\|fee=([\d.]+)\|total=([\d.]+)\]/i
  )
  if (usdFeeMatch) {
    isUsdBankFee = true
    usdFeePct = parseFloat(usdFeeMatch[1]) || 0
    usdFeeBase = parseFloat(usdFeeMatch[2]) || fallbackAmount
    usdFeeAmount = parseFloat(usdFeeMatch[3]) || 0
    usdFeeTotal = parseFloat(usdFeeMatch[4]) || fallbackAmount
  }

  return {
    isPagoMovil,
    pmKind,
    feePctLabel,
    baseAmount,
    feeAmount,
    totalAmount,
    pmCurrency,
    isUsdBankFee,
    usdFeePct,
    usdFeeBase,
    usdFeeAmount,
    usdFeeTotal,
    ...emptyFx,
    concept: concept || (isPagoMovil ? `Pago Móvil ${pmKind}` : ''),
    rawPrefix,
  }
}

function formatDateDDMMYYYY(rawDate: string): string {
  if (!rawDate) return ''
  const isoMatch = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`
  }
  const d = new Date(rawDate)
  if (!isNaN(d.getTime())) {
    const day = String(d.getUTCDate()).padStart(2, '0')
    const month = String(d.getUTCMonth() + 1).padStart(2, '0')
    const year = d.getUTCFullYear()
    return `${day}/${month}/${year}`
  }
  return rawDate
}

export default function Movimientos() {
  const router = useRouter()
  const [mounted, setMounted] = useState(false)
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [filter, setFilter] = useState<'todos' | 'gasto' | 'ingreso'>('todos')
  const [selectedAccountId, setSelectedAccountId] = useState<string>('all')
  const [selectedYear, setSelectedYear] = useState<string>('all')
  const [selectedMonth, setSelectedMonth] = useState<string>('all')
  const [loading, setLoading] = useState(true)

  const [editingTx, setEditingTx] = useState<Transaction | null>(null)
  const [editType, setEditType] = useState<'gasto' | 'ingreso'>('gasto')
  const [editAccountId, setEditAccountId] = useState('')
  const [editAmountInput, setEditAmountInput] = useState('')
  const [editConcept, setEditConcept] = useState('')
  const [editDate, setEditDate] = useState('')
  const [editPrefix, setEditPrefix] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  const filterOptions = useMemo(
    () => [
      { value: 'todos' as const, label: 'Todos' },
      { value: 'gasto' as const, label: 'Gastos' },
      { value: 'ingreso' as const, label: 'Ingresos' },
    ],
    []
  )

  const editTypeOptions = useMemo(
    () => [
      { value: 'gasto' as const, label: '- Gasto' },
      { value: 'ingreso' as const, label: '+ Ingreso' },
    ],
    []
  )

  const loadData = async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      router.push('/login')
      return
    }

    const [{ data: txs }, { data: accs }] = await Promise.all([
      supabase
        .from('transactions')
        .select('*')
        .eq('user_id', user.id)
        .order('date', { ascending: false })
        .order('id', { ascending: false }),
      supabase
        .from('accounts')
        .select('*')
        .eq('user_id', user.id)
        .order('name', { ascending: true }),
    ])

    setTransactions(txs || [])
    setAccounts(accs || [])
    setLoading(false)
  }

  useEffect(() => {
    setMounted(true)
    loadData()
  }, [])

  useEffect(() => {
    if (!editingTx) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [editingTx])

  const availableYears = useMemo(() => {
    const years = new Set<string>()
    for (const tx of transactions) {
      const { year } = extractYearMonth(tx.date)
      if (year && year !== '0000') years.add(year)
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a))
  }, [transactions])

  const accountMap = new Map(accounts.map((a) => [a.id, a]))
  const editSelectedAccount = accountMap.get(editAccountId)

  const openEditModal = (tx: Transaction) => {
    const acc = accountMap.get(tx.account_id)
    const curr: Currency = acc ? normalizeCurrency(acc.currency) : 'USD'
    const meta = parseTransactionNote(tx.note, Number(tx.amount), curr)

    setEditingTx(tx)
    setEditType(tx.type === 'ingreso' ? 'ingreso' : 'gasto')
    setEditAccountId(tx.account_id)
    setEditAmountInput(Number(tx.amount).toFixed(2).replace('.', ','))
    setEditConcept(meta.concept)
    setEditDate(tx.date?.slice(0, 10) || new Date().toISOString().split('T')[0])
    setEditPrefix(meta.rawPrefix)
  }

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingTx || savingEdit) return

    const newAmount = Number(parseCommaNumber(editAmountInput).toFixed(2))
    if (isNaN(newAmount) || newAmount <= 0) {
      alert('Ingresa un monto válido mayor a 0.')
      return
    }

    const oldAcc = accountMap.get(editingTx.account_id)
    const newAcc = accountMap.get(editAccountId) || oldAcc
    if (!newAcc) {
      alert('Selecciona una cuenta válida.')
      return
    }

    setSavingEdit(true)
    try {
      const nextNote = editPrefix
        ? `${editPrefix} ${editConcept.trim()}`.trim()
        : editConcept.trim() || null

      const { error: updTxError } = await supabase
        .from('transactions')
        .update({
          type: editType,
          account_id: newAcc.id,
          amount: newAmount,
          note: nextNote,
          date: editDate,
        })
        .eq('id', editingTx.id)

      if (updTxError) {
        alert(updTxError.message)
        return
      }

      const workingBalances = new Map<string, number>(
        accounts.map((a) => [a.id, Number(a.balance)])
      )

      if (oldAcc) {
        const oldCurrBalance = workingBalances.get(oldAcc.id) ?? Number(oldAcc.balance)
        const reverted =
          editingTx.type === 'gasto'
            ? oldCurrBalance + Number(editingTx.amount)
            : oldCurrBalance - Number(editingTx.amount)
        workingBalances.set(oldAcc.id, Number(reverted.toFixed(2)))
      }

      const newCurrBalance = workingBalances.get(newAcc.id) ?? Number(newAcc.balance)
      const applied =
        editType === 'gasto'
          ? newCurrBalance - newAmount
          : newCurrBalance + newAmount
      workingBalances.set(newAcc.id, Number(applied.toFixed(2)))

      const affectedIds = new Set<string>()
      if (oldAcc) affectedIds.add(oldAcc.id)
      affectedIds.add(newAcc.id)

      await Promise.all(
        Array.from(affectedIds).map((accId) =>
          supabase
            .from('accounts')
            .update({ balance: workingBalances.get(accId) ?? 0 })
            .eq('id', accId)
        )
      )

      setEditingTx(null)
      await loadData()
    } finally {
      setSavingEdit(false)
    }
  }

  const handleDelete = async (tx: Transaction) => {
    const ok = confirm('¿Eliminar este movimiento y revertir los saldos asociados?')
    if (!ok) return

    const acc = accountMap.get(tx.account_id)
    const curr: Currency = acc ? normalizeCurrency(acc.currency) : 'USD'
    const meta = parseTransactionNote(tx.note, Number(tx.amount), curr)

    const { error: delError } = await supabase
      .from('transactions')
      .delete()
      .eq('id', tx.id)

    if (delError) {
      alert(delError.message)
      return
    }

    if (meta.isFxPurchase) {
      if (acc) {
        const refundedSrc = Number((Number(acc.balance) + Number(tx.amount)).toFixed(2))
        await supabase.from('accounts').update({ balance: refundedSrc }).eq('id', acc.id)
      }
      const dstAcc = accounts.find((a) => a.name === meta.fxDstName && a.id !== tx.account_id)
      if (dstAcc) {
        const revertedDst = Number((Number(dstAcc.balance) - meta.fxUsdPurchased).toFixed(2))
        await supabase.from('accounts').update({ balance: revertedDst }).eq('id', dstAcc.id)
      }
    } else if (acc) {
      const currentBalance = Number(acc.balance)
      const revertedBalance =
        tx.type === 'gasto'
          ? Number((currentBalance + Number(tx.amount)).toFixed(2))
          : Number((currentBalance - Number(tx.amount)).toFixed(2))

      await supabase
        .from('accounts')
        .update({ balance: revertedBalance })
        .eq('id', acc.id)
    }

    loadData()
  }

  const formatTxAmount = (amount: number, curr: Currency, type: Transaction['type']) => {
    const sign = type === 'gasto' ? '-' : '+'
    return `${sign}${formatMoney(amount, curr)}`
  }

  const filtered = transactions.filter((tx) => {
    const matchesType = filter === 'todos' ? true : tx.type === filter
    const matchesAccount =
      selectedAccountId === 'all' ? true : tx.account_id === selectedAccountId
    const { year, month } = extractYearMonth(tx.date)
    const matchesYear = selectedYear === 'all' ? true : year === selectedYear
    const matchesMonth = selectedMonth === 'all' ? true : month === selectedMonth
    return matchesType && matchesAccount && matchesYear && matchesMonth
  })

  const groupedByMonth = useMemo(() => {
    const groups: {
      key: string
      title: string
      items: Transaction[]
    }[] = []
    const map = new Map<string, { key: string; title: string; items: Transaction[] }>()

    for (const tx of filtered) {
      const { year, month } = extractYearMonth(tx.date)
      const key = `${year}-${month}`
      let bucket = map.get(key)
      if (!bucket) {
        const monthLabel = MONTH_NAMES[month] || month
        const title = year !== '0000' ? `${monthLabel} ${year}` : monthLabel
        bucket = { key, title, items: [] }
        map.set(key, bucket)
        groups.push(bucket)
      }
      bucket.items.push(tx)
    }

    return groups
  }, [filtered])

  const filterKey = `${filter}-${selectedMonth}-${selectedYear}-${selectedAccountId}`

  if (loading) return <div className="ios-ambient-bg min-h-dvh p-6 text-zinc-400">Cargando movimientos...</div>

  const editModalNode = editingTx ? (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 2147483640 }}
      className="isolate bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      onClick={() => setEditingTx(null)}
    >
      <form
        onSubmit={handleSaveEdit}
        onClick={(e) => e.stopPropagation()}
        className="ios-glass-modal app-soft-enter w-full max-w-lg rounded-3xl p-5 max-h-[85dvh] overflow-y-auto overscroll-contain space-y-3 text-white"
      >
        <div className="flex items-center justify-between mb-1">
          <h3 className="ios-section-title">Editar movimiento</h3>
          <button
            type="button"
            onClick={() => setEditingTx(null)}
            className="text-zinc-400 hover:text-white px-2"
          >
            ✕
          </button>
        </div>

        <SegmentedGlassControl
          ariaLabel="Tipo de movimiento"
          options={editTypeOptions}
          value={editType}
          onChange={setEditType}
          className="grid-cols-2 w-fit"
        />

        <div key={editType} className="app-tab-sweep space-y-3">
          <div className="min-w-0">
            <label className="block text-[11px] text-zinc-400 mb-1">Cuenta / banco</label>
            <div className="flex items-center gap-2 min-w-0">
              {editSelectedAccount && (
                <div className="shrink-0">
                  <InstitutionLogo
                    name={stripAccountRolePrefix(editSelectedAccount.name)}
                    size="sm"
                  />
                </div>
              )}
              <select
                value={editAccountId}
                onChange={(e) => setEditAccountId(e.target.value)}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="min-w-0">
              <label className="block text-[11px] text-zinc-400 mb-1">Monto</label>
              <input
                type="text"
                inputMode="decimal"
                value={editAmountInput}
                onChange={(e) => setEditAmountInput(sanitizeDecimalInput(e.target.value))}
                required
                className="w-full min-w-0 max-w-full bg-white/[0.07] border border-white/12 rounded-xl px-3.5 py-2.5 text-sm outline-none"
              />
            </div>

            <div className="min-w-0 overflow-hidden">
              <label className="block text-[11px] text-zinc-400 mb-1">Fecha</label>
              <input
                type="date"
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                required
                className="block w-full min-w-0 max-w-full appearance-none bg-white/[0.07] border border-white/12 rounded-xl px-3.5 py-2.5 text-sm outline-none"
              />
            </div>
          </div>

          <div className="min-w-0">
            <label className="block text-[11px] text-zinc-400 mb-1">Concepto o descripción</label>
            <input
              type="text"
              value={editConcept}
              onChange={(e) => setEditConcept(e.target.value)}
              placeholder="Ej. Farmacia, café, pago..."
              className="w-full min-w-0 max-w-full bg-white/[0.07] border border-white/12 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            />
          </div>
        </div>

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={() => setEditingTx(null)}
            className="px-4 py-3 rounded-xl bg-white/[0.06] border border-white/10 text-zinc-300 text-sm"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={savingEdit}
            className="flex-1 bg-white/95 text-zinc-950 rounded-xl py-3 text-sm font-medium disabled:opacity-50"
          >
            {savingEdit ? 'Guardando...' : 'Guardar cambios'}
          </button>
        </div>
      </form>
    </div>
  ) : null

  return (
    <div className="ios-ambient-bg min-h-dvh overflow-x-clip p-4 md:p-6 pb-28">
      <div className="mb-6">
        <h1 className="ios-page-title">Movimientos</h1>
        <p className="text-sm text-zinc-400 mt-1.5">Historial de gastos e ingresos</p>
      </div>

      <div className="space-y-3 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedGlassControl
            ariaLabel="Filtrar movimientos por tipo"
            options={filterOptions}
            value={filter}
            onChange={setFilter}
            className="grid-cols-3"
          />

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrar por mes"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="ios-glass-surface rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none"
            >
              <option value="all">Todos los meses</option>
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por año"
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="ios-glass-surface rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none"
            >
              <option value="all">Todos los años</option>
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por banco o cuenta"
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
              className="ios-glass-surface rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none"
            >
              <option value="all">Todos los bancos</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {stripAccountRolePrefix(acc.name)} ({normalizeCurrency(acc.currency)})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div key={filterKey} className="app-tab-sweep">
        {filtered.length === 0 ? (
          <div className="ios-glass-card app-soft-enter rounded-2xl p-8 text-center text-zinc-400 text-sm">
            No hay movimientos que coincidan con este filtro. Usa el botón <strong>+</strong> para registrar uno.
          </div>
        ) : (
          <div className="space-y-6">
            {groupedByMonth.map((group) => (
              <section key={group.key} className="space-y-3">
                <div className="flex items-center justify-between border-b border-white/10 pb-2">
                  <h2 className="ios-section-title">{group.title}</h2>
                  <span className="text-xs text-zinc-400">
                    {group.items.length} {group.items.length === 1 ? 'movimiento' : 'movimientos'}
                  </span>
                </div>

                <div className="space-y-3">
                  {group.items.map((tx) => {
                    const acc = accountMap.get(tx.account_id)
                    const curr: Currency = acc ? normalizeCurrency(acc.currency) : 'USD'
                    const isExpense = tx.type === 'gasto'
                    const meta = parseTransactionNote(tx.note, Number(tx.amount), curr)
                    const displayCurr = meta.pmCurrency || curr
                    const fxInfo = getFxLabelAndFee(meta.fxKind)
                    const cleanAccName = stripAccountRolePrefix(acc?.name || 'Cuenta eliminada')

                    const srcLogoName = stripAccountRolePrefix(meta.fxSrcName || acc?.name || 'Cuenta')
                    const dstLogoName = stripAccountRolePrefix(meta.fxDstName || '')
                    const showDualFxLogos =
                      meta.isFxPurchase &&
                      Boolean(meta.fxSrcName) &&
                      Boolean(meta.fxDstName) &&
                      srcLogoName !== dstLogoName

                    return (
                      <div
                        key={tx.id}
                        className="ios-glass-card app-soft-enter rounded-2xl p-3.5 sm:p-4 space-y-2 min-w-0"
                      >
                        <div className="flex items-start justify-between gap-2 min-w-0">
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <div className="shrink-0 pt-0.5">
                              {showDualFxLogos ? (
                                <div className="flex items-center gap-1">
                                  <InstitutionLogo name={srcLogoName} size="sm" />
                                  <span className="text-[10px] text-zinc-400">→</span>
                                  <InstitutionLogo name={dstLogoName} size="sm" />
                                </div>
                              ) : (
                                <InstitutionLogo
                                  name={stripAccountRolePrefix(acc?.name || meta.fxSrcName || 'Cuenta')}
                                  size="sm"
                                />
                              )}
                            </div>

                            <p className="ios-card-title leading-snug break-words min-w-0">
                              {meta.concept || (isExpense ? 'Gasto' : 'Ingreso')}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`text-sm sm:text-base font-medium whitespace-nowrap tabular-nums ${
                                isExpense ? 'text-red-400' : 'text-emerald-400'
                              }`}
                            >
                              {formatTxAmount(tx.amount, curr, tx.type)}
                            </span>
                            <button
                              type="button"
                              onClick={() => openEditModal(tx)}
                              className="text-xs bg-white/10 hover:bg-white/15 border border-white/10 text-zinc-100 px-2 py-1 rounded-lg transition-colors"
                              title="Editar movimiento"
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(tx)}
                              className="text-xs text-zinc-400 hover:text-red-400 px-1.5 py-1"
                              title="Eliminar movimiento"
                            >
                              ✕
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 text-[10.5px] tracking-tight text-zinc-400 pl-9 min-w-0 overflow-hidden">
                          <span className="whitespace-nowrap shrink-0">{cleanAccName}</span>
                          <span className="shrink-0">•</span>
                          <span className="whitespace-nowrap shrink-0">
                            {formatDateDDMMYYYY(tx.date)}
                          </span>
                          {meta.isPagoMovil && (
                            <>
                              <span className="shrink-0">•</span>
                              <span className="whitespace-nowrap font-medium text-amber-300 truncate">
                                Pago Móvil {meta.pmKind}
                              </span>
                            </>
                          )}
                          {meta.isUsdBankFee && (
                            <>
                              <span className="shrink-0">•</span>
                              <span className="whitespace-nowrap font-medium text-amber-300 truncate">
                                Com. {meta.usdFeePct.toLocaleString('es-VE')}%
                              </span>
                            </>
                          )}
                          {meta.isFxPurchase && (
                            <>
                              <span className="shrink-0">•</span>
                              <span className="whitespace-nowrap font-medium text-sky-300 truncate">
                                {fxInfo.label} · {fxInfo.pct}
                              </span>
                            </>
                          )}
                        </div>

                        {meta.isPagoMovil && (
                          <div className="grid grid-cols-3 gap-2 bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2 text-[11px] tabular-nums">
                            <div className="min-w-0">
                              <p className="text-zinc-400">Monto</p>
                              <p className="text-zinc-100 font-medium truncate">
                                {formatMoney(meta.baseAmount, displayCurr)}
                              </p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-amber-300/90">Com. ({meta.feePctLabel})</p>
                              <p className="text-amber-300 font-medium truncate">
                                {formatMoney(meta.feeAmount, displayCurr)}
                              </p>
                            </div>
                            <div className="min-w-0 text-right">
                              <p className="text-zinc-400">Total</p>
                              <p className="text-white font-medium truncate">
                                {formatMoney(meta.totalAmount, displayCurr)}
                              </p>
                            </div>
                          </div>
                        )}

                        {meta.isUsdBankFee && !meta.isPagoMovil && (
                          <div className="grid grid-cols-3 gap-2 bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2 text-[11px] tabular-nums">
                            <div className="min-w-0">
                              <p className="text-zinc-400">Monto</p>
                              <p className="text-zinc-100 font-medium truncate">
                                {formatMoney(meta.usdFeeBase, curr)}
                              </p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-amber-300/90">
                                Com. ({meta.usdFeePct.toLocaleString('es-VE')}%)
                              </p>
                              <p className="text-amber-300 font-medium truncate">
                                {formatMoney(meta.usdFeeAmount, curr)}
                              </p>
                            </div>
                            <div className="min-w-0 text-right">
                              <p className="text-zinc-400">Total</p>
                              <p className="text-white font-medium truncate">
                                {formatMoney(meta.usdFeeTotal, curr)}
                              </p>
                            </div>
                          </div>
                        )}

                        {meta.isFxPurchase && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2 text-[11px] tabular-nums">
                            <div className="min-w-0">
                              <p className="text-zinc-400">Acreditado</p>
                              <p className="text-emerald-400 font-medium truncate">
                                +{formatMoney(meta.fxUsdPurchased, meta.fxDstCurrency)}
                              </p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-zinc-400">Base BS</p>
                              <p className="text-zinc-100 font-medium truncate">
                                {formatMoney(meta.fxBaseBs, 'BS')}
                              </p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-amber-300/90">Com. ({fxInfo.pct})</p>
                              <p className="text-amber-300 font-medium truncate">
                                {formatMoney(meta.fxFeeBs, 'BS')}
                              </p>
                            </div>
                            <div className="min-w-0 sm:text-right">
                              <p className="text-zinc-400">Total debitado</p>
                              <p className="text-white font-medium truncate">
                                {formatMoney(meta.fxTotalBs, 'BS')}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      <QuickAdd accounts={accounts} onSaved={loadData} />
      {mounted && editModalNode ? createPortal(editModalNode, document.body) : null}
    </div>
  )
}