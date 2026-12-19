import { supabase } from '@/lib/supabase'
import { normalizeCurrency } from '@/lib/rates'
import type { Currency, DebtDirection, DebtItem } from '@/types'

const LEGACY_DEBTS_KEY = 'app_debts_v1'

interface DebtRow {
  id: string
  direction: DebtDirection
  party: string
  concept: string
  amount: number | string
  currency: string
  settled: boolean
}

function mapRow(row: DebtRow): DebtItem {
  return {
    id: row.id,
    direction: row.direction === 'YO_DEBO' ? 'YO_DEBO' : 'ME_DEBEN',
    party: row.party,
    concept: row.concept,
    amount: Number(row.amount) || 0,
    currency: normalizeCurrency(row.currency),
    settled: Boolean(row.settled),
  }
}

export async function fetchAndMigrateDebts(userId: string): Promise<DebtItem[]> {
  const { data, error } = await supabase
    .from('debts')
    .select('id, direction, party, concept, amount, currency, settled')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })

  if (error) throw error

  const rows = (data || []) as DebtRow[]

  // Migración única si había registros locales y la nube está vacía
  if (rows.length === 0 && typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(LEGACY_DEBTS_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed) && parsed.length > 0) {
          const payload = parsed
            .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
            .map((d) => ({
              user_id: userId,
              direction: d.direction === 'YO_DEBO' ? 'YO_DEBO' : 'ME_DEBEN',
              party: String(d.party || 'Sin nombre').trim(),
              concept: String(d.concept || 'Sin concepto').trim(),
              amount: Math.max(0, Number(d.amount) || 0),
              currency: normalizeCurrency(String(d.currency || 'USD')),
              settled: Boolean(d.settled),
            }))

          if (payload.length > 0) {
            const { data: inserted, error: insErr } = await supabase
              .from('debts')
              .insert(payload)
              .select('id, direction, party, concept, amount, currency, settled')

            if (!insErr && inserted) {
              localStorage.removeItem(LEGACY_DEBTS_KEY)
              return (inserted as DebtRow[]).map(mapRow)
            }
          }
        }
      }
    } catch {}
  }

  return rows.map(mapRow)
}

export async function createDebtInCloud(
  userId: string,
  input: Omit<DebtItem, 'id' | 'settled'>
): Promise<DebtItem> {
  const { data, error } = await supabase
    .from('debts')
    .insert({
      user_id: userId,
      direction: input.direction,
      party: input.party.trim(),
      concept: input.concept.trim(),
      amount: Number(input.amount.toFixed(2)),
      currency: input.currency,
      settled: false,
    })
    .select('id, direction, party, concept, amount, currency, settled')
    .single()

  if (error) throw error
  return mapRow(data as DebtRow)
}

export async function updateDebtInCloud(
  id: string,
  patch: Partial<Omit<DebtItem, 'id'>>
): Promise<void> {
  const payload: Record<string, unknown> = {}
  if (patch.direction !== undefined) payload.direction = patch.direction
  if (patch.party !== undefined) payload.party = patch.party.trim()
  if (patch.concept !== undefined) payload.concept = patch.concept.trim()
  if (patch.amount !== undefined) payload.amount = Number(patch.amount.toFixed(2))
  if (patch.currency !== undefined) payload.currency = patch.currency
  if (patch.settled !== undefined) payload.settled = patch.settled

  const { error } = await supabase.from('debts').update(payload).eq('id', id)
  if (error) throw error
}

export async function deleteDebtInCloud(id: string): Promise<void> {
  const { error } = await supabase.from('debts').delete().eq('id', id)
  if (error) throw error
}