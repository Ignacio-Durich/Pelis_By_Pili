import { useCallback, useEffect, useRef, useState } from 'react'
import { useBackfillDetails } from './useBackfillDetails'
import { applyPending, clearDropped, droppedFor, enqueue, flushPending, pendingFor, readCache, saveCache, subscribePending, type FlushResult, type NewPending, type Pending } from '../../lib/offline'
import { useUserId } from '../auth/sessionContext'
import { useCouple } from '../couple/coupleContext'
import { fetchNowPlaying } from '../discover/discoverApi'
import { addSharedItem } from '../shared/sharedApi'
import { markInTheaters } from './filters'
import { listTitles, setMyScore, setWanted, setWatched, subscribeTitles, TitleError, type Title } from './titlesApi'

export type ShownTitle = Title & { pending?: boolean }

const RETRY_MS = 30_000
export type Dropped = FlushResult['dropped'][number]

// De quién es la cola de pendientes: la cuenta en esta pareja.
export function usePendingOwner(): string {
  return `${useUserId()}:${useCouple().coupleId}`
}

// Un error de red (o del servidor sin código conocido) se reintenta; uno con motivo se descarta.
export const isNetworkError = (e: unknown) => (e instanceof TitleError && e.kind === 'network') || (e instanceof Error && e.message === 'network')

export function send(p: NewPending): Promise<void> {
  switch (p.kind) {
    case 'watched':
      return setWatched(p.titleId, p.watched)
    case 'wanted':
      return setWanted(p.titleId, p.wanted)
    case 'score':
      return setMyScore(p.titleId, p.score, p.note)
    case 'later':
      return addSharedItem(p.query, p.note)
  }
}

export function droppedMessage({ item, error }: Dropped): string {
  if (item.kind === 'later') {
    return error instanceof Error && error.message === 'inbox_full'
      ? 'No se pudo guardar un título anotado: la bandeja de Compartidos está llena'
      : 'No se pudo guardar un título anotado'
  }
  if (error instanceof TitleError && error.kind === 'not_found') return 'No se pudo guardar un cambio: ese título ya no está en la lista'
  if (error instanceof TitleError && error.kind === 'not_watched') return 'No se pudo guardar un cambio: para puntuar, primero tiene que estar vista'
  return 'No se pudo guardar un cambio'
}

// La lista del espacio, siempre al día: se carga al montar, ante cada cambio de Realtime, al volver
// la app al frente y al volver la conexión. Sin red se usa la última guardada, con lo pendiente
// aplicado; lo pendiente se manda cada vez que una carga sale bien.
export function useTitles(coupleId: string): {
  titles: ShownTitle[] | null
  offline: boolean
  load: () => void
  setMark: (titleId: string, wanted: boolean) => Promise<void>
  pending: number
  dropped: Dropped[]
  clearDropped: () => void
} {
  const userId = useUserId()
  const owner = `${userId}:${coupleId}`
  // null = cargando. La lista guardada se muestra enseguida (sin red, Supabase reintenta varios
  // segundos antes de rendirse) y se reemplaza cuando llega la del servidor.
  const [titles, setTitles] = useState<Title[] | null>(() => readCache<Title[]>('titles', coupleId))
  const [offline, setOffline] = useState(() => !navigator.onLine)
  const [pending, setPending] = useState<Pending[]>(() => pendingFor(owner))
  const [dropped, setDropped] = useState<Dropped[]>(() => droppedFor(owner))
  // Lo ya mandado sigue aplicado hasta que llega la lista nueva (si no, la tarjeta vuelve un momento a como estaba).
  const [sent, setSent] = useState<Pending[]>([])
  // Títulos con el corazón guardándose.
  const saving = useRef(new Set<string>())
  // Para volver a cargar después de mandar lo pendiente (load no se puede llamar a sí mismo).
  const reload = useRef<() => void>(() => {})
  // Solo cuenta la respuesta del último pedido: una carga vieja que llega tarde no pisa la nueva.
  const lastRequest = useRef(0)

  const load = useCallback(() => {
    const request = ++lastRequest.current
    listTitles(coupleId).then(
      (list) => {
        if (request !== lastRequest.current) return
        saveCache('titles', coupleId, list)
        setTitles(list)
        // Un corazón que todavía se está guardando no está en esta lista: sigue aplicado.
        setSent((held) => held.filter((p) => p.kind === 'wanted' && saving.current.has(p.titleId)))
        setOffline(false)
        const sendAndHold = async (p: Pending) => {
          await send(p)
          setSent((held) => [...held, p])
        }
        flushPending(owner, sendAndHold, isNetworkError).then((result) => {
          if (result.sent || result.dropped.length) reload.current()
        })
      },
      () => {
        if (request !== lastRequest.current) return
        setOffline(true)
        setTitles((current) => current ?? readCache<Title[]>('titles', coupleId))
      },
    )
  }, [coupleId, owner])

  useEffect(() => {
    reload.current = load
  }, [load])

  useEffect(() => {
    load()
    const unsubscribe = subscribeTitles(coupleId, load)
    let queued = pendingFor(owner).length
    const stopPending = subscribePending(() => {
      const now = pendingFor(owner)
      setPending(now)
      setDropped(droppedFor(owner))
      // Algo nuevo en la cola se intenta mandar enseguida (con señal mala puede no haber evento
      // 'online' después).
      if (now.length > queued) load()
      queued = now.length
    })
    const goOffline = () => setOffline(true)
    const onVisible = () => {
      if (document.visibilityState === 'visible') load()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', load)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('offline', goOffline)
      unsubscribe()
      stopPending()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', load)
    }
  }, [coupleId, owner, load])

  // El corazón de la portada: se ve al instante y se guarda por detrás. Sin red queda pendiente; si
  // no se pudo guardar por otro motivo, vuelve a como estaba y la promesa falla. Un segundo toque
  // mientras se guarda no cuenta (un doble toque no lo saca).
  async function setMark(titleId: string, wanted: boolean) {
    if (saving.current.has(titleId)) return
    const change = { kind: 'wanted', titleId, wanted } as const
    // Si ya hay algo esperando, esto va detrás (así se manda en orden).
    if (pendingFor(owner).length > 0) {
      enqueue(owner, change)
      return
    }
    const held: Pending = { ...change, id: crypto.randomUUID() }
    const release = () => {
      saving.current.delete(titleId)
      setSent((all) => all.filter((p) => p !== held))
    }
    saving.current.add(titleId)
    setSent((all) => [...all, held])
    try {
      await send(change)
      // Sigue aplicado hasta que llega la lista nueva.
      saving.current.delete(titleId)
      load()
    } catch (e) {
      release()
      if (!isNetworkError(e)) {
        load()
        throw e
      }
      enqueue(owner, change)
    }
  }

  // Mientras haya pendientes se reintenta cada tanto (por si la señal vuelve sin avisar).
  const waiting = pending.length > 0
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(load, RETRY_MS)
    return () => clearInterval(timer)
  }, [waiting, load])

  useBackfillDetails(titles)

  // La cartelera, para el filtro "En cines". Sin ella (sin conexión) nadie está en cines; se vuelve
  // a pedir cuando vuelve la conexión.
  const [inTheaters, setInTheaters] = useState<number[] | null>(null)
  useEffect(() => {
    if (!offline) fetchNowPlaying().then(setInTheaters, () => {})
  }, [offline])

  // Lo ya mandado se ve aplicado, pero sin el ⏳: no está esperando la conexión.
  const current = titles && applyPending(titles, sent, userId).map((t) => ({ ...t, pending: false }))

  return {
    titles: current && markInTheaters(applyPending(current, pending, userId), inTheaters),
    offline,
    load,
    setMark,
    pending: pending.length,
    dropped,
    clearDropped: () => clearDropped(owner),
  }
}
