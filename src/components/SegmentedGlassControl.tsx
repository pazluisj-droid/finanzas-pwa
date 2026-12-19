'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

interface Option<T extends string> {
  value: T
  label: string
}

interface Props<T extends string> {
  options: readonly Option<T>[] | Option<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel?: string
  className?: string
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect

export default function SegmentedGlassControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
}: Props<T>) {
  const containerRef = useRef<HTMLDivElement>(null)
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const [thumb, setThumb] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  })

  const measure = useCallback(() => {
    const container = containerRef.current
    const activeBtn = buttonRefs.current[value]
    if (!container || !activeBtn) return

    const left = activeBtn.offsetLeft - container.clientLeft
    const width = activeBtn.offsetWidth
    setThumb({ left, width, ready: true })
  }, [value])

  useIsomorphicLayoutEffect(() => {
    measure()
  }, [measure, options.length])

  useEffect(() => {
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [measure])

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`relative inline-flex items-center ios-glass-surface p-1 rounded-xl overflow-x-auto ${className}`}
    >
      {thumb.ready && (
        <span
          aria-hidden="true"
          className="ios-pill-thumb pointer-events-none absolute top-1 bottom-1 left-0 rounded-lg bg-white/90 shadow-sm"
          style={{
            width: `${thumb.width}px`,
            transform: `translate3d(${thumb.left}px, 0, 0)`,
          }}
        />
      )}

      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[opt.value] = el
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`relative z-10 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors duration-200 shrink-0 ${
              active ? 'text-zinc-950' : 'text-zinc-300 hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}