'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import QuickAdd from '@/components/QuickAdd'
import {
  ALL_CURRENCIES,
  convertCurrency,
  DEFAULT_RATES,
  formatMoney,
  formatThousandsWithComma,
  normalizeCurrency,
  parseCommaNumber,
} from '@/lib/rates'
import type { Account, Currency, ExchangeRates, PlannedExpense } from '@/types'

const PLANNING_CATEGORIES = [
  'Internet',
  'Servicios básicos',
  'Línea móvil',
  'Compra de supermercado',
  'Compras',
  'Compras por internet',
  'Viajes',
  'Mascotas',
  'Hogar',
  'Gimnasio',
  'Otros',
] as const

type PlanningCategory = (typeof PLANNING_CATEGORIES)[number]

const BASIC_SERVICES_SUBITEMS = [
  'Luz',
  'Agua',
  'Aseo urbano',
  'Gas',
  'Otro servicio básico',
] as const

const TRAVEL_SUBITEMS = [
  'Hotel',
  'Boletos',
  'Traslados',
  'Comidas en viaje',
  'Otro rubro de viaje',
] as const

function extractCategoryFromTitleOrField(item: PlannedExpense): PlanningCategory {
  if (item.category) {
    const matched = PLANNING_CATEGORIES.find(
      (c) => c.toLowerCase() === String(item.category).toLowerCase()
    )
    if (matched) return matched
  }
  const tagMatch = item.title.match(/^\[([^\]]+)\]\s*/)
  if (tagMatch) {
    const rawTag = tagMatch[1].toLowerCase()
    const matched = PLANNING_CATEGORIES.find((c) => c.toLowerCase() === rawTag)
    if (matched) return matched
    // Compatibilidad con registros anteriores
    if (rawTag === 'luz' || rawTag === 'agua' || rawTag === 'servicios básicos') {
      return 'Servicios básicos'
    }
    if (rawTag === 'servicio telefónico') return 'Línea móvil'
    if (rawTag === 'compras y amazon') return 'Compras por internet'
    if (rawTag === 'comida') return 'Compra de supermercado'
  }
  return 'Otros'
}

function cleanDisplayTitle(title: string): string {
  return title.replace(/^\[([^\]]+)\]\s*/, '').trim() || 'Gasto planificado'
}

function formatDateDDMMYYYY(rawDate: string | null): string {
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

export default function Planificados() {
  const router = useRouter()
  const [items, setItems] = useState<PlannedExpense[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [rates, setRates] = useState<ExchangeRates>(DEFAULT_RATES)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [payingId, setPayingId] = useState<string | null>(null)

  // Formulario nuevo planificado
  const [category, setCategory] = useState<PlanningCategory>('Internet')
  const [subItem, setSubItem] = useState<string>('Luz')
  const [title, setTitle] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [currency, setCurrency] = useState<Currency>('USD')
  const [accountId, setAccountId] = useState('')
  const [dueDate, setDueDate] = useState('') // Opcional / referencial

  // Filtros de vista
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [showPaid, setShowPaid] = useState(false)

  useEffect(() => {
    if (category === 'Servicios básicos') {
      setSubItem(BASIC_SERVICES_SUBITEMS[0])
    } else if (category === 'Viajes') {
      setSubItem(TRAVEL_SUBITEMS[0])
    }
  }, [category])

  const loadRates = () => {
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

  const loadData = async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      router.push('/login')
      return
    }

    const [{ data: plannedRows }, { data: accRows }] = await Promise.all([
      supabase
        .from('planned_expenses')
        .select('*')
        .eq('user_id', user.id)
        .order('is_paid', { ascending: true })
        .order('due_date', { ascending: true, nullsFirst: false }),
      supabase
        .from('accounts')
        .select('*')
        .eq('user_id', user.id)
        .order('name', { ascending: true }),
    ])

    setItems(plannedRows || [])
    setAccounts(accRows || [])
    if (accRows && accRows.length > 0 && !accountId) {
      setAccountId(accRows[0].id)
    }
    setLoading(false)
  }

  useEffect(() => {
    loadRates()
    loadData()
  }, [])

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    const amount = parseCommaNumber(amountInput)
    if (!title.trim() || amount <= 0 || !accountId || saving) return

    setSaving(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      const hasSubDropdown = category === 'Servicios básicos' || category === 'Viajes'
      const combinedDetail = hasSubDropdown ? `${subItem} — ${title.trim()}` : title.trim()
      const encodedTitle = `[${category}] ${combinedDetail}`

      const { error } = await supabase.from('planned_expenses').insert({
        user_id: user.id,
        account_id: accountId,
        title: encodedTitle,
        amount,
        currency,
        due_date: dueDate.trim() ? dueDate.trim() : null,
        is_paid: false,
      })

      if (error) {
        alert(error.message)
        return
      }

      setTitle('')
      setAmountInput('')
      setDueDate('')
      await loadData()
    } finally {
      setSaving(false)
    }
  }

  const handleMarkAsPaid = async (item: PlannedExpense) => {
    if (item.is_paid || payingId) return
    const acc = accountMap.get(item.account_id)
    if (!acc) {
      alert('No se encontró la cuenta asociada a este planificado.')
      return
    }

    const itemCurr = normalizeCurrency(item.currency)
    const accCurr = normalizeCurrency(acc.currency)
    const convertedInAccCurr = Number(
      convertCurrency(Number(item.amount), itemCurr, accCurr, rates).toFixed(2)
    )

    const cleanTitle = cleanDisplayTitle(item.title)
    const itemCat = extractCategoryFromTitleOrField(item)

    setPayingId(item.id)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      const { error: planErr } = await supabase
        .from('planned_expenses')
        .update({ is_paid: true })
        .eq('id', item.id)

      if (planErr) {
        alert(planErr.message)
        return
      }

      const noteText =
        itemCurr !== accCurr
          ? `[${itemCat}] ${cleanTitle} (Planificado ${formatMoney(Number(item.amount), itemCurr)})`
          : `[${itemCat}] ${cleanTitle}`

      const { error: txErr } = await supabase.from('transactions').insert({
        user_id: user.id,
        account_id: acc.id,
        type: 'gasto',
        amount: convertedInAccCurr,
        note: noteText,
        date: new Date().toISOString().split('T')[0],
      })

      if (txErr) {
        alert(txErr.message)
        return
      }

      const nextBalance = Number(acc.balance) - convertedInAccCurr
      const { error: accErr } = await supabase
        .from('accounts')
        .update({ balance: nextBalance })
        .eq('id', acc.id)

      if (accErr) {
        alert(accErr.message)
        return
      }

      await loadData()
    } finally {
      setPayingId(null)
    }
  }

  const handleDelete = async (item: PlannedExpense) => {
    const ok = confirm(`¿Eliminar "${cleanDisplayTitle(item.title)}" de planificados?`)
    if (!ok) return

    const { error } = await supabase.from('planned_expenses').delete().eq('id', item.id)
    if (error) {
      alert(error.message)
      return
    }
    await loadData()
  }

  const pendingItems = useMemo(() => items.filter((i) => !i.is_paid), [items])

  const totalPendingUsd = useMemo(
    () =>
      pendingItems.reduce(
        (sum, item) => sum + convertCurrency(Number(item.amount), item.currency, 'USD', rates),
        0
      ),
    [pendingItems, rates]
  )

  const totalPendingBs = useMemo(
    () =>
      pendingItems.reduce(
        (sum, item) => sum + convertCurrency(Number(item.amount), item.currency, 'BS', rates),
        0
      ),
    [pendingItems, rates]
  )

  const visibleItems = useMemo(() => {
    return items.filter((item) => {
      if (!showPaid && item.is_paid) return false
      if (categoryFilter !== 'all') {
        const cat = extractCategoryFromTitleOrField(item)
        if (cat !== categoryFilter) return false
      }
      return true
    })
  }, [items, showPaid, categoryFilter])

  const groupedByCategory = useMemo(() => {
    const map = new Map<PlanningCategory, PlannedExpense[]>()
    for (const cat of PLANNING_CATEGORIES) {
      map.set(cat, [])
    }
    for (const item of visibleItems) {
      const cat = extractCategoryFromTitleOrField(item)
      map.get(cat)?.push(item)
    }
    return PLANNING_CATEGORIES.map((cat) => ({
      category: cat,
      entries: map.get(cat) || [],
    })).filter((g) => g.entries.length > 0)
  }, [visibleItems])

  if (loading) return <div className="p-6 text-zinc-400">Cargando planificados...</div>

  const showSubDropdown = category === 'Servicios básicos' || category === 'Viajes'
  const currentSubOptions =
    category === 'Servicios básicos' ? BASIC_SERVICES_SUBITEMS : TRAVEL_SUBITEMS

  return (
    <div className="p-4 md:p-6 pb-28">
      <div className="mb-6">
        <h1 className="text-2xl font-light">Planificados</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Organiza por sección y marca como pagado para descontar de tu cuenta
        </p>
      </div>

      {/* Resumen pendiente */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
        <div className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800/80">
          <p className="text-xs text-zinc-400">Pendiente planificado (ref. USD)</p>
          <p className="text-xl mt-1">{formatMoney(totalPendingUsd, 'USD')}</p>
        </div>
        <div className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800/80">
          <p className="text-xs text-zinc-400">Pendiente planificado (ref. BS)</p>
          <p className="text-xl mt-1">{formatMoney(totalPendingBs, 'BS')}</p>
        </div>
      </div>

      {/* Formulario crear planificado */}
      <form
        onSubmit={handleCreate}
        className="bg-zinc-900 rounded-2xl p-4 border border-zinc-800 mb-6 space-y-3"
      >
        <p className="text-xs text-zinc-400 font-medium uppercase tracking-wider">
          Nuevo gasto planificado
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Sección</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as PlanningCategory)}
              className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            >
              {PLANNING_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {showSubDropdown && (
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {category === 'Servicios básicos' ? 'Tipo de servicio' : 'Rubro de viaje'}
              </label>
              <select
                value={subItem}
                onChange={(e) => setSubItem(e.target.value)}
                className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
              >
                {currentSubOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className={showSubDropdown ? 'sm:col-span-2' : 'sm:col-span-2 lg:col-span-3'}>
            <label className="block text-[11px] text-zinc-400 mb-1">Detalle específico</label>
            <input
              type="text"
              placeholder="Escribe el detalle de este gasto..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Monto</label>
            <input
              type="text"
              inputMode="decimal"
              placeholder="0,00"
              value={amountInput}
              onChange={(e) => setAmountInput(formatThousandsWithComma(e.target.value))}
              required
              className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Moneda del plan</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as Currency)}
              className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            >
              {ALL_CURRENCIES.map((curr) => (
                <option key={curr} value={curr}>
                  {curr}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Cuenta a descontar</label>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none"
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
              Fecha referencial (opcional)
            </label>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full bg-zinc-800 rounded-xl px-3.5 py-2.5 text-sm outline-none text-zinc-200"
            />
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={saving || accounts.length === 0}
            className="w-full sm:w-auto bg-white text-black rounded-xl px-6 py-2.5 text-sm font-medium disabled:opacity-50"
          >
            {saving ? 'Guardando...' : '+ Agregar planificado'}
          </button>
        </div>
      </form>

      {/* Filtros por sección y pagados */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-2">
          <label htmlFor="cat-filter" className="text-xs text-zinc-400">
            Sección:
          </label>
          <select
            id="cat-filter"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none"
          >
            <option value="all">Todas las secciones</option>
            {PLANNING_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setShowPaid(!showPaid)}
          className={`px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors ${
            showPaid
              ? 'bg-zinc-800 text-white border-zinc-700'
              : 'bg-zinc-900 text-zinc-400 border-zinc-800'
          }`}
        >
          {showPaid ? 'Ocultar pagados' : 'Mostrar pagados'}
        </button>
      </div>

      {/* Secciones agrupadas */}
      {groupedByCategory.length === 0 ? (
        <div className="bg-zinc-900/50 border border-zinc-800/80 rounded-2xl p-8 text-center text-zinc-400 text-sm">
          No hay gastos planificados en esta vista. Agrega uno arriba si quieres llevar ese control.
        </div>
      ) : (
        <div className="space-y-6">
          {groupedByCategory.map((group) => (
            <section key={group.category} className="space-y-3">
              <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2">
                <h2 className="text-sm font-medium text-zinc-200">{group.category}</h2>
                <span className="text-xs text-zinc-500">
                  {group.entries.length} {group.entries.length === 1 ? 'ítem' : 'ítems'}
                </span>
              </div>

              <div className="space-y-2.5">
                {group.entries.map((item) => {
                  const acc = accountMap.get(item.account_id)
                  const itemCurr = normalizeCurrency(item.currency)
                  const accCurr = acc ? normalizeCurrency(acc.currency) : itemCurr
                  const convertedPreview = convertCurrency(
                    Number(item.amount),
                    itemCurr,
                    accCurr,
                    rates
                  )
                  const needsConversion = acc && itemCurr !== accCurr

                  return (
                    <div
                      key={item.id}
                      className={`bg-zinc-900 rounded-2xl p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        item.is_paid
                          ? 'border-zinc-800/50 opacity-60'
                          : 'border-zinc-800'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium text-base">
                            {cleanDisplayTitle(item.title)}
                          </p>
                          {item.is_paid && (
                            <span className="text-[10px] font-medium bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 px-2 py-0.5 rounded-md">
                              Pagado
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                          <span>Cuenta: {acc?.name || 'Cuenta no disponible'}</span>
                          {item.due_date && (
                            <>
                              <span>•</span>
                              <span>Ref. fecha: {formatDateDDMMYYYY(item.due_date)}</span>
                            </>
                          )}
                          {needsConversion && !item.is_paid && (
                            <>
                              <span>•</span>
                              <span className="text-sky-300">
                                Desc. aprox. en {accCurr}: {formatMoney(convertedPreview, accCurr)}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3">
                        <span className="text-base font-medium text-zinc-100">
                          {formatMoney(Number(item.amount), itemCurr)}
                        </span>

                        {!item.is_paid && (
                          <button
                            type="button"
                            onClick={() => handleMarkAsPaid(item)}
                            disabled={payingId === item.id}
                            className="bg-emerald-400 hover:bg-emerald-300 text-black text-xs font-medium px-3 py-2 rounded-xl transition-colors disabled:opacity-50"
                          >
                            {payingId === item.id ? 'Descontando...' : 'Ya se pagó'}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleDelete(item)}
                          className="text-xs text-zinc-500 hover:text-red-400 px-2 py-1"
                          title="Eliminar planificado"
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