import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { SearchHistoryEntry } from '../services/userActivityService'

const MAX_SEARCHES = 10
const EMPTY_TERMS: string[] = []

let guestSearchTerms = EMPTY_TERMS
const guestSearchListeners = new Set<() => void>()

export type SearchSuggestion = {
  term: string
  remoteId?: string
}

export function normalizeSearchTerm(term: string) {
  return term
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLocaleLowerCase()
}

function uniqueTerms(terms: string[]) {
  const seen = new Set<string>()
  const unique: string[] = []

  for (const term of terms) {
    const trimmed = term.trim()
    const normalized = normalizeSearchTerm(trimmed)
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    unique.push(trimmed)
    if (unique.length === MAX_SEARCHES) break
  }

  return unique
}

function subscribeToGuestSearches(listener: () => void) {
  guestSearchListeners.add(listener)
  return () => guestSearchListeners.delete(listener)
}

function getGuestSearches() {
  return guestSearchTerms
}

function updateGuestSearches(terms: string[]) {
  const nextTerms = uniqueTerms(terms)
  if (
    nextTerms.length === guestSearchTerms.length &&
    nextTerms.every((term, index) => term === guestSearchTerms[index])
  ) {
    return
  }

  guestSearchTerms = nextTerms
  for (const listener of guestSearchListeners) listener()
}

export function filterSearchSuggestions(
  suggestions: SearchSuggestion[],
  query: string,
) {
  const normalizedQuery = normalizeSearchTerm(query)
  if (!normalizedQuery) return suggestions
  return suggestions.filter((suggestion) => {
    const normalizedTerm = normalizeSearchTerm(suggestion.term)
    return (
      normalizedTerm.startsWith(normalizedQuery) ||
      normalizedTerm.split(/\s+/).some((word) => word.startsWith(normalizedQuery))
    )
  })
}

export function useSearchSuggestions(
  remoteHistory: SearchHistoryEntry[],
  isAuthenticated: boolean,
) {
  const guestTerms = useSyncExternalStore(
    subscribeToGuestSearches,
    getGuestSearches,
    () => EMPTY_TERMS,
  )
  const suggestions = useMemo(() => {
    if (!isAuthenticated) {
      return guestTerms.map((term) => ({ term }))
    }

    const remoteByTerm = new Map(
      remoteHistory.map((entry) => [normalizeSearchTerm(entry.search_term), entry]),
    )
    const remoteTerms = uniqueTerms(remoteHistory.map((entry) => entry.search_term))

    return remoteTerms.map((term) => ({
      term,
      remoteId: remoteByTerm.get(normalizeSearchTerm(term))?.id,
    }))
  }, [guestTerms, isAuthenticated, remoteHistory])

  const recordSearch = useCallback((term: string) => {
    if (isAuthenticated) return
    const trimmed = term.trim()
    if (!trimmed || trimmed.length > 200) return
    if (
      guestSearchTerms[0] &&
      normalizeSearchTerm(guestSearchTerms[0]) === normalizeSearchTerm(trimmed)
    ) {
      return
    }
    updateGuestSearches([trimmed, ...guestSearchTerms])
  }, [isAuthenticated])

  const removeGuestSearch = useCallback((term: string) => {
    if (isAuthenticated) return
    const normalizedTerm = normalizeSearchTerm(term)
    const nextTerms = guestSearchTerms.filter(
      (item) => normalizeSearchTerm(item) !== normalizedTerm,
    )
    updateGuestSearches(nextTerms)
  }, [isAuthenticated])

  return { suggestions, recordSearch, removeGuestSearch }
}
