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
  const prevIndexRef = useRef<number | null>(null)

  const activeIndex = Math.max(
    0,
    navItems.findIndex((item) =>
      item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)
    )
  )

  const [pill, setPill] = useState({ x: 0, width: 0, ready: false })
  const [pressedIdx, setPressedIdx] = useState<number | null>(null)

  useEffect(() => {
    let rafId = 0

    const updatePill = () => {
      const container = navRef.current
      const activeEl = itemRefs.current[activeIndex]
      if (!container || !activeEl) return

      const cRect = container.getBoundingClientRect()
      const aRect = activeEl.getBoundingClientRect()
      const nextX = aRect.left - cRect.left
      const nextWidth = aRect.width

      setPill((prev) => {
        if (
          prev.ready &&
          Math.abs(prev.x - nextX) < 0.5 &&
          Math.abs(prev.width - nextWidth) < 0.5
        ) {
          return prev
        }
        return { x: nextX, width: nextWidth, ready: true }
      })
    }

    updatePill()
    rafId = requestAnimationFrame(updatePill)

    if (prevIndexRef.current !== null && prevIndexRef.current !== activeIndex) {
      const direction = activeIndex > prevIndexRef.current ? 'right' : 'left'
      window.dispatchEvent(
        new CustomEvent('app-nav-transition', {
          detail: { from: prevIndexRef.current, to: activeIndex, direction },
        })
      )
    }
    prevIndexRef.current = activeIndex

    window.addEventListener('resize', updatePill)
    const observer =
      typeof ResizeObserver !== 'undefined' && navRef.current
        ? new ResizeObserver(updatePill)
        : null
    if (observer && navRef.current) observer.observe(navRef.current)

    return () => {
      cancelAnimationFrame(rafId)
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
          className="absolute top-1.5 bottom-1.5 left-0 rounded-xl bg-white/15 border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] will-change-transform"
          style={{
            width: `${pill.width}px`,
            transform: `translate3d(${pill.x}px, 0, 0)`,
            opacity: pill.ready ? 1 : 0,
            transition:
              'transform 360ms cubic-bezier(0.22, 1, 0.36, 1), width 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out',
          }}
        />

        {navItems.map((item, idx) => {
          const active = idx === activeIndex
          const pressed = pressedIdx === idx
          return (
            <Link
              key={item.href}
              href={item.href}
              ref={(el) => {
                itemRefs.current[idx] = el
              }}
              onPointerDown={() => setPressedIdx(idx)}
              onPointerUp={() => setPressedIdx(null)}
              onPointerLeave={() => setPressedIdx(null)}
              onPointerCancel={() => setPressedIdx(null)}
              className={`relative z-10 flex flex-col items-center justify-center py-1.5 rounded-xl transition-all duration-200 ${
                active ? 'text-white font-medium' : 'text-zinc-400 hover:text-zinc-200'
              } ${pressed ? 'scale-95' : 'scale-100'}`}
            >
              <span
                className={`text-base leading-none mb-0.5 transition-transform duration-300 ease-out ${
                  active ? '-translate-y-0.5 scale-105' : 'translate-y-0 scale-100'
                }`}
              >
                {item.icon}
              </span>
              <span className="text-[11px] leading-tight">{item.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}