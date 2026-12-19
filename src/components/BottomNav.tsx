'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

const navItems = [
  { href: '/', label: 'Inicio', icon: '🏠' },
  { href: '/movimientos', label: 'Movimientos', icon: '💳' },
  { href: '/planificados', label: 'Planificados', icon: '📅' },
  { href: '/cuentas', label: 'Cuentas', icon: '🏦' },
]

export default function BottomNav() {
  const pathname = usePathname()
  const navRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<(HTMLAnchorElement | null)[]>([])

  const activeIndex = Math.max(
    0,
    navItems.findIndex((item) =>
      item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)
    )
  )

  const [pill, setPill] = useState({ left: 0, width: 0, ready: false })

  useEffect(() => {
    const updatePill = () => {
      const container = navRef.current
      const activeEl = itemRefs.current[activeIndex]
      if (!container || !activeEl) return
      const cRect = container.getBoundingClientRect()
      const aRect = activeEl.getBoundingClientRect()
      setPill({
        left: aRect.left - cRect.left,
        width: aRect.width,
        ready: true,
      })
    }

    updatePill()
    const raf = requestAnimationFrame(updatePill)
    window.addEventListener('resize', updatePill)

    const observer =
      typeof ResizeObserver !== 'undefined' && navRef.current
        ? new ResizeObserver(updatePill)
        : null
    if (observer && navRef.current) observer.observe(navRef.current)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', updatePill)
      observer?.disconnect()
    }
  }, [activeIndex, pathname])

  return (
    <nav
      aria-label="Navegación principal"
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 'calc(12px + env(safe-area-inset-bottom, 0px))',
        zIndex: 950,
        transform: 'translate3d(0, 0, 0)',
        pointerEvents: 'none',
      }}
      className="mx-auto w-[calc(100%-1.5rem)] max-w-lg"
    >
      <div
        ref={navRef}
        style={{ pointerEvents: 'auto' }}
        className="relative grid grid-cols-4 items-center rounded-2xl p-1.5 bg-[#12151e]/88 backdrop-blur-2xl border border-white/15 shadow-[0_12px_36px_rgba(0,0,0,0.55)]"
      >
        <div
          aria-hidden="true"
          className="ios-pill-thumb absolute top-1.5 bottom-1.5 rounded-xl bg-white/15 border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]"
          style={{
            left: `${pill.left}px`,
            width: `${pill.width}px`,
            opacity: pill.ready ? 1 : 0,
          }}
        />

        {navItems.map((item, idx) => {
          const active = idx === activeIndex
          return (
            <Link
              key={item.href}
              href={item.href}
              ref={(el) => {
                itemRefs.current[idx] = el
              }}
              className={`relative z-10 flex flex-col items-center justify-center py-1.5 rounded-xl transition-colors duration-200 ${
                active ? 'text-white font-medium' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <span className="text-base leading-none mb-0.5">{item.icon}</span>
              <span className="text-[11px] leading-tight">{item.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}