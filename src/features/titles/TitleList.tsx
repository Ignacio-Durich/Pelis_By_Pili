import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../lib/icons'
import { useCouple, useMemberName } from '../couple/coupleContext'
import type { SharedItem } from '../shared/sharedApi'
import { SharedInbox } from '../shared/SharedInbox'
import { useShared } from '../shared/useShared'
import { AddTitle } from './AddTitle'
import { ClearSearch } from './ClearSearch'
import { filterOptions, matchesFilters, matchesQuery, NO_FILTERS, sortToWatch, type Filters } from './filters'
import { FiltersPanel } from './FiltersPanel'
import { PosterTile } from './PosterTile'
import { formatScore, imdbScore } from './ratings'
import { TitleDetail } from './TitleDetail'
import { droppedMessage, useTitles } from './useTitles'
import { posterLine } from './titleText'
import type { Title } from './titlesApi'

export function TitleList({ filters, onFiltersChange }: { filters: Filters; onFiltersChange: (f: Filters) => void }) {
  const { coupleId, members } = useCouple()
  const nameOf = useMemberName()
  const { titles, offline, load, setMark, pending, dropped, clearDropped } = useTitles(coupleId)
  const { items: shared } = useShared(coupleId)
  // false = cerrado; si no, Agregar (con el ítem de la bandeja que se está buscando, si hay).
  const [adding, setAdding] = useState<false | { shared?: SharedItem }>(false)
  // Por id: el detalle abierto toma siempre la versión más nueva del título (Realtime recarga la lista).
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tab, setTab] = useState<'to_watch' | 'watched'>('to_watch')
  const [query, setQuery] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
  // La ventana es la que scrollea: al abrir una pantalla se sube al principio y al volver
  // se recupera el lugar de la lista.
  const listScroll = useRef(0)
  // El último título abierto, para avisar si desaparece mientras se lo mira (lo quitó la pareja).
  const opened = useRef<Title | null>(null)
  const [gone, setGone] = useState<string | null>(null)
  // Los corazones tocados en esta mirada, con lo que eran antes: la portada se queda en su lugar (si
  // no, todo se corre debajo del dedo) y se acomoda al cambiar de pestaña, abrir un título o volver a la app.
  const [stay, setStay] = useState<Record<string, boolean>>({})
  const [markFailed, setMarkFailed] = useState(false)
  useEffect(() => {
    const settle = () => setStay({})
    document.addEventListener('visibilitychange', settle)
    return () => document.removeEventListener('visibilitychange', settle)
  }, [])

  function toggleMark(t: Title) {
    setMarkFailed(false)
    setStay((s) => ({ [t.id]: !!t.wanted, ...s }))
    setMark(t.id, !t.wanted).catch(() => setMarkFailed(true))
  }

  function openTab(next: typeof tab) {
    setStay({})
    setTab(next)
  }

  function openScreen(show: () => void) {
    setGone(null)
    setStay({})
    listScroll.current = window.scrollY
    show()
    window.scrollTo(0, 0)
  }

  function backToList(hide: () => void) {
    hide()
    requestAnimationFrame(() => window.scrollTo(0, listScroll.current))
  }

  const selected = titles?.find((t) => t.id === selectedId)
  useEffect(() => {
    if (!selectedId || !titles || titles.some((t) => t.id === selectedId)) return
    setGone(opened.current?.title ?? null)
    backToList(() => setSelectedId(null))
  }, [selectedId, titles])

  if (selected) return <TitleDetail title={selected} titles={titles ?? []} onClose={() => backToList(() => setSelectedId(null))} onChanged={load} />
  if (adding)
    return <AddTitle coupleId={coupleId} titles={titles ?? []} shared={adding.shared} onClose={() => backToList(() => setAdding(false))} />

  const inTab = titles?.filter((t) => t.status === tab)
  // Los filtros valen para "Por ver" (y la ruleta); "Vistas" se ve entera.
  const filtered = inTab?.filter((t) => tab === 'watched' || matchesFilters(t, filters))
  const found = filtered?.filter((t) => matchesQuery(t, query))
  // "Vistas": la vista más reciente primero.
  const shown =
    tab === 'watched' ? found?.sort((a, b) => (b.watchedAt ?? '').localeCompare(a.watchedAt ?? '')) : found && sortToWatch(found, filters.sort, (t) => stay[t.id] ?? !!t.wanted)

  const emptyText =
    tab === 'watched'
      ? 'Todavía no vieron nada juntos'
      : titles?.length
        ? 'No queda nada por ver'
        : 'Nuestra lista está vacía'

  // "Tomás 8,75 · Juli —"
  const ourScores = (t: Title) =>
    members
      .map((m) => {
        const own = t.scores.find((sc) => sc.userId === m.userId)
        return `${nameOf(m.userId)} ${own ? formatScore(own.score) : '—'}`
      })
      .join(' · ')

  return (
    <section className="titles">
      {shared && <SharedInbox items={shared} onSearch={(item) => openScreen(() => setAdding({ shared: item }))} />}
      <div className="list-tools">
        <div className="search-field">
          <input
            ref={searchInput}
            type="search"
            aria-label="Buscar en la lista"
            placeholder="Nombre o director"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <ClearSearch value={query} onClear={() => setQuery('')} input={searchInput} />
        </div>
        {tab === 'to_watch' && (
          <FiltersPanel
            value={filters}
            options={filterOptions(inTab ?? [])}
            count={{ matching: shown?.length ?? 0, total: inTab?.length ?? 0 }}
            onChange={onFiltersChange}
            sortable
          />
        )}
      </div>
      <div className="segmented fit">
        <button aria-pressed={tab === 'to_watch'} onClick={() => openTab('to_watch')}>
          Por ver
        </button>
        <button aria-pressed={tab === 'watched'} onClick={() => openTab('watched')}>
          Vistas
        </button>
      </div>
      {offline && titles ? (
        // Sin red, con la última lista guardada: se puede seguir y lo hecho se manda después.
        <p className="offline-note">
          Sin conexión. Lo que hagas se guarda cuando vuelva la conexión
          {pending > 0 && ` (${pending} ${pending === 1 ? 'pendiente' : 'pendientes'})`}
        </p>
      ) : (
        offline && (
          <>
            <p role="alert">Sin conexión. Probá de nuevo.</p>
            <button onClick={load}>Reintentar</button>
          </>
        )
      )}
      {!offline && pending > 0 && <p className="offline-note">{`Guardando ${pending} ${pending === 1 ? 'cambio' : 'cambios'}…`}</p>}
      {dropped.length > 0 && (
        <div role="alert" className="dropped">
          {[...new Set(dropped.map(droppedMessage))].map((m) => (
            <p key={m}>{m}</p>
          ))}
          <button className="secondary" onClick={clearDropped}>
            Entendido
          </button>
        </div>
      )}
      {titles === null && !offline && <p>Cargando…</p>}
      {shown?.length === 0 &&
        (filtered?.length ? (
          <p>{`Ningún título coincide con «${query.trim()}»`}</p>
        ) : inTab?.length ? (
          <>
            <p>Ningún título cumple estos filtros</p>
            <button className="secondary" onClick={() => onFiltersChange(NO_FILTERS)}>
              Limpiar filtros
            </button>
          </>
        ) : (
          <p>{emptyText}</p>
        ))}
      {gone && <p role="alert">{`«${gone}» ya no está en la lista`}</p>}
      {markFailed && <p role="alert">No se pudo guardar. Probá de nuevo.</p>}
      <ul className="title-list poster-grid">
        {shown?.map((t) => (
          <li key={t.id}>
            <button
              className="open"
              onClick={() =>
                openScreen(() => {
                  opened.current = t
                  setSelectedId(t.id)
                })
              }
            >
              <span className="visually-hidden">Ver </span>
              <PosterTile title={t.title} posterPath={t.posterPath} imdb={imdbScore(t.imdbRating)} inTheaters={t.inTheaters} wanted={t.wanted && t.status === 'to_watch'}>
                <small>{t.status === 'watched' ? ourScores(t) : posterLine(t.year, t.mediaType, t.runtime)}</small>
                {t.pending && (
                  <span className="tile-corner">
                    ⏳<span className="visually-hidden"> Se guarda cuando vuelva la conexión</span>
                  </span>
                )}
              </PosterTile>
            </button>
            {t.status === 'to_watch' && (
              <button className="heart" aria-label={`Muchas ganas de ver ${t.title}`} aria-pressed={!!t.wanted} onClick={() => toggleMark(t)}>
                <span>
                  <Icon name="heart" size={20} />
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {tab === 'to_watch' && (
        <button className="add" aria-label="Agregar" onClick={() => openScreen(() => setAdding({}))}>
          <Icon name="plus" />
          Agregar
        </button>
      )}
    </section>
  )
}
