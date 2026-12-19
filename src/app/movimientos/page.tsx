'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import QuickAdd from '@/components/QuickAdd'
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

  if (!rawNote) {
    return {
      isPagoMovil: false,
      pmKind: 'P2P',
      feePctLabel: '0,3%',
      baseAmount: fallbackAmount,
      feeAmount: 0,
      totalAmount: fallbackAmount,
      pmCurrency: null,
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

  const pmNewMatch = rawNote.match(
    /^(\[PM\|kind=(P2P|P2C)\|base=([\d.]+)\|fee=([\d.]+)\|total=([\d.]+)(?:\|curr=([A-Za-z]+))?\])\s*(.*)$/i
  )

  if (pmNewMatch) {
    const kind = pmNewMatch[2].toUpperCase() === 'P2C' ? 'P2C' : 'P2P'
    const base = parseFloat(pmNewMatch[3])
    const fee = parseFloat(pmNewMatch[4])
    const total = parseFloat(pmNewMatch[5])
    const pmCurr = pmNewMatch[6] ? normalizeCurrency(pmNewMatch[6]) : curr
    return {
      isPagoMovil: true,
      pmKind: kind,
      feePctLabel: kind === 'P2C' ? '1,5%' : '0,3%',
      baseAmount: isNaN(base) ? fallbackAmount : base,
      feeAmount: isNaN(fee) ? 0 : fee,
      totalAmount: isNaN(total) ? fallbackAmount : total,
      pmCurrency: pmCurr,
      ...emptyFx,
      concept: pmNewMatch[7]?.trim() || `Pago Móvil ${kind}`,
      rawPrefix: pmNewMatch[1],
    }
  }

  const pmLegacyMatch = rawNote.match(
    /^(\[PM\|base=([\d.]+)\|fee=([\d.]+)\|total=([\d.]+)(?:\|curr=([A-Za-z]+))?\])\s*(.*)$/
  )

  if (pmLegacyMatch) {
    const base = parseFloat(pmLegacyMatch[2])
    const fee = parseFloat(pmLegacyMatch[3])
    const total = parseFloat(pmLegacyMatch[4])
    const pmCurr = pmLegacyMatch[5] ? normalizeCurrency(pmLegacyMatch[5]) : curr
    return {
      isPagoMovil: true,
      pmKind: 'P2P',
      feePctLabel: '0,3%',
      baseAmount: isNaN(base) ? fallbackAmount : base,
      feeAmount: isNaN(fee) ? 0 : fee,
      totalAmount: isNaN(total) ? fallbackAmount : total,
      pmCurrency: pmCurr,
      ...emptyFx,
      concept: pmLegacyMatch[6]?.trim() || 'Pago Móvil P2P',
      rawPrefix: pmLegacyMatch[1],
    }
  }

  return {
    isPagoMovil: false,
    pmKind: 'P2P',
    feePctLabel: '0,3%',
    baseAmount: fallbackAmount,
    feeAmount: 0,
    totalAmount: fallbackAmount,
    pmCurrency: null,
    ...emptyFx,
    concept: rawNote.trim(),
    rawPrefix: '',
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
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [filter, setFilter] = useState<'todos' | 'gasto' | 'ingreso'>('todos')
  const [selectedAccountId, setSelectedAccountId] = useState<string>('all')
  const [selectedYear, setSelectedYear] = useState<string>('all')
  const [selectedMonth, setSelectedMonth] = useState<string>('all')
  const [loading, setLoading] = useState(true)

  // Modal / formulario de edición directa
  const [editingTx, setEditingTx] = useState<Transaction | null>(null)
  const [editType, setEditType] = useState<'gasto' | 'ingreso'>('gasto')
  const [editAccountId, setEditAccountId] = useState('')
  const [editAmountInput, setEditAmountInput] = useState('')
  const [editConcept, setEditConcept] = useState('')
  const [editDate, setEditDate] = useState('')
  const [editPrefix, setEditPrefix] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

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
    loadData()
  }, [])

  const availableYears = useMemo(() => {
    const years = new Set<string>()
    for (const tx of transactions) {
      const { year } = extractYearMonth(tx.date)
      if (year && year !== '0000') years.add(year)
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a))
  }, [transactions])

  const accountMap = new Map(accounts.map((a) => [a.id, a]))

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

      // Recalcular saldos: primero revertir movimiento anterior y luego aplicar el nuevo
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

  if (loading) return <div className="p-6 text-zinc-400">Cargando movimientos...</div>

  return (
    <div className="p-4 md:p-6 pb-28">
      <div className="mb-6">
        <h1 className="text-2xl font-light">Movimientos</h1>
        <p className="text-sm text-zinc-400 mt-1">Historial de gastos e ingresos</p>
      </div>

      {/* Filtros por tipo, mes, año y banco/cuenta */}
      <div className="space-y-3 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            {(['todos', 'gasto', 'ingreso'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setFilter(tab)}
                className={`px-4 py-2 rounded-xl text-xs font-medium capitalize transition-colors ${
                  filter === tab
                    ? 'bg-white text-black'
                    : 'bg-zinc-900 text-zinc-400 border border-zinc-800'
                }`}
              >
                {tab === 'todos' ? 'Todos' : tab === 'gasto' ? 'Gastos' : 'Ingresos'}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrar por mes"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none"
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
              className="bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none"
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
              className="bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none"
            >
              <option value="all">Todos los bancos</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({normalizeCurrency(acc.currency)})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-zinc-900/50 border border-zinc-800/80 rounded-2xl p-8 text-center text-zinc-400 text-sm">
          No hay movimientos que coincidan con este filtro. Usa el botón <strong>+</strong> para registrar uno.
        </div>
      ) : (
        <div className="space-y-6">
          {groupedByMonth.map((group) => (
            <section key={group.key} className="space-y-3">
              <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2">
                <h2 className="text-sm font-medium text-zinc-200">{group.title}</h2>
                <span className="text-xs text-zinc-500">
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

                  return (
                    <div
                      key={tx.id}
                      className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800 flex items-start sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium text-base">
                            {meta.concept || (isExpense ? 'Gasto' : 'Ingreso')}
                          </p>
                          {meta.isPagoMovil && (
                            <span className="text-[10px] font-medium bg-amber-400/15 text-amber-300 border border-amber-400/30 px-2 py-0.5 rounded-md">
                              Pago Móvil {meta.pmKind} · {meta.feePctLabel}
                            </span>
                          )}
                          {meta.isFxPurchase && (
                            <span className="text-[10px] font-medium bg-sky-400/15 text-sky-300 border border-sky-400/30 px-2 py-0.5 rounded-md">
                              {fxInfo.label} · {fxInfo.pct}
                            </span>
                          )}
                        </div>

                        {meta.isPagoMovil && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-300 pt-0.5">
                            <span>
                              Monto: <strong>{formatMoney(meta.baseAmount, displayCurr)}</strong>
                            </span>
                            <span className="text-zinc-600">|</span>
                            <span className="text-amber-300">
                              Comisión ({meta.feePctLabel}):{' '}
                              <strong>{formatMoney(meta.feeAmount, displayCurr)}</strong>
                            </span>
                            <span className="text-zinc-600">|</span>
                            <span className="text-white">
                              Total: <strong>{formatMoney(meta.totalAmount, displayCurr)}</strong>
                            </span>
                          </div>
                        )}

                        {meta.isFxPurchase && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-300 pt-0.5">
                            <span>
                              Acreditado: <strong className="text-emerald-400">+{formatMoney(meta.fxUsdPurchased, meta.fxDstCurrency)}</strong> → {meta.fxDstName}
                            </span>
                            <span className="text-zinc-600">|</span>
                            <span>
                              Base BS: <strong>{formatMoney(meta.fxBaseBs, 'BS')}</strong>
                            </span>
                            <span className="text-zinc-600">|</span>
                            <span className="text-amber-300">
                              Comisión ({fxInfo.pct}): <strong>{formatMoney(meta.fxFeeBs, 'BS')}</strong>
                            </span>
                            <span className="text-zinc-600">|</span>
                            <span className="text-white">
                              Total debitado: <strong>{formatMoney(meta.fxTotalBs, 'BS')}</strong>
                            </span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                          <span>{acc?.name || 'Cuenta eliminada'}</span>
                          <span>•</span>
                          <span>{formatDateDDMMYYYY(tx.date)}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-base font-medium ${
                            isExpense ? 'text-red-400' : 'text-emerald-400'
                          }`}
                        >
                          {formatTxAmount(tx.amount, curr, tx.type)}
                        </span>
                        <button
                          type="button"
                          onClick={() => openEditModal(tx)}
                          className="text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-2.5 py-1.5 rounded-lg"
                          title="Editar movimiento"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(tx)}
                          className="text-xs text-zinc-500 hover:text-red-400 px-2 py-1"
                          title="Eliminar movimiento"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Modal de edición directa */}
      {editingTx && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-end md:items-center justify-center px-3 pt-3 pb-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-zinc-900 w-full max-w-lg rounded-2xl p-5 pb-28 md:pb-5 border border-zinc-800 max-h-[82dvh] overflow-y-auto overscroll-contain space-y-3"
          >
            <div className="flex items-center justify-between mb-1">
              <h3 className="text-lg font-medium">Editar movimiento</h3>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="text-zinc-400"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 bg-zinc-800 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setEditType('gasto')}
                className={`py-2 rounded-lg text-xs font-medium ${
                  editType === 'gasto' ? 'bg-zinc-950 text-red-400' : 'text-zinc-400'
                }`}
              >
                - Gasto
              </button>
              <button
                type="button"
                onClick={() => setEditType('ingreso')}
                className={`py-2 rounded-lg text-xs font-medium ${
                  editType === 'ingreso' ? 'bg-zinc-950 text-emerald-400' : 'text-zinc-400'
                }`}
              >
                + Ingreso
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Cuenta / banco</label>
              <select
                value={editAccountId}
                onChange={(e) => setEditAccountId(e.target.value)}
                className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({normalizeCurrency(acc.currency)})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Monto</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editAmountInput}
                  onChange={(e) => setEditAmountInput(sanitizeDecimalInput(e.target.value))}
                  required
                  className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Fecha</label>
                <input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  required
                  className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Concepto o descripción</label>
              <input
                type="text"
                value={editConcept}
                onChange={(e) => setEditConcept(e.target.value)}
                placeholder="Ej. Farmacia, café, pago..."
                className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="px-4 py-3 rounded-xl bg-zinc-800 text-zinc-300 text-sm"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="flex-1 bg-white text-black rounded-xl py-3 text-sm font-medium disabled:opacity-50"
              >
                {savingEdit ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        </div>
      )}

      <QuickAdd accounts={accounts} onSaved={loadData} />
    </div>
  )
}