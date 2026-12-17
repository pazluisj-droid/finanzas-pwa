'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import QuickAdd from '@/components/QuickAdd'
import { formatMoney, normalizeCurrency } from '@/lib/rates'
import type { Account, Currency, Transaction } from '@/types'

type PagoMovilKind = 'P2P' | 'P2C'
type FxPurchaseKind = 'INTERVENCION' | 'MENUDEO'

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
    }
  }

  const fxMatch = rawNote.match(
    /^\[FX\|kind=(INTERVENCION|MENUDEO)\|usd=([\d.]+)\|dstCurr=([A-Za-z]+)\|rate=([\d.]+)\|baseBs=([\d.]+)\|feeBs=([\d.]+)\|totalBs=([\d.]+)\|src=([^|]*)\|dst=([^\]]*)\]\s*(.*)$/i
  )

  if (fxMatch) {
    const kind: FxPurchaseKind = fxMatch[1].toUpperCase() === 'MENUDEO' ? 'MENUDEO' : 'INTERVENCION'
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
      fxFeePctLabel: kind === 'INTERVENCION' ? '0,5%' : '0,2%',
      fxUsdPurchased: parseFloat(fxMatch[2]) || 0,
      fxDstCurrency: normalizeCurrency(fxMatch[3]),
      fxRate: parseFloat(fxMatch[4]) || 0,
      fxBaseBs: parseFloat(fxMatch[5]) || 0,
      fxFeeBs: parseFloat(fxMatch[6]) || 0,
      fxTotalBs: parseFloat(fxMatch[7]) || fallbackAmount,
      fxSrcName: decodeURIComponent(fxMatch[8] || ''),
      fxDstName: decodeURIComponent(fxMatch[9] || ''),
      concept:
        fxMatch[10]?.trim() ||
        (kind === 'INTERVENCION' ? 'Compra Intervención electrónica' : 'Compra Menudeo efectivo'),
    }
  }

  const pmNewMatch = rawNote.match(
    /^\[PM\|kind=(P2P|P2C)\|base=([\d.]+)\|fee=([\d.]+)\|total=([\d.]+)(?:\|curr=([A-Za-z]+))?\]\s*(.*)$/i
  )

  if (pmNewMatch) {
    const kind = pmNewMatch[1].toUpperCase() === 'P2C' ? 'P2C' : 'P2P'
    const base = parseFloat(pmNewMatch[2])
    const fee = parseFloat(pmNewMatch[3])
    const total = parseFloat(pmNewMatch[4])
    const pmCurr = pmNewMatch[5] ? normalizeCurrency(pmNewMatch[5]) : curr
    return {
      isPagoMovil: true,
      pmKind: kind,
      feePctLabel: kind === 'P2C' ? '1,5%' : '0,3%',
      baseAmount: isNaN(base) ? fallbackAmount : base,
      feeAmount: isNaN(fee) ? 0 : fee,
      totalAmount: isNaN(total) ? fallbackAmount : total,
      pmCurrency: pmCurr,
      ...emptyFx,
      concept: pmNewMatch[6]?.trim() || `Pago Móvil ${kind}`,
    }
  }

  const pmLegacyMatch = rawNote.match(
    /^\[PM\|base=([\d.]+)\|fee=([\d.]+)\|total=([\d.]+)(?:\|curr=([A-Za-z]+))?\]\s*(.*)$/
  )

  if (pmLegacyMatch) {
    const base = parseFloat(pmLegacyMatch[1])
    const fee = parseFloat(pmLegacyMatch[2])
    const total = parseFloat(pmLegacyMatch[3])
    const pmCurr = pmLegacyMatch[4] ? normalizeCurrency(pmLegacyMatch[4]) : curr
    return {
      isPagoMovil: true,
      pmKind: 'P2P',
      feePctLabel: '0,3%',
      baseAmount: isNaN(base) ? fallbackAmount : base,
      feeAmount: isNaN(fee) ? 0 : fee,
      totalAmount: isNaN(total) ? fallbackAmount : total,
      pmCurrency: pmCurr,
      ...emptyFx,
      concept: pmLegacyMatch[5]?.trim() || 'Pago Móvil P2P',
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
  }
}

/**
 * Convierte fechas ISO (YYYY-MM-DD) o similares a formato día/mes/año (DD/MM/YYYY).
 */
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
        const refundedSrc = Number(acc.balance) + Number(tx.amount)
        await supabase.from('accounts').update({ balance: refundedSrc }).eq('id', acc.id)
      }
      const dstAcc = accounts.find((a) => a.name === meta.fxDstName && a.id !== tx.account_id)
      if (dstAcc) {
        const revertedDst = Number(dstAcc.balance) - meta.fxUsdPurchased
        await supabase.from('accounts').update({ balance: revertedDst }).eq('id', dstAcc.id)
      }
    } else if (acc) {
      const currentBalance = Number(acc.balance)
      const revertedBalance =
        tx.type === 'gasto'
          ? currentBalance + Number(tx.amount)
          : currentBalance - Number(tx.amount)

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
                              {meta.fxKind === 'INTERVENCION' ? 'Intervención' : 'Menudeo'} · {meta.fxFeePctLabel}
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
                              Comisión ({meta.fxFeePctLabel}): <strong>{formatMoney(meta.fxFeeBs, 'BS')}</strong>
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

                      <div className="flex items-center gap-3 shrink-0">
                        <span
                          className={`text-base font-medium ${
                            isExpense ? 'text-red-400' : 'text-emerald-400'
                          }`}
                        >
                          {formatTxAmount(tx.amount, curr, tx.type)}
                        </span>
                        <button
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

      <QuickAdd accounts={accounts} onSaved={loadData} />
    </div>
  )
}