'use client'

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import QuickAdd from '@/components/QuickAdd'
import SegmentedGlassControl from '@/components/SegmentedGlassControl'
import {
  ALL_CURRENCIES,
  convertCurrency,
  DEFAULT_RATES,
  formatMoney,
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
type MainTab = 'planificados' | 'deudas'
type DebtDirection = 'ME_DEBEN' | 'YO_DEBO'

interface DebtItem {
  id: string
  direction: DebtDirection
  party: string
  concept: string
  amount: number
  currency: Currency
  settled: boolean
}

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

const DEBTS_STORAGE_KEY = 'app_debts_v1'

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
  const [mounted, setMounted] = useState(false)
  const [activeTab, setActiveTab] = useState<MainTab>('planificados')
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
  const [dueDate, setDueDate] = useState('')

  // Filtros de planificados
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [showPaid, setShowPaid] = useState(false)

  // Estado de Deudas (Me deben / Debo)
  const [debts, setDebts] = useState<DebtItem[]>([])
  const [debtSubTab, setDebtSubTab] = useState<DebtDirection>('ME_DEBEN')
  const [meDebenDisplayCurrency, setMeDebenDisplayCurrency] = useState<Currency>('USD')
  const [deboDisplayCurrency, setDeboDisplayCurrency] = useState<Currency>('USD')
  const [debtParty, setDebtParty] = useState('')
  const [debtConcept, setDebtConcept] = useState('')
  const [debtAmountInput, setDebtAmountInput] = useState('')
  const [debtCurrency, setDebtCurrency] = useState<Currency>('USD')
  const [showSettledDebts, setShowSettledDebts] = useState(false)

  // Modal de edición de deuda
  const [editingDebt, setEditingDebt] = useState<DebtItem | null>(null)
  const [editDebtDirection, setEditDebtDirection] = useState<DebtDirection>('ME_DEBEN')
  const [editDebtParty, setEditDebtParty] = useState('')
  const [editDebtConcept, setEditDebtConcept] = useState('')
  const [editDebtAmountInput, setEditDebtAmountInput] = useState('')
  const [editDebtCurrency, setEditDebtCurrency] = useState<Currency>('USD')

  const mainTabOptions = useMemo(
    () => [
      { value: 'planificados' as const, label: 'Planificados' },
      { value: 'deudas' as const, label: 'Deudas' },
    ],
    []
  )

  useEffect(() => {
    setMounted(true)
  }, [])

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

  const loadDebtsFromStorage = () => {
    try {
      const raw = localStorage.getItem(DEBTS_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as DebtItem[]
      if (Array.isArray(parsed)) {
        setDebts(parsed)
      }
    } catch {}
  }

  const saveDebtsToStorage = (next: DebtItem[]) => {
    setDebts(next)
    try {
      localStorage.setItem(DEBTS_STORAGE_KEY, JSON.stringify(next))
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
    loadDebtsFromStorage()
    loadData()
  }, [])

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    const amount = Number(parseCommaNumber(amountInput).toFixed(2))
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

      const nextBalance = Number((Number(acc.balance) - convertedInAccCurr).toFixed(2))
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

  const handleCreateDebt = (e: React.FormEvent) => {
    e.preventDefault()
    const amount = Number(parseCommaNumber(debtAmountInput).toFixed(2))
    if (!debtParty.trim() || !debtConcept.trim() || amount <= 0) return

    const newDebt: DebtItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      direction: debtSubTab,
      party: debtParty.trim(),
      concept: debtConcept.trim(),
      amount,
      currency: debtCurrency,
      settled: false,
    }

    saveDebtsToStorage([newDebt, ...debts])
    setDebtParty('')
    setDebtConcept('')
    setDebtAmountInput('')
  }

  const openEditDebtModal = (debt: DebtItem) => {
    setEditingDebt(debt)
    setEditDebtDirection(debt.direction)
    setEditDebtParty(debt.party)
    setEditDebtConcept(debt.concept)
    setEditDebtAmountInput(Number(debt.amount).toFixed(2).replace('.', ','))
    setEditDebtCurrency(debt.currency)
  }

  const handleSaveEditDebt = (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingDebt) return
    const amount = Number(parseCommaNumber(editDebtAmountInput).toFixed(2))
    if (!editDebtParty.trim() || !editDebtConcept.trim() || amount <= 0) {
      alert('Completa persona/app, concepto y un monto válido mayor a 0.')
      return
    }

    const next = debts.map((d) =>
      d.id === editingDebt.id
        ? {
            ...d,
            direction: editDebtDirection,
            party: editDebtParty.trim(),
            concept: editDebtConcept.trim(),
            amount,
            currency: editDebtCurrency,
          }
        : d
    )
    saveDebtsToStorage(next)
    setEditingDebt(null)
  }

  const handleToggleDebtSettled = (id: string) => {
    const next = debts.map((d) => (d.id === id ? { ...d, settled: !d.settled } : d))
    saveDebtsToStorage(next)
  }

  const handleDeleteDebt = (id: string) => {
    const ok = confirm('¿Eliminar este registro de deuda?')
    if (!ok) return
    saveDebtsToStorage(debts.filter((d) => d.id !== id))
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

  const pendingMeDebenConverted = useMemo(
    () =>
      debts
        .filter((d) => !d.settled && d.direction === 'ME_DEBEN')
        .reduce(
          (sum, d) => sum + convertCurrency(d.amount, d.currency, meDebenDisplayCurrency, rates),
          0
        ),
    [debts, meDebenDisplayCurrency, rates]
  )

  const pendingYoDeboConverted = useMemo(
    () =>
      debts
        .filter((d) => !d.settled && d.direction === 'YO_DEBO')
        .reduce(
          (sum, d) => sum + convertCurrency(d.amount, d.currency, deboDisplayCurrency, rates),
          0
        ),
    [debts, deboDisplayCurrency, rates]
  )

  const visibleDebts = useMemo(() => {
    return debts.filter((d) => {
      if (d.direction !== debtSubTab) return false
      if (!showSettledDebts && d.settled) return false
      return true
    })
  }, [debts, debtSubTab, showSettledDebts])

  if (loading) return <div className="ios-ambient-bg min-h-dvh p-6 text-zinc-400">Cargando...</div>

  const showSubDropdown = category === 'Servicios básicos' || category === 'Viajes'
  const currentSubOptions =
    category === 'Servicios básicos' ? BASIC_SERVICES_SUBITEMS : TRAVEL_SUBITEMS

  const editDebtModalNode = editingDebt ? (
    <div
      className="fixed inset-0 z-[999] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      onClick={() => setEditingDebt(null)}
    >
      <form
        onSubmit={handleSaveEditDebt}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl p-5 bg-[#12141b]/95 border border-white/15 shadow-2xl space-y-3 text-white"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-medium">Editar deuda</h3>
          <button
            type="button"
            onClick={() => setEditingDebt(null)}
            className="text-zinc-400 hover:text-white px-2"
          >
            ✕
          </button>
        </div>

        <div className="relative grid grid-cols-2 bg-white/[0.07] border border-white/10 p-1 rounded-xl">
          <div
            aria-hidden="true"
            className="absolute top-1 bottom-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-white/95 shadow-sm transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ transform: `translateX(${editDebtDirection === 'YO_DEBO' ? '100%' : '0%'})` }}
          />
          <button
            type="button"
            onClick={() => setEditDebtDirection('ME_DEBEN')}
            className={`relative z-10 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              editDebtDirection === 'ME_DEBEN' ? 'text-emerald-600' : 'text-emerald-400/75'
            }`}
          >
            Me deben
          </button>
          <button
            type="button"
            onClick={() => setEditDebtDirection('YO_DEBO')}
            className={`relative z-10 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              editDebtDirection === 'YO_DEBO' ? 'text-red-600' : 'text-red-400/75'
            }`}
          >
            Debo
          </button>
        </div>

        <div>
          <label className="block text-[11px] text-zinc-400 mb-1">Persona o entidad</label>
          <input
            type="text"
            value={editDebtParty}
            onChange={(e) => setEditDebtParty(e.target.value)}
            required
            className="w-full bg-white/[0.07] border border-white/12 rounded-xl px-3.5 py-2 text-sm outline-none"
          />
        </div>

        <div>
          <label className="block text-[11px] text-zinc-400 mb-1">Concepto</label>
          <input
            type="text"
            value={editDebtConcept}
            onChange={(e) => setEditDebtConcept(e.target.value)}
            required
            className="w-full bg-white/[0.07] border border-white/12 rounded-xl px-3.5 py-2 text-sm outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Monto</label>
            <input
              type="text"
              inputMode="decimal"
              value={editDebtAmountInput}
              onChange={(e) => setEditDebtAmountInput(sanitizeDecimalInput(e.target.value))}
              required
              className="w-full bg-white/[0.07] border border-white/12 rounded-xl px-3.5 py-2 text-sm outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Moneda</label>
            <select
              value={editDebtCurrency}
              onChange={(e) => setEditDebtCurrency(e.target.value as Currency)}
              className="w-full bg-[#1a1d26] border border-white/12 rounded-xl px-3 py-2 text-sm outline-none"
            >
              {ALL_CURRENCIES.map((curr) => (
                <option key={curr} value={curr}>
                  {curr}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setEditingDebt(null)}
            className="px-4 py-2 rounded-xl text-xs text-zinc-300 bg-white/[0.06] border border-white/10"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="px-5 py-2 rounded-xl text-xs font-medium bg-white/95 text-zinc-950"
          >
            Guardar cambios
          </button>
        </div>
      </form>
    </div>
  ) : null

  return (
    <div className="ios-ambient-bg min-h-dvh p-4 md:p-6 pb-28">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-light">
            {activeTab === 'planificados' ? 'Planificados' : 'Deudas'}
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            {activeTab === 'planificados'
              ? 'Organiza por sección y marca como pagado para descontar de tu cuenta'
              : 'Control de Me deben y Debo'}
          </p>
        </div>

        <SegmentedGlassControl
          ariaLabel="Sección principal"
          options={mainTabOptions}
          value={activeTab}
          onChange={setActiveTab}
          className="grid grid-cols-2 self-start sm:self-auto"
        />
      </div>

      {activeTab === 'planificados' ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
            <div className="ios-glass-surface rounded-2xl p-4">
              <p className="text-xs text-zinc-400">Pendiente planificado (ref. USD)</p>
              <p className="text-xl mt-1">{formatMoney(totalPendingUsd, 'USD')}</p>
            </div>
            <div className="ios-glass-surface rounded-2xl p-4">
              <p className="text-xs text-zinc-400">Pendiente planificado (ref. BS)</p>
              <p className="text-xl mt-1">{formatMoney(totalPendingBs, 'BS')}</p>
            </div>
          </div>

          <form
            onSubmit={handleCreate}
            className="ios-glass-surface rounded-2xl p-4 mb-6 space-y-3"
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
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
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
                    className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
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
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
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
                  onChange={(e) => setAmountInput(sanitizeDecimalInput(e.target.value))}
                  required
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Moneda del plan</label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as Currency)}
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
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
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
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
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none text-zinc-200"
                />
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={saving || accounts.length === 0}
                className="w-full sm:w-auto bg-white/95 text-zinc-950 rounded-xl px-6 py-2.5 text-sm font-medium disabled:opacity-50"
              >
                {saving ? 'Guardando...' : '+ Agregar planificado'}
              </button>
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <div className="flex items-center gap-2">
              <label htmlFor="cat-filter" className="text-xs text-zinc-400">
                Sección:
              </label>
              <select
                id="cat-filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="ios-glass-surface rounded-xl px-3 py-2 text-xs text-zinc-200 outline-none"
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
                  ? 'ios-glass-surface text-white border-white/25'
                  : 'ios-glass-card text-zinc-400'
              }`}
            >
              {showPaid ? 'Ocultar pagados' : 'Mostrar pagados'}
            </button>
          </div>

          {groupedByCategory.length === 0 ? (
            <div className="ios-glass-card rounded-2xl p-8 text-center text-zinc-400 text-sm">
              No hay gastos planificados en esta vista. Agrega uno arriba si quieres llevar ese control.
            </div>
          ) : (
            <div className="space-y-6">
              {groupedByCategory.map((group) => (
                <section key={group.category} className="space-y-3">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <h2 className="text-sm font-medium text-zinc-200">{group.category}</h2>
                    <span className="text-xs text-zinc-400">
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
                          className={`ios-glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            item.is_paid ? 'opacity-60' : ''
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
                              className="text-xs text-zinc-400 hover:text-red-400 px-2 py-1"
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
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
            <div className="ios-glass-surface rounded-2xl p-4 border-emerald-400/25">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-emerald-300 font-medium">Me deben</p>
                <select
                  aria-label="Divisa para ver Me deben"
                  value={meDebenDisplayCurrency}
                  onChange={(e) => setMeDebenDisplayCurrency(e.target.value as Currency)}
                  className="bg-white/[0.08] border border-white/15 rounded-lg px-2 py-1 text-[11px] text-zinc-200 outline-none"
                >
                  {ALL_CURRENCIES.map((curr) => (
                    <option key={curr} value={curr}>
                      {curr}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-xl mt-1.5 text-emerald-400">
                {formatMoney(pendingMeDebenConverted, meDebenDisplayCurrency)}
              </p>
            </div>

            <div className="ios-glass-surface rounded-2xl p-4 border-red-400/25">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-red-300 font-medium">Debo</p>
                <select
                  aria-label="Divisa para ver Debo"
                  value={deboDisplayCurrency}
                  onChange={(e) => setDeboDisplayCurrency(e.target.value as Currency)}
                  className="bg-white/[0.08] border border-white/15 rounded-lg px-2 py-1 text-[11px] text-zinc-200 outline-none"
                >
                  {ALL_CURRENCIES.map((curr) => (
                    <option key={curr} value={curr}>
                      {curr}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-xl mt-1.5 text-red-400">
                {formatMoney(pendingYoDeboConverted, deboDisplayCurrency)}
              </p>
            </div>
          </div>

          {/* Subpestañas deslizables: Me deben (verde) / Debo (rojo) */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div className="relative grid grid-cols-2 w-64 bg-white/[0.07] border border-white/10 p-1 rounded-xl">
              <div
                aria-hidden="true"
                className="absolute top-1 bottom-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-white/95 shadow-sm transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ transform: `translateX(${debtSubTab === 'YO_DEBO' ? '100%' : '0%'})` }}
              />
              <button
                type="button"
                onClick={() => setDebtSubTab('ME_DEBEN')}
                className={`relative z-10 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
                  debtSubTab === 'ME_DEBEN' ? 'text-emerald-600' : 'text-emerald-400/80 hover:text-emerald-300'
                }`}
              >
                Me deben
              </button>
              <button
                type="button"
                onClick={() => setDebtSubTab('YO_DEBO')}
                className={`relative z-10 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
                  debtSubTab === 'YO_DEBO' ? 'text-red-600' : 'text-red-400/80 hover:text-red-300'
                }`}
              >
                Debo
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowSettledDebts(!showSettledDebts)}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors ${
                showSettledDebts
                  ? 'ios-glass-surface text-white border-white/25'
                  : 'ios-glass-card text-zinc-400'
              }`}
            >
              {showSettledDebts ? 'Ocultar saldadas' : 'Mostrar saldadas'}
            </button>
          </div>

          <form
            onSubmit={handleCreateDebt}
            className="ios-glass-surface rounded-2xl p-4 mb-6 space-y-3"
          >
            <p className="text-xs text-zinc-400 font-medium uppercase tracking-wider">
              {debtSubTab === 'ME_DEBEN' ? 'Registrar préstamo que me deben' : 'Registrar deuda que debo'}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Persona o entidad</label>
                <input
                  type="text"
                  placeholder="Ej. Carlos, Banco, App..."
                  value={debtParty}
                  onChange={(e) => setDebtParty(e.target.value)}
                  required
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Concepto</label>
                <input
                  type="text"
                  placeholder="Ej. Almuerzo, préstamo..."
                  value={debtConcept}
                  onChange={(e) => setDebtConcept(e.target.value)}
                  required
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Monto</label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={debtAmountInput}
                  onChange={(e) => setDebtAmountInput(sanitizeDecimalInput(e.target.value))}
                  required
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Moneda</label>
                <select
                  value={debtCurrency}
                  onChange={(e) => setDebtCurrency(e.target.value as Currency)}
                  className="w-full bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm outline-none"
                >
                  {ALL_CURRENCIES.map((curr) => (
                    <option key={curr} value={curr}>
                      {curr}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="w-full sm:w-auto bg-white/95 text-zinc-950 rounded-xl px-6 py-2.5 text-sm font-medium"
              >
                + Agregar deuda
              </button>
            </div>
          </form>

          {visibleDebts.length === 0 ? (
            <div className="ios-glass-card rounded-2xl p-8 text-center text-zinc-400 text-sm">
              No hay registros en {debtSubTab === 'ME_DEBEN' ? 'Me deben' : 'Debo'} para esta vista.
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleDebts.map((debt) => (
                <div
                  key={debt.id}
                  className={`ios-glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    debt.settled ? 'opacity-60' : ''
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-base">{debt.party}</span>
                      {debt.settled && (
                        <span className="text-[10px] font-medium bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 px-2 py-0.5 rounded-md">
                          Saldada
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">{debt.concept}</p>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2.5">
                    <span
                      className={`text-base font-medium ${
                        debt.direction === 'ME_DEBEN' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {formatMoney(debt.amount, debt.currency)}
                    </span>

                    <button
                      type="button"
                      onClick={() => openEditDebtModal(debt)}
                      className="text-xs bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-zinc-200 px-3 py-1.5 rounded-xl"
                    >
                      Editar
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleDebtSettled(debt.id)}
                      className="text-xs bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-zinc-200 px-3 py-1.5 rounded-xl"
                    >
                      {debt.settled ? 'Reabrir' : 'Saldar'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteDebt(debt.id)}
                      className="text-xs text-zinc-400 hover:text-red-400 px-1.5 py-1"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <QuickAdd accounts={accounts} onSaved={loadData} />
      {mounted && editDebtModalNode ? createPortal(editDebtModalNode, document.body) : null}
    </div>
  )
}