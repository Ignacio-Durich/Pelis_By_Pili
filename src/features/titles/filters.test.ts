import { expect, test } from 'vitest'
import { makeTitle } from '../../test/titles'
import { activeCount, filterOptions, imdbText, IN_THEATERS, markInTheaters, matchesFilters, matchesQuery, NO_FILTERS, runtimeText, sortToWatch, YEAR_RANGE, yearText, type Filters } from './filters'

const parasitos = makeTitle({ runtime: 132, imdbRating: '8.5/10', genres: ['Comedia', 'Drama'], streaming: ['Netflix', 'Prime Video'] })
const dark = makeTitle({ mediaType: 'tv', runtime: 60, imdbRating: '8.7/10', genres: ['Ciencia ficción', 'Drama'], streaming: ['Netflix'] })
const bare = makeTitle()
const f = (over: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...over })

test('with no filters every title passes, even without data', () => {
  for (const t of [parasitos, dark, bare]) expect(matchesFilters(t, NO_FILTERS)).toBe(true)
})

test('type filter', () => {
  expect(matchesFilters(parasitos, f({ type: 'movie' }))).toBe(true)
  expect(matchesFilters(dark, f({ type: 'movie' }))).toBe(false)
  expect(matchesFilters(dark, f({ type: 'tv' }))).toBe(true)
})

test('runtime range, ends included, and a title without runtime does not pass', () => {
  expect(matchesFilters(parasitos, f({ runtime: [0, 120] }))).toBe(false)
  expect(matchesFilters(parasitos, f({ runtime: [0, 150] }))).toBe(true)
  expect(matchesFilters(parasitos, f({ runtime: [150, 240] }))).toBe(false)
  expect(matchesFilters(dark, f({ runtime: [60, 90] }))).toBe(true)
  expect(matchesFilters(bare, f({ runtime: [0, 150] }))).toBe(false)
})

test('the top of the runtime range has no ceiling', () => {
  const long = makeTitle({ runtime: 300 })
  expect(matchesFilters(long, f({ runtime: [120, 240] }))).toBe(true)
})

test('IMDb range, ends included, and a title without IMDb does not pass', () => {
  expect(matchesFilters(parasitos, f({ imdb: [8, 10] }))).toBe(true)
  expect(matchesFilters(parasitos, f({ imdb: [9, 10] }))).toBe(false)
  expect(matchesFilters(parasitos, f({ imdb: [1, 8] }))).toBe(false)
  expect(matchesFilters(dark, f({ imdb: [8, 9] }))).toBe(true)
  expect(matchesFilters(bare, f({ imdb: [6, 10] }))).toBe(false)
})

test('genres: any of the chosen ones', () => {
  expect(matchesFilters(parasitos, f({ genres: ['Comedia'] }))).toBe(true)
  expect(matchesFilters(dark, f({ genres: ['Comedia'] }))).toBe(false)
  expect(matchesFilters(dark, f({ genres: ['Comedia', 'Ciencia ficción'] }))).toBe(true)
})

test('platforms: only titles on a chosen platform, never ones without platforms', () => {
  const onlyPrime = makeTitle({ streaming: ['Prime Video'] })
  expect(matchesFilters(dark, f({ platforms: ['Netflix'] }))).toBe(true)
  expect(matchesFilters(onlyPrime, f({ platforms: ['Netflix'] }))).toBe(false)
  expect(matchesFilters(bare, f({ platforms: ['Netflix'] }))).toBe(false)
  expect(matchesFilters(onlyPrime, f({ platforms: ['Netflix', 'Prime Video'] }))).toBe(true)
})

test('En cines: only movies in the theaters list, alone or together with a platform', () => {
  const [cine, serie, netflix] = markInTheaters(
    [makeTitle({ tmdbId: 1 }), makeTitle({ tmdbId: 1, mediaType: 'tv' }), makeTitle({ tmdbId: 2, streaming: ['Netflix'] })],
    [1],
  )
  expect([cine.inTheaters, serie.inTheaters, netflix.inTheaters]).toEqual([true, false, false])
  const f = (platforms: string[]): Filters => ({ ...NO_FILTERS, platforms })
  expect([cine, serie, netflix].map((t) => matchesFilters(t, f([IN_THEATERS])))).toEqual([true, false, false])
  expect([cine, serie, netflix].map((t) => matchesFilters(t, f([IN_THEATERS, 'Netflix'])))).toEqual([true, false, true])
  expect(filterOptions([cine, netflix]).platforms).toEqual(['En cines', 'Netflix'])
  expect(filterOptions(markInTheaters([netflix], [1])).platforms).toEqual(['Netflix'])
  // Sin cartelera (sin internet), nadie está en cines.
  expect(markInTheaters([cine], null)[0].inTheaters).toBe(false)
})

test('release year range, ends included, open at both ends, and a title without year does not pass', () => {
  const old = makeTitle({ year: 1972 })
  const recent = makeTitle({ year: 2019 })
  expect(matchesFilters(recent, f({ year: [2010, YEAR_RANGE.max] }))).toBe(true)
  expect(matchesFilters(old, f({ year: [2010, YEAR_RANGE.max] }))).toBe(false)
  expect(matchesFilters(recent, f({ year: [2000, 2019] }))).toBe(true)
  expect(matchesFilters(recent, f({ year: [2000, 2018] }))).toBe(false)
  // El piso de la barra no pone piso: "Hasta 1980" incluye lo anterior a 1950.
  expect(matchesFilters(makeTitle({ year: 1931 }), f({ year: [YEAR_RANGE.min, 1980] }))).toBe(true)
  // El techo tampoco: lo que se estrena el año que viene entra con "Desde 2020".
  expect(matchesFilters(makeTitle({ year: YEAR_RANGE.max + 1 }), f({ year: [2020, YEAR_RANGE.max] }))).toBe(true)
  expect(matchesFilters(makeTitle({ year: null }), f({ year: [2000, YEAR_RANGE.max] }))).toBe(false)
  expect(activeCount(f({ year: [2000, YEAR_RANGE.max] }))).toBe(1)
})

test('all active filters must hold', () => {
  expect(matchesFilters(dark, f({ type: 'tv', platforms: ['Netflix'], imdb: [8, 10] }))).toBe(true)
  expect(matchesFilters(dark, f({ type: 'tv', platforms: ['Netflix'], imdb: [9, 10] }))).toBe(false)
})

test('activeCount counts each active filter once', () => {
  expect(activeCount(NO_FILTERS)).toBe(0)
  expect(activeCount(f({ type: 'tv', genres: ['Drama', 'Comedia'], imdb: [7, 10] }))).toBe(3)
  expect(activeCount(f({ runtime: [30, 240], imdb: [1, 9] }))).toBe(2)
})

test('filterOptions lists genres and platforms without repeats, alphabetically, without add-on channels', () => {
  const channel = makeTitle({ streaming: ['Paramount+ Amazon Channel', 'Netflix'] })
  expect(filterOptions([parasitos, dark, bare, channel])).toEqual({
    genres: ['Ciencia ficción', 'Comedia', 'Drama'],
    platforms: ['Netflix', 'Prime Video'],
  })
})

test('range texts', () => {
  expect(runtimeText([0, 240])).toBe('Cualquier duración')
  expect(runtimeText([0, 120])).toBe('Hasta 2 h')
  expect(runtimeText([90, 240])).toBe('Desde 1 h 30')
  expect(runtimeText([60, 150])).toBe('Entre 1 h y 2 h 30')
  expect(runtimeText([0, 30])).toBe('Hasta 30 min')
  expect(imdbText([1, 10])).toBe('Cualquier puntaje')
  expect(imdbText([6, 10])).toBe('6 o más')
  expect(imdbText([1, 8])).toBe('Hasta 8')
  expect(imdbText([6, 8])).toBe('Entre 6 y 8')
  expect(yearText([YEAR_RANGE.min, YEAR_RANGE.max])).toBe('Cualquier año')
  expect(yearText([2010, YEAR_RANGE.max])).toBe('Desde 2010')
  expect(yearText([YEAR_RANGE.min, 1999])).toBe('Hasta 1999')
  expect(yearText([1990, 2005])).toBe('Entre 1990 y 2005')
})

test('the list search ignores accents and case, and looks in the name, the original name and the director', () => {
  expect(matchesQuery(makeTitle({ title: 'Amélie' }), 'amelie')).toBe(true)
  expect(matchesQuery(makeTitle({ director: 'Christopher Nolan' }), 'NOLAN')).toBe(true)
  expect(matchesQuery(makeTitle({ title: 'Mi pobre angelito', originalTitle: 'Home Alone' }), 'home alone')).toBe(true)
  expect(matchesQuery(makeTitle({ title: 'El padrino', director: 'Francis Ford Coppola' }), 'padrino coppola')).toBe(true)
  expect(matchesQuery(makeTitle({ title: 'El padrino', director: null }), 'xyz')).toBe(false)
  expect(matchesQuery(makeTitle({ title: 'El padrino', director: null }), 'padr')).toBe(true)
})

test('an empty list search lets every title through', () => {
  expect(matchesQuery(makeTitle(), '  ')).toBe(true)
  expect(matchesQuery(makeTitle(), '')).toBe(true)
})

test('sortToWatch: the wanted ones go first and the rest keeps its order', () => {
  const list = [makeTitle({ id: 'a' }), makeTitle({ id: 'b', wanted: true }), makeTitle({ id: 'c' }), makeTitle({ id: 'd', wanted: true })]
  expect(sortToWatch(list, 'newest').map((t) => t.id)).toEqual(['b', 'd', 'a', 'c'])
})

test('sortToWatch by IMDb: highest first inside each group, and without a score at the end', () => {
  const list = [
    makeTitle({ id: 'none' }),
    makeTitle({ id: 'low', imdbRating: '6.1/10' }),
    makeTitle({ id: 'wanted-none', wanted: true }),
    makeTitle({ id: 'high', imdbRating: '8.7/10' }),
    makeTitle({ id: 'wanted-low', imdbRating: '5.0/10', wanted: true }),
  ]
  expect(sortToWatch(list, 'imdb').map((t) => t.id)).toEqual(['wanted-low', 'wanted-none', 'high', 'low', 'none'])
})

test('the order is not a filter: it hides nothing and does not count', () => {
  expect(matchesFilters(bare, f({ sort: 'imdb' }))).toBe(true)
  expect(activeCount(f({ sort: 'imdb' }))).toBe(0)
})
