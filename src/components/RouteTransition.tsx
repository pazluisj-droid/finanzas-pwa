'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'

interface NavTransitionDetail {
  direction?: 'left' | 'right'
}

export default function RouteTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const [direction, setDirection] = useState<'left' | 'right'>('right')
  const [burst, setBurst] = useState(0)

  useEffect(() => {
    const handleNavTransition = (event: Event) => {
      const customEvent = event as CustomEvent<NavTransitionDetail>
      if (customEvent.detail?.direction === 'left' || customEvent.detail?.direction === 'right') {
        setDirection(customEvent.detail.direction)
      }
      setBurst((prev) => prev + 1)
    }

    window.addEventListener('app-nav-transition', handleNavTransition)
    return () => {
      window.removeEventListener('app-nav-transition', handleNavTransition)
    }
  }, [])

  const animClass = direction === 'left' ? 'app-soft-enter' : 'app-tab-sweep'

  return (
    <div
      key={`${pathname}-${burst}`}
      className={`min-h-dvh relative ${animClass}`}
    >
      {children}
    </div>
  )
}