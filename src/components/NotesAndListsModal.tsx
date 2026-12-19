'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

interface QuickNote {
  id: string
  title: string
  body: string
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
}

const NOTES_CACHE_KEY = 'app_quick_notes_cache_v1'
const LISTS_CACHE_KEY = 'app_shopping_lists_cache_v1'

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export default function NotesAndListsModal({ open, onClose }: Props) {
  const [tab, setTab] = useState<'notes' | 'lists'>('notes')
  const [userId, setUserId] = useState<string | null>(null)

  // Notas rápidas
  const [notes, setNotes] = useState<QuickNote[]>([])
  const [noteTitle, setNoteTitle] = useState('')
  const [noteBody, setNoteBody] = useState('')
  const [noteFlagged, setNoteFlagged] = useState(false)
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [editNoteTitle, setEditNoteTitle] = useState('')
  const [editNoteBody, setEditNoteBody] = useState('')

  // Listas de compras
  const [lists, setLists] = useState<ShoppingList[]>([])
  const [newListName, setNewListName] = useState('')
  const [draftItems, setDraftItems] = useState<Record<string, string>>({})
  const [editingItemKey, setEditingItemKey] = useState<string | null>(null)
  const [editItemText, setEditItemText] = useState('')

  const persistLocalCache = (nextNotes: QuickNote[], nextLists: ShoppingList[]) => {
    try {
      localStorage.setItem(NOTES_CACHE_KEY, JSON.stringify(nextNotes))
      localStorage.setItem(LISTS_CACHE_KEY, JSON.stringify(nextLists))
    } catch {}
  }

  useEffect(() => {
    if (!open) return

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

      const { data: { user } } = await supabase.auth.getUser()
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

      setNotes(mappedNotes)
      setLists(mappedLists)
      persistLocalCache(mappedNotes, mappedLists)
    }

    init()
    return () => {
      active = false
    }
  }, [open])

  if (!open) return null

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanBody = noteBody.trim()
    const cleanTitle = noteTitle.trim()
    if (!cleanBody && !cleanTitle) return

    const newNote: QuickNote = {
      id: uid(),
      title: cleanTitle,
      body: cleanBody,
      pinned: false,
      flagged: noteFlagged,
      updatedAt: new Date().toISOString(),
    }

    const next = [newNote, ...notes]
    setNotes(next)
    persistLocalCache(next, lists)
    setNoteTitle('')
    setNoteBody('')
    setNoteFlagged(false)

    if (userId) {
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

  const sortedNotes = [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned))

  return (
    <div className="fixed inset-0 bg-black/70 z-50 flex items-end md:items-center justify-center px-3 pt-3 pb-4">
      <div className="bg-zinc-900 w-full max-w-xl rounded-2xl p-5 pb-24 md:pb-5 border border-zinc-800 max-h-[85dvh] overflow-y-auto overscroll-contain space-y-4">
        {/* Cabecera */}
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-lg font-medium">Notas y listas</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-white px-2 py-1"
          >
            ✕
          </button>
        </div>

        {/* Pestañas internas */}
        <div className="grid grid-cols-2 bg-zinc-800 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setTab('notes')}
            className={`py-2 rounded-lg text-xs font-medium transition-colors ${
              tab === 'notes' ? 'bg-zinc-950 text-white' : 'text-zinc-400'
            }`}
          >
            Notas rápidas
          </button>
          <button
            type="button"
            onClick={() => setTab('lists')}
            className={`py-2 rounded-lg text-xs font-medium transition-colors ${
              tab === 'lists' ? 'bg-zinc-950 text-white' : 'text-zinc-400'
            }`}
          >
            Listas de compras
          </button>
        </div>

        {tab === 'notes' ? (
          <div className="space-y-4">
            <form
              onSubmit={handleAddNote}
              className="bg-zinc-950/60 border border-zinc-800 rounded-2xl p-3.5 space-y-2.5"
            >
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Título"
                className="w-full bg-zinc-900 rounded-xl px-3 py-2 text-base outline-none border border-zinc-800"
              />
              <textarea
                value={noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
                placeholder="Escribe aquí tu nota rápida..."
                rows={3}
                className="w-full bg-zinc-900 rounded-xl px-3 py-2.5 text-base outline-none border border-zinc-800 resize-none"
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setNoteFlagged(!noteFlagged)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs transition-colors ${
                    noteFlagged
                      ? 'bg-amber-400/15 border-amber-400/50 text-amber-300'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-400'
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
                  className="bg-white text-black text-xs font-medium px-4 py-2 rounded-xl"
                >
                  + Guardar nota
                </button>
              </div>
            </form>

            {sortedNotes.length === 0 ? (
              <p className="text-center text-xs text-zinc-500 py-6">
                Sin notas rápidas todavía.
              </p>
            ) : (
              <div className="space-y-2.5">
                {sortedNotes.map((note) => {
                  const isEditing = editingNoteId === note.id
                  return (
                    <div
                      key={note.id}
                      className={`rounded-2xl p-3.5 border flex items-start justify-between gap-3 ${
                        note.pinned
                          ? 'bg-zinc-800/80 border-amber-400/35'
                          : 'bg-zinc-950/50 border-zinc-800'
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
                              : 'border-zinc-600 text-transparent hover:border-zinc-400'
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
                              className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-base outline-none"
                            />
                            <textarea
                              value={editNoteBody}
                              onChange={(e) => setEditNoteBody(e.target.value)}
                              rows={3}
                              className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-base outline-none resize-none"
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
                                className="text-xs bg-white text-black font-medium px-3 py-1 rounded-lg"
                              >
                                Listo
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div
                            onClick={() => startEditingNote(note)}
                            className="min-w-0 flex-1 space-y-1 cursor-text"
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
                            {!note.title && !note.body && (
                              <p className="text-xs text-zinc-500 italic">Toca para escribir...</p>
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
                              ? 'text-amber-300 bg-amber-400/10'
                              : 'text-zinc-500 hover:text-zinc-200'
                          }`}
                          title={note.pinned ? 'Desfijar' : 'Fijar arriba'}
                        >
                          {note.pinned ? 'Fijada' : 'Fijar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteNote(note.id)}
                          className="text-xs text-zinc-500 hover:text-red-400 px-1.5 py-1"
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
                placeholder="Nombre de la lista"
                className="flex-1 bg-zinc-800 rounded-xl px-3.5 py-2.5 text-base outline-none"
              />
              <button
                type="submit"
                className="bg-white text-black text-xs font-medium px-4 py-2.5 rounded-xl shrink-0"
              >
                + Crear
              </button>
            </form>

            {lists.length === 0 ? (
              <p className="text-center text-xs text-zinc-500 py-6">
                Crea tu primera lista de compras arriba.
              </p>
            ) : (
              <div className="space-y-2.5">
                {lists.map((list) => {
                  const checkedCount = list.items.filter((i) => i.checked).length
                  return (
                    <div
                      key={list.id}
                      className="bg-zinc-950/60 border border-zinc-800 rounded-2xl overflow-hidden"
                    >
                      <div className="flex items-center justify-between px-4 py-3 bg-zinc-900/70">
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
                          <span className="text-[11px] text-zinc-500">
                            ({checkedCount}/{list.items.length})
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteList(list.id)}
                          className="text-xs text-zinc-500 hover:text-red-400 px-2 py-1"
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
                              className="flex-1 bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2 text-base outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleAddListItem(list)}
                              className="bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium px-3.5 py-2 rounded-xl"
                            >
                              Agregar
                            </button>
                          </div>

                          {list.items.length === 0 ? (
                            <p className="text-xs text-zinc-500 py-1">Lista vacía.</p>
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
                                            : 'border-zinc-600 text-transparent'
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
                                          className="flex-1 bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1 text-base outline-none"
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
                                      className="text-xs text-zinc-600 hover:text-red-400 px-1.5"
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
}