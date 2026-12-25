'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '@/lib/supabase'
import SegmentedGlassControl from '@/components/SegmentedGlassControl'

interface QuickNote {
  id: string
  title: string
  body: string
  drawingDataUrl?: string | null
  pinned: boolean
  flagged: boolean
  updatedAt: string
}

interface ShoppingItem {
  id: string
  text: string
  checked: boolean
}

interface ShoppingList {
  id: string
  name: string
  items: ShoppingItem[]
  expanded: boolean
}

interface Props {
  open: boolean
  onClose: () => void
  anchorRect?: { top: number; left: number; width: number; height: number } | null
}

const NOTES_CACHE_KEY = 'app_quick_notes_cache_v1'
const LISTS_CACHE_KEY = 'app_shopping_lists_cache_v1'
const OPEN_ANIM_MS = 340
const CLOSE_ANIM_MS = 250

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export default function NotesAndListsModal({ open, onClose, anchorRect }: Props) {
  const [mounted, setMounted] = useState(false)
  const [visible, setVisible] = useState(false)
  const [closing, setClosing] = useState(false)
  const [entered, setEntered] = useState(false)
  const [originOffset, setOriginOffset] = useState<{ x: number; y: number }>({ x: 140, y: -220 })

  const closeTimerRef = useRef<number | null>(null)
  const enterRafRef = useRef<number | null>(null)

  const [tab, setTab] = useState<'notes' | 'lists'>('notes')
  const [userId, setUserId] = useState<string | null>(null)

  // Notas rápidas
  const [notes, setNotes] = useState<QuickNote[]>([])
  const [noteTitle, setNoteTitle] = useState('')
  const [noteBody, setNoteBody] = useState('')
  const [noteFlagged, setNoteFlagged] = useState(false)
  const [noteMode, setNoteMode] = useState<'text' | 'pencil'>('text')
  const [pencilTool, setPencilTool] = useState<'pen' | 'eraser'>('pen')
  const [noteDrawing, setNoteDrawing] = useState<string | null>(null)
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [editNoteTitle, setEditNoteTitle] = useState('')
  const [editNoteBody, setEditNoteBody] = useState('')

  // Canvas Apple Pencil
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const isDrawingRef = useRef(false)
  const lastPointRef = useRef<{ x: number; y: number } | null>(null)

  // Listas de compras
  const [lists, setLists] = useState<ShoppingList[]>([])
  const [newListName, setNewListName] = useState('')
  const [draftItems, setDraftItems] = useState<Record<string, string>>({})
  const [editingItemKey, setEditingItemKey] = useState<string | null>(null)
  const [editItemText, setEditItemText] = useState('')

  const tabOptions = useMemo(
    () => [
      { value: 'notes' as const, label: 'Notas rápidas' },
      { value: 'lists' as const, label: 'Listas de compras' },
    ],
    []
  )

  const clearAnimTimers = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    if (enterRafRef.current !== null) {
      window.cancelAnimationFrame(enterRafRef.current)
      enterRafRef.current = null
    }
  }

  const triggerClose = () => {
    if (!visible || closing) return
    clearAnimTimers()
    setClosing(true)
    setEntered(false)
    closeTimerRef.current = window.setTimeout(() => {
      setVisible(false)
      setClosing(false)
      closeTimerRef.current = null
      onClose()
    }, CLOSE_ANIM_MS)
  }

  useEffect(() => {
    setMounted(true)
    return () => clearAnimTimers()
  }, [])

  useEffect(() => {
    clearAnimTimers()
    if (open) {
      if (anchorRect && typeof window !== 'undefined') {
        const ax = anchorRect.left + anchorRect.width / 2
        const ay = anchorRect.top + anchorRect.height / 2
        setOriginOffset({
          x: ax - window.innerWidth / 2,
          y: ay - window.innerHeight / 2,
        })
      }
      setClosing(false)
      setEntered(false)
      setVisible(true)
      enterRafRef.current = window.requestAnimationFrame(() => {
        enterRafRef.current = window.requestAnimationFrame(() => {
          setEntered(true)
        })
      })
    } else if (visible) {
      setClosing(true)
      setEntered(false)
      closeTimerRef.current = window.setTimeout(() => {
        setVisible(false)
        setClosing(false)
        closeTimerRef.current = null
      }, CLOSE_ANIM_MS)
    }
  }, [open, anchorRect])

  const persistLocalCache = (nextNotes: QuickNote[], nextLists: ShoppingList[]) => {
    try {
      localStorage.setItem(NOTES_CACHE_KEY, JSON.stringify(nextNotes))
      localStorage.setItem(LISTS_CACHE_KEY, JSON.stringify(nextLists))
    } catch {}
  }

  useEffect(() => {
    if (!visible) return

    let active = true
    const init = async () => {
      let cachedNotes: QuickNote[] = []
      let cachedLists: ShoppingList[] = []
      try {
        cachedNotes = JSON.parse(localStorage.getItem(NOTES_CACHE_KEY) || '[]')
        cachedLists = JSON.parse(localStorage.getItem(LISTS_CACHE_KEY) || '[]')
      } catch {}

      if (active) {
        if (Array.isArray(cachedNotes)) setNotes(cachedNotes)
        if (Array.isArray(cachedLists)) setLists(cachedLists)
      }

      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user || !active) return
      setUserId(user.id)

      const [{ data: noteRows, error: noteErr }, { data: listRows, error: listErr }] =
        await Promise.all([
          supabase
            .from('quick_notes')
            .select('*')
            .eq('user_id', user.id)
            .order('pinned', { ascending: false })
            .order('updated_at', { ascending: false }),
          supabase
            .from('shopping_lists')
            .select('*')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false }),
        ])

      if (!active || noteErr || listErr) return

      const mappedNotes: QuickNote[] = (noteRows || []).map((r: any) => ({
        id: String(r.id),
        title: r.title || '',
        body: r.body || '',
        drawingDataUrl: r.drawing_data_url || null,
        pinned: Boolean(r.pinned),
        flagged: Boolean(r.flagged),
        updatedAt: r.updated_at || new Date().toISOString(),
      }))

      const mappedLists: ShoppingList[] = (listRows || []).map((r: any, idx: number) => ({
        id: String(r.id),
        name: r.name || 'Lista',
        items: Array.isArray(r.items) ? r.items : [],
        expanded: idx === 0,
      }))

      // Conserva dibujos locales si la tabla en Supabase aún no tiene drawing_data_url
      const byId = new Map(cachedNotes.map((n) => [n.id, n]))
      const mergedNotes = mappedNotes.map((n) => ({
        ...n,
        drawingDataUrl: n.drawingDataUrl ?? byId.get(n.id)?.drawingDataUrl ?? null,
      }))

      setNotes(mergedNotes)
      setLists(mappedLists)
      persistLocalCache(mergedNotes, mappedLists)
    }

    init()
    return () => {
      active = false
    }
  }, [visible])

  // Inicializar / restaurar lienzo de Apple Pencil cuando se abre el modo lápiz
  useEffect(() => {
    if (!visible || tab !== 'notes' || noteMode !== 'pencil') return
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const width = canvas.clientWidth || 440
    const height = 210
    canvas.width = Math.floor(width * dpr)
    canvas.height = Math.floor(height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    if (noteDrawing) {
      const img = new Image()
      img.onload = () => {
        ctx.clearRect(0, 0, width, height)
        ctx.drawImage(img, 0, 0, width, height)
      }
      img.src = noteDrawing
    }
  }, [visible, tab, noteMode, noteDrawing])

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: e.pressure && e.pressure > 0 ? e.pressure : 0.5,
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // En iPad con Apple Pencil prioriza pen; permite mouse/touch también
    if (e.pointerType === 'touch' && e.width > 16) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const pt = getCanvasPoint(e)
    isDrawingRef.current = true
    lastPointRef.current = { x: pt.x, y: pt.y }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !lastPointRef.current) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const pt = getCanvasPoint(e)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    if (pencilTool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out'
      ctx.lineWidth = 18
    } else {
      ctx.globalCompositeOperation = 'source-over'
      ctx.strokeStyle = '#f4f4f5'
      ctx.lineWidth = e.pointerType === 'pen' ? Math.max(1.6, pt.pressure * 4.2) : 2.6
    }

    ctx.beginPath()
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y)
    ctx.lineTo(pt.x, pt.y)
    ctx.stroke()
    ctx.globalCompositeOperation = 'source-over'

    lastPointRef.current = { x: pt.x, y: pt.y }
  }

  const commitCanvasStroke = () => {
    if (!isDrawingRef.current) return
    isDrawingRef.current = false
    lastPointRef.current = null
    const canvas = canvasRef.current
    if (!canvas) return
    setNoteDrawing(canvas.toDataURL('image/png'))
  }

  const clearCanvas = () => {
    const canvas = canvasRef.current
    if (canvas) {
      const ctx = canvas.getContext('2d')
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
    setNoteDrawing(null)
  }

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanBody = noteBody.trim()
    const cleanTitle = noteTitle.trim()
    if (!cleanBody && !cleanTitle && !noteDrawing) return

    const newNote: QuickNote = {
      id: uid(),
      title: cleanTitle,
      body: cleanBody,
      drawingDataUrl: noteDrawing,
      pinned: false,
      flagged: noteFlagged,
      updatedAt: new Date().toISOString(),
    }

    const next = [newNote, ...notes]
    setNotes(next)
    persistLocalCache(next, lists)
    setNoteTitle('')
    setNoteBody('')
    setNoteDrawing(null)
    setNoteFlagged(false)
    setNoteMode('text')

    if (userId) {
      const { error } = await supabase.from('quick_notes').insert({
        id: newNote.id,
        user_id: userId,
        title: newNote.title || null,
        body: newNote.body,
        drawing_data_url: newNote.drawingDataUrl,
        pinned: newNote.pinned,
        flag_style: 'circle',
        flagged: newNote.flagged,
        updated_at: newNote.updatedAt,
      })
      if (error) {
        await supabase.from('quick_notes').insert({
          id: newNote.id,
          user_id: userId,
          title: newNote.title || null,
          body: newNote.body,
          pinned: newNote.pinned,
          flag_style: 'circle',
          flagged: newNote.flagged,
          updated_at: newNote.updatedAt,
        })
      }
    }
  }

  const startEditingNote = (note: QuickNote) => {
    setEditingNoteId(note.id)
    setEditNoteTitle(note.title)
    setEditNoteBody(note.body)
  }

  const commitNoteEdit = async (note: QuickNote) => {
    const cleanTitle = editNoteTitle.trim()
    const cleanBody = editNoteBody.trim()
    setEditingNoteId(null)

    if (cleanTitle === note.title && cleanBody === note.body) return

    const updated: QuickNote = {
      ...note,
      title: cleanTitle,
      body: cleanBody,
      updatedAt: new Date().toISOString(),
    }

    const next = notes.map((n) => (n.id === note.id ? updated : n))
    setNotes(next)
    persistLocalCache(next, lists)

    if (userId) {
      await supabase
        .from('quick_notes')
        .update({
          title: updated.title || null,
          body: updated.body,
          updated_at: updated.updatedAt,
        })
        .eq('id', note.id)
    }
  }

  const toggleNotePin = async (note: QuickNote) => {
    const updated = { ...note, pinned: !note.pinned, updatedAt: new Date().toISOString() }
    const next = notes
      .map((n) => (n.id === note.id ? updated : n))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned))
    setNotes(next)
    persistLocalCache(next, lists)

    if (userId) {
      await supabase
        .from('quick_notes')
        .update({ pinned: updated.pinned, updated_at: updated.updatedAt })
        .eq('id', note.id)
    }
  }

  const toggleNoteFlag = async (note: QuickNote) => {
    const updated = { ...note, flagged: !note.flagged, updatedAt: new Date().toISOString() }
    const next = notes.map((n) => (n.id === note.id ? updated : n))
    setNotes(next)
    persistLocalCache(next, lists)

    if (userId) {
      await supabase
        .from('quick_notes')
        .update({ flagged: updated.flagged, updated_at: updated.updatedAt })
        .eq('id', note.id)
    }
  }

  const deleteNote = async (id: string) => {
    const next = notes.filter((n) => n.id !== id)
    setNotes(next)
    persistLocalCache(next, lists)

    if (userId) {
      await supabase.from('quick_notes').delete().eq('id', id)
    }
  }

  const handleAddList = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanName = newListName.trim()
    if (!cleanName) return

    const newList: ShoppingList = {
      id: uid(),
      name: cleanName,
      items: [],
      expanded: true,
    }

    const next = [newList, ...lists]
    setLists(next)
    persistLocalCache(notes, next)
    setNewListName('')

    if (userId) {
      await supabase.from('shopping_lists').insert({
        id: newList.id,
        user_id: userId,
        name: newList.name,
        items: newList.items,
      })
    }
  }

  const syncListItems = async (listId: string, nextItems: ShoppingItem[]) => {
    const nextLists = lists.map((l) => (l.id === listId ? { ...l, items: nextItems } : l))
    setLists(nextLists)
    persistLocalCache(notes, nextLists)

    if (userId) {
      await supabase
        .from('shopping_lists')
        .update({ items: nextItems, updated_at: new Date().toISOString() })
        .eq('id', listId)
    }
  }

  const handleAddListItem = async (list: ShoppingList) => {
    const raw = (draftItems[list.id] || '').trim()
    if (!raw) return

    const nextItems: ShoppingItem[] = [
      ...list.items,
      { id: uid(), text: raw, checked: false },
    ]
    setDraftItems((prev) => ({ ...prev, [list.id]: '' }))
    await syncListItems(list.id, nextItems)
  }

  const startEditingItem = (listId: string, item: ShoppingItem) => {
    setEditingItemKey(`${listId}:${item.id}`)
    setEditItemText(item.text)
  }

  const commitItemEdit = async (list: ShoppingList, itemId: string) => {
    const clean = editItemText.trim()
    setEditingItemKey(null)
    if (!clean) return

    const current = list.items.find((i) => i.id === itemId)
    if (!current || current.text === clean) return

    const nextItems = list.items.map((it) =>
      it.id === itemId ? { ...it, text: clean } : it
    )
    await syncListItems(list.id, nextItems)
  }

  const toggleListItem = async (list: ShoppingList, itemId: string) => {
    const nextItems = list.items.map((it) =>
      it.id === itemId ? { ...it, checked: !it.checked } : it
    )
    await syncListItems(list.id, nextItems)
  }

  const deleteListItem = async (list: ShoppingList, itemId: string) => {
    const nextItems = list.items.filter((it) => it.id !== itemId)
    await syncListItems(list.id, nextItems)
  }

  const deleteList = async (listId: string) => {
    const next = lists.filter((l) => l.id !== listId)
    setLists(next)
    persistLocalCache(notes, next)

    if (userId) {
      await supabase.from('shopping_lists').delete().eq('id', listId)
    }
  }

  const toggleExpandList = (listId: string) => {
    setLists((prev) =>
      prev.map((l) => (l.id === listId ? { ...l, expanded: !l.expanded } : l))
    )
  }

  if (!mounted || !visible) return null

  const sortedNotes = [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned))
  const isExpanded = visible && !closing && entered
  const sweepX = Math.max(-220, Math.min(220, originOffset.x * 0.72))
  const sweepY = Math.max(-280, Math.min(240, originOffset.y * 0.68))

  const modalNode = (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2147483640,
        opacity: isExpanded ? 1 : 0,
        transition: `opacity ${closing ? CLOSE_ANIM_MS : 240}ms ease-out`,
      }}
      className="isolate bg-black/75 backdrop-blur-md flex items-end md:items-center justify-center px-3 pt-3 pb-4"
      onClick={triggerClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          transformOrigin: '88% 12%',
          transform: isExpanded
            ? 'translate3d(0, 0, 0) scale(1)'
            : `translate3d(${sweepX}px, ${sweepY}px, 0) scale(0.32)`,
          opacity: isExpanded ? 1 : 0,
          transition: `transform ${closing ? CLOSE_ANIM_MS : OPEN_ANIM_MS}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${closing ? 180 : 220}ms ease-out`,
          willChange: 'transform, opacity',
        }}
        className="ios-glass-modal w-full max-w-xl rounded-3xl p-5 pb-24 md:pb-5 max-h-[85dvh] overflow-y-auto overscroll-contain space-y-4 text-white"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-lg font-medium">Notas y listas</h3>
          <button
            type="button"
            onClick={triggerClose}
            className="text-zinc-400 hover:text-white px-2 py-1"
          >
            ✕
          </button>
        </div>

        <SegmentedGlassControl
          ariaLabel="Sección de notas y listas"
          options={tabOptions}
          value={tab}
          onChange={setTab}
          className="grid grid-cols-2 w-full"
        />

        {tab === 'notes' ? (
          <div className="space-y-4">
            <form
              onSubmit={handleAddNote}
              className="ios-glass-card rounded-2xl p-3.5 space-y-2.5"
            >
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Título de la nota"
                className="w-full bg-white/[0.06] rounded-xl px-3 py-2 text-base outline-none border border-white/10"
              />

              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex bg-white/[0.06] border border-white/10 p-0.5 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setNoteMode('text')}
                    className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                      noteMode === 'text' ? 'bg-white/95 text-zinc-950' : 'text-zinc-300'
                    }`}
                  >
                    Texto
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoteMode('pencil')}
                    className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                      noteMode === 'pencil' ? 'bg-white/95 text-zinc-950' : 'text-zinc-300'
                    }`}
                  >
                    Apple Pencil
                  </button>
                </div>

                {noteMode === 'pencil' && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPencilTool('pen')}
                      className={`px-2.5 py-1 rounded-lg text-xs border ${
                        pencilTool === 'pen'
                          ? 'bg-sky-400/20 border-sky-400/60 text-sky-200'
                          : 'bg-white/[0.05] border-white/10 text-zinc-300'
                      }`}
                    >
                      Lápiz
                    </button>
                    <button
                      type="button"
                      onClick={() => setPencilTool('eraser')}
                      className={`px-2.5 py-1 rounded-lg text-xs border ${
                        pencilTool === 'eraser'
                          ? 'bg-amber-400/20 border-amber-400/60 text-amber-200'
                          : 'bg-white/[0.05] border-white/10 text-zinc-300'
                      }`}
                    >
                      Borrador
                    </button>
                    <button
                      type="button"
                      onClick={clearCanvas}
                      className="px-2.5 py-1 rounded-lg text-xs text-zinc-400 hover:text-red-300"
                    >
                      Limpiar
                    </button>
                  </div>
                )}
              </div>

              {noteMode === 'pencil' ? (
                <div className="rounded-xl border border-white/12 bg-zinc-950/70 overflow-hidden">
                  <canvas
                    ref={canvasRef}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={commitCanvasStroke}
                    onPointerCancel={commitCanvasStroke}
                    style={{ touchAction: 'none' }}
                    className="w-full h-[210px] block cursor-crosshair"
                  />
                </div>
              ) : (
                <textarea
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Desarrolla aquí tu nota rápida..."
                  rows={4}
                  className="w-full bg-white/[0.06] rounded-xl px-3 py-2.5 text-base outline-none border border-white/10 resize-none"
                />
              )}

              {noteDrawing && noteMode === 'text' && (
                <div className="rounded-xl border border-white/10 bg-zinc-950/60 p-2 flex items-center justify-between gap-2">
                  <img
                    src={noteDrawing}
                    alt="Trazo de Apple Pencil"
                    className="h-12 object-contain rounded"
                  />
                  <button
                    type="button"
                    onClick={clearCanvas}
                    className="text-xs text-zinc-400 hover:text-red-400 px-2"
                  >
                    Quitar trazo
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setNoteFlagged(!noteFlagged)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs transition-colors ${
                    noteFlagged
                      ? 'bg-amber-400/15 border-amber-400/50 text-amber-300'
                      : 'bg-white/[0.05] border-white/10 text-zinc-300'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full flex items-center justify-center border text-[10px] ${
                      noteFlagged
                        ? 'bg-amber-400 border-amber-400 text-black font-bold'
                        : 'border-zinc-500 text-transparent'
                    }`}
                  >
                    ✓
                  </span>
                  Checkmark
                </button>

                <button
                  type="submit"
                  className="bg-white/95 text-zinc-950 text-xs font-medium px-4 py-2 rounded-xl"
                >
                  + Guardar nota
                </button>
              </div>
            </form>

            {sortedNotes.length === 0 ? (
              <p className="text-center text-xs text-zinc-400 py-6">
                Sin notas rápidas todavía.
              </p>
            ) : (
              <div className="space-y-2.5">
                {sortedNotes.map((note) => {
                  const isEditing = editingNoteId === note.id
                  return (
                    <div
                      key={note.id}
                      className={`ios-glass-card rounded-2xl p-3.5 flex items-start justify-between gap-3 ${
                        note.pinned ? 'border-amber-400/40' : ''
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => toggleNoteFlag(note)}
                          title="Checkmark"
                          className={`mt-0.5 shrink-0 w-5 h-5 rounded-full flex items-center justify-center border transition-colors ${
                            note.flagged
                              ? 'bg-amber-400 border-amber-400 text-black text-[11px] font-bold'
                              : 'border-zinc-500 text-transparent hover:border-zinc-300'
                          }`}
                        >
                          ✓
                        </button>

                        {isEditing ? (
                          <div className="flex-1 space-y-2 min-w-0">
                            <input
                              type="text"
                              value={editNoteTitle}
                              onChange={(e) => setEditNoteTitle(e.target.value)}
                              placeholder="Título"
                              className="w-full bg-white/[0.06] border border-white/15 rounded-lg px-2.5 py-1.5 text-base outline-none"
                            />
                            <textarea
                              value={editNoteBody}
                              onChange={(e) => setEditNoteBody(e.target.value)}
                              rows={3}
                              className="w-full bg-white/[0.06] border border-white/15 rounded-lg px-2.5 py-1.5 text-base outline-none resize-none"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingNoteId(null)}
                                className="text-xs text-zinc-400 px-2.5 py-1"
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                onClick={() => commitNoteEdit(note)}
                                className="text-xs bg-white/95 text-zinc-950 font-medium px-3 py-1 rounded-lg"
                              >
                                Listo
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div
                            onClick={() => startEditingNote(note)}
                            className="min-w-0 flex-1 space-y-1.5 cursor-text"
                          >
                            {note.title && (
                              <p className="text-sm font-medium text-zinc-100 break-words">
                                {note.title}
                              </p>
                            )}
                            {note.body && (
                              <p className="text-xs text-zinc-300 whitespace-pre-wrap break-words">
                                {note.body}
                              </p>
                            )}
                            {note.drawingDataUrl && (
                              <img
                                src={note.drawingDataUrl}
                                alt="Nota escrita a mano"
                                className="w-full max-h-36 object-contain rounded-lg bg-zinc-950/60 border border-white/10 p-1"
                              />
                            )}
                            {!note.title && !note.body && !note.drawingDataUrl && (
                              <p className="text-xs text-zinc-400 italic">Toca para escribir...</p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => toggleNotePin(note)}
                          className={`text-xs px-2 py-1 rounded-lg ${
                            note.pinned
                              ? 'text-amber-300 bg-amber-400/15'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                          title={note.pinned ? 'Desfijar' : 'Fijar arriba'}
                        >
                          {note.pinned ? 'Fijada' : 'Fijar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteNote(note.id)}
                          className="text-xs text-zinc-400 hover:text-red-400 px-1.5 py-1"
                          title="Eliminar"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <form onSubmit={handleAddList} className="flex gap-2">
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="Nombre de la lista de compras"
                className="flex-1 bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 text-base outline-none"
              />
              <button
                type="submit"
                className="bg-white/95 text-zinc-950 text-xs font-medium px-4 py-2.5 rounded-xl shrink-0"
              >
                + Crear
              </button>
            </form>

            {lists.length === 0 ? (
              <p className="text-center text-xs text-zinc-400 py-6">
                Crea tu primera lista de compras arriba.
              </p>
            ) : (
              <div className="space-y-2.5">
                {lists.map((list) => {
                  const checkedCount = list.items.filter((i) => i.checked).length
                  return (
                    <div
                      key={list.id}
                      className="ios-glass-card rounded-2xl overflow-hidden"
                    >
                      <div className="flex items-center justify-between px-4 py-3 bg-white/[0.04]">
                        <button
                          type="button"
                          onClick={() => toggleExpandList(list.id)}
                          className="flex items-center gap-2 text-left flex-1 min-w-0"
                        >
                          <span className="text-xs text-zinc-400">
                            {list.expanded ? '▾' : '▸'}
                          </span>
                          <span className="text-sm font-medium text-zinc-100 truncate">
                            {list.name}
                          </span>
                          <span className="text-[11px] text-zinc-400">
                            ({checkedCount}/{list.items.length})
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteList(list.id)}
                          className="text-xs text-zinc-400 hover:text-red-400 px-2 py-1"
                          title="Eliminar lista"
                        >
                          ✕
                        </button>
                      </div>

                      {list.expanded && (
                        <div className="p-3.5 space-y-2.5">
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={draftItems[list.id] || ''}
                              onChange={(e) =>
                                setDraftItems((prev) => ({
                                  ...prev,
                                  [list.id]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  handleAddListItem(list)
                                }
                              }}
                              placeholder="Agregar artículo..."
                              className="flex-1 bg-white/[0.06] border border-white/10 rounded-xl px-3 py-2 text-base outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleAddListItem(list)}
                              className="bg-white/10 hover:bg-white/15 border border-white/10 text-zinc-100 text-xs font-medium px-3.5 py-2 rounded-xl"
                            >
                              Agregar
                            </button>
                          </div>

                          {list.items.length === 0 ? (
                            <p className="text-xs text-zinc-400 py-1">Lista vacía.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {list.items.map((item) => {
                                const itemKey = `${list.id}:${item.id}`
                                const isEditing = editingItemKey === itemKey
                                return (
                                  <div
                                    key={item.id}
                                    className="flex items-center justify-between gap-2 py-1 px-1"
                                  >
                                    <div className="flex items-center gap-2.5 flex-1 min-w-0">
                                      <button
                                        type="button"
                                        onClick={() => toggleListItem(list, item.id)}
                                        className={`w-4 h-4 rounded flex items-center justify-center border text-[10px] shrink-0 ${
                                          item.checked
                                            ? 'bg-emerald-400 border-emerald-400 text-black font-bold'
                                            : 'border-zinc-500 text-transparent'
                                        }`}
                                      >
                                        ✓
                                      </button>

                                      {isEditing ? (
                                        <input
                                          type="text"
                                          autoFocus
                                          value={editItemText}
                                          onChange={(e) => setEditItemText(e.target.value)}
                                          onBlur={() => commitItemEdit(list, item.id)}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              e.preventDefault()
                                              commitItemEdit(list, item.id)
                                            } else if (e.key === 'Escape') {
                                              setEditingItemKey(null)
                                            }
                                          }}
                                          className="flex-1 bg-white/[0.08] border border-white/15 rounded-lg px-2 py-1 text-base outline-none"
                                        />
                                      ) : (
                                        <span
                                          onClick={() => startEditingItem(list.id, item)}
                                          className={`text-sm break-words cursor-text flex-1 ${
                                            item.checked
                                              ? 'line-through text-zinc-500'
                                              : 'text-zinc-200'
                                          }`}
                                        >
                                          {item.text}
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => deleteListItem(list, item.id)}
                                      className="text-xs text-zinc-400 hover:text-red-400 px-1.5"
                                    >
                                      ✕
                                    </button>
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )

  return createPortal(modalNode, document.body)
}