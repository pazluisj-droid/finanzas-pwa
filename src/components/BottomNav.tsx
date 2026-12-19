'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const NAV_ITEMS = [
  { href: '/', label: 'Inicio' },
  { href: '/movimientos', label: 'Movimientos' },
  { href: '/planificados', label: 'Planificados' },
  { href: '/cuentas', label: 'Cuentas' },
]

export default function BottomNav() {
  const pathname = usePathname()

  if (pathname === '/login') return null

  return (
    <nav
      aria-label="Navegación principal"
      className="fixed bottom-3 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-md"
    >
      <div className="ios-glass-modal rounded-2xl p-1.5 grid grid-cols-4 gap-1">
        {NAV_ITEMS.map((item) => {
          const active =
            item.href === '/'
              ? pathname === '/'
              : pathname.startsWith(item.href)

          return (
            <Link
              key={item.href}
              href={item.href}
              className={`text-center py-2 px-2 rounded-xl text-xs font-medium transition-all duration-200 ${
                active
                  ? 'bg-white/90 text-zinc-950 shadow-sm'
                  : 'text-zinc-300 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              {item.label}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}