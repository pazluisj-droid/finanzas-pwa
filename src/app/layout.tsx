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
    <html lang="es" className="dark">
      <body className="ios-ambient-bg min-h-dvh text-zinc-100 antialiased selection:bg-sky-400/30">
        <main className="min-h-dvh">{children}</main>
        <BottomNav />
      </body>
    </html>
  )
}