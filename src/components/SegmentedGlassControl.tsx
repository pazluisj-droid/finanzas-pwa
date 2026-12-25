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
  stretch?: boolean
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect

export default function SegmentedGlassControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
  stretch = false,
}: Props<T>) {
  const containerRef = useRef<HTMLDivElement>(null)
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const hasMeasuredOnce = useRef(false)
  const [pressedValue, setPressedValue] = useState<T | null>(null)

  const [thumb, setThumb] = useState<{
    left: number
    width: number
    ready: boolean
    animate: boolean
  }>({
    left: 0,
    width: 0,
    ready: false,
    animate: false,
  })

  const measure = useCallback(() => {
    const container = containerRef.current
    const activeBtn = buttonRefs.current[value]
    if (!container || !activeBtn) return

    const containerRect = container.getBoundingClientRect()
    const btnRect = activeBtn.getBoundingClientRect()

    const left = btnRect.left - containerRect.left + container.scrollLeft - container.clientLeft
    const width = btnRect.width

    setThumb((prev) => {
      const shouldAnimate = hasMeasuredOnce.current && prev.ready
      hasMeasuredOnce.current = true
      return { left, width, ready: true, animate: shouldAnimate }
    })
  }, [value])

  useIsomorphicLayoutEffect(() => {
    measure()
  }, [measure, options.length, stretch])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const ro = new ResizeObserver(() => measure())
    ro.observe(container)
    window.addEventListener('resize', measure)

    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (options.length === 0) return
    const currentIndex = options.findIndex((o) => o.value === value)
    if (currentIndex === -1) return

    if (e.key === 'ArrowRight') {
      e.preventDefault()
      const next = options[(currentIndex + 1) % options.length]
      onChange(next.value)
      buttonRefs.current[next.value]?.focus()
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      const prev = options[(currentIndex - 1 + options.length) % options.length]
      onChange(prev.value)
      buttonRefs.current[prev.value]?.focus()
    }
  }

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className={`relative ${
        stretch ? 'grid w-full items-center' : 'inline-flex items-center overflow-x-auto no-scrollbar'
      } ios-glass-surface p-1 rounded-xl ${className}`}
    >
      {thumb.ready && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-1 bottom-1 left-0 rounded-lg bg-white/90 shadow-sm ${
            thumb.animate ? 'ios-pill-thumb' : ''
          }`}
          style={{
            width: `${thumb.width}px`,
            transform: `translate3d(${thumb.left}px, 0, 0)`,
          }}
        />
      )}

      {options.map((opt) => {
        const active = opt.value === value
        const pressed = pressedValue === opt.value
        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[opt.value] = el
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onPointerDown={() => setPressedValue(opt.value)}
            onPointerUp={() => setPressedValue(null)}
            onPointerLeave={() => setPressedValue(null)}
            onPointerCancel={() => setPressedValue(null)}
            onClick={() => onChange(opt.value)}
            className={`relative z-10 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${
              stretch ? 'w-full text-center truncate' : 'shrink-0'
            } ${active ? 'text-zinc-950' : 'text-zinc-300 hover:text-white'} ${
              pressed ? 'scale-95' : 'scale-100'
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}