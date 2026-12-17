export type Currency = 'BS' | 'USD' | 'USDT' | 'EUR' | 'COP'

export type LegacyOrCurrentCurrency = Currency | 'Bs' | 'VES'

export interface ExchangeRates {
  /** Cuántos BS equivale 1 USD (tasa oficial BCV) */
  usdToBs: number
  /** Cuántos BS equivale 1 EUR (tasa oficial BCV) */
  eurToBs: number
  /** Cuántos COP equivale 1 USD */
  usdToCop: number
  /** Cuántos BS equivale 1 USDT */
  usdtToBs: number
}

export interface Account {
  id: string
  user_id: string
  name: string
  currency: LegacyOrCurrentCurrency
  balance: number
}

export interface Transaction {
  id: string
  user_id: string
  account_id: string
  type: 'gasto' | 'ingreso'
  amount: number
  note: string | null
  date: string
}

export interface PlannedExpense {
  id: string
  user_id: string
  account_id: string
  title: string
  category?: string | null
  amount: number
  currency: LegacyOrCurrentCurrency
  due_date: string | null
  is_paid: boolean
}