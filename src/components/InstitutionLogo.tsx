'use client'

import { useEffect, useState } from 'react'

interface InstitutionLogoProps {
  name: string
  size?: 'sm' | 'md' | 'lg'
}

interface InstitutionMatch {
  fileName: string
  fallbackLabel: string
  accentClass: string
}

const INSTITUTIONS: { keywords: string[]; meta: InstitutionMatch }[] = [
  {
    keywords: ['bancamiga'],
    meta: {
      fileName: 'bancamiga.png',
      fallbackLabel: 'BM',
      accentClass: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
    },
  },
  {
    keywords: ['bancolombia'],
    meta: {
      fileName: 'bancolombia.png',
      fallbackLabel: 'BC',
      accentClass: 'bg-yellow-400/15 text-yellow-300 border-yellow-400/30',
    },
  },
  {
    keywords: ['banesco'],
    meta: {
      fileName: 'banesco.png',
      fallbackLabel: 'BN',
      accentClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    },
  },
  {
    keywords: ['banplus'],
    meta: {
      fileName: 'banplus.png',
      fallbackLabel: 'BP',
      accentClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    },
  },
  {
    keywords: ['binance'],
    meta: {
      fileName: 'binance.png',
      fallbackLabel: 'BNB',
      accentClass: 'bg-amber-400/15 text-amber-300 border-amber-400/30',
    },
  },
  {
    keywords: ['bnc', 'banco nacional de credito'],
    meta: {
      fileName: 'bnc.png',
      fallbackLabel: 'BNC',
      accentClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
    },
  },
  {
    keywords: ['davivienda'],
    meta: {
      fileName: 'davivienda.png',
      fallbackLabel: 'DV',
      accentClass: 'bg-red-500/15 text-red-300 border-red-500/30',
    },
  },
  {
    keywords: ['efectivo', 'cash'],
    meta: {
      fileName: 'efectivo.png',
      fallbackLabel: 'EF',
      accentClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    },
  },
  {
    keywords: ['mercantil panama', 'panama'],
    meta: {
      fileName: 'mercantil-panama.png',
      fallbackLabel: 'MP',
      accentClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
    },
  },
  {
    keywords: ['mercantil'],
    meta: {
      fileName: 'mercantil.png',
      fallbackLabel: 'MC',
      accentClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
    },
  },
  {
    keywords: ['nequi'],
    meta: {
      fileName: 'nequi.png',
      fallbackLabel: 'NQ',
      accentClass: 'bg-pink-500/15 text-pink-300 border-pink-500/30',
    },
  },
  {
    keywords: ['paypal'],
    meta: {
      fileName: 'paypal.png',
      fallbackLabel: 'PP',
      accentClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    },
  },
  {
    keywords: ['provincial', 'bbva'],
    meta: {
      fileName: 'provincial.png',
      fallbackLabel: 'BBVA',
      accentClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    },
  },
  {
    keywords: ['rappi', 'rapi'],
    meta: {
      fileName: 'rappi.png',
      fallbackLabel: 'RP',
      accentClass: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
    },
  },
  {
    keywords: ['bvc', 'venezolano de credito', 'caiman'],
    meta: {
      fileName: 'venezolano-de-credito.png',
      fallbackLabel: 'BVC',
      accentClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    },
  },
  {
    keywords: ['wally'],
    meta: {
      fileName: 'wally.png',
      fallbackLabel: 'WL',
      accentClass: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30',
    },
  },
  {
    keywords: ['bdv', 'banco de venezuela', 'venezuela'],
    meta: {
      fileName: 'bdv.png',
      fallbackLabel: 'BDV',
      accentClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    },
  },
  {
    keywords: ['zinli'],
    meta: {
      fileName: 'zinli.png',
      fallbackLabel: 'ZN',
      accentClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
    },
  },
]

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function resolveInstitution(name: string): InstitutionMatch {
  const normalized = normalizeText(name)
  for (const entry of INSTITUTIONS) {
    if (entry.keywords.some((kw) => normalized.includes(kw))) {
      return entry.meta
    }
  }

  const clean = name.replace(/[^a-zA-Z0-9\s]/g, '').trim()
  const words = clean.split(/\s+/).filter(Boolean)
  const fallbackLabel =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : (words[0]?.slice(0, 2) || 'CT').toUpperCase()

  return {
    fileName: '',
    fallbackLabel,
    accentClass: 'bg-zinc-800 text-zinc-200 border-zinc-700',
  }
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'w-6 h-6 text-[10px] rounded-lg',
  md: 'w-10 h-10 text-xs rounded-xl',
  lg: 'w-12 h-12 text-sm rounded-2xl',
}

const SIZE_PX: Record<'sm' | 'md' | 'lg', number> = {
  sm: 24,
  md: 40,
  lg: 48,
}

export default function InstitutionLogo({ name, size = 'md' }: InstitutionLogoProps) {
  const meta = resolveInstitution(name)
  const [imgFailed, setImgFailed] = useState(false)
  const [retryCount, setRetryCount] = useState(0)
  const px = SIZE_PX[size]

  useEffect(() => {
    setImgFailed(false)
    setRetryCount(0)
  }, [name, meta.fileName])

  const baseSrc = meta.fileName ? `/logos/${meta.fileName}` : ''
  const src = baseSrc && retryCount > 0 ? `${baseSrc}?v=${retryCount}` : baseSrc

  const handleImgError = () => {
    if (retryCount < 1) {
      setRetryCount((prev) => prev + 1)
    } else {
      setImgFailed(true)
    }
  }

  if (src && !imgFailed) {
    return (
      <div
        style={{ width: px, height: px, minWidth: px, minHeight: px }}
        className={`${SIZE_CLASSES[size]} border border-white/10 flex items-center justify-center overflow-hidden shrink-0`}
        title={name}
      >
        <img
          src={src}
          alt={name}
          decoding="async"
          onError={handleImgError}
          className="w-full h-full object-cover"
        />
      </div>
    )
  }

  return (
    <div
      style={{ width: px, height: px, minWidth: px, minHeight: px }}
      className={`${SIZE_CLASSES[size]} border flex items-center justify-center font-semibold shrink-0 ${meta.accentClass}`}
      title={name}
    >
      {meta.fallbackLabel}
    </div>
  )
}