import type { Metadata, Viewport } from 'next'
import './globals.css'
import BottomNav from '@/components/BottomNav'

export const metadata: Metadata = {
  title: 'Finanzas',
  description: 'Control personal de cuentas, movimientos y planificados',
}

export const viewport: Viewport = {
  themeColor: '#07070a',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className="dark overflow-x-clip">
      <body className="ios-ambient-bg min-h-dvh overflow-x-clip text-zinc-100 antialiased selection:bg-sky-400/30">
        <div className="min-h-dvh relative">{children}</div>
        <BottomNav />
      </body>
    </html>
  )
}