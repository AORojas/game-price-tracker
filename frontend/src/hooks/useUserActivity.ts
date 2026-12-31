import { useCallback, useEffect, useState } from 'react'
import { useToast } from '../context/useToast'
import { useAuth } from '../context/useAuth'
import {
  addSearch as addSearchRequest,
  createAlert as createAlertRequest,
  deleteAlert as deleteAlertRequest,
  deleteFavorite as deleteFavoriteRequest,
  deleteSearch as deleteSearchRequest,
  deleteSavedOffer as deleteSavedOfferRequest,
  getUserActivity,
  saveOffer as saveOfferRequest,
  toggleFavorite as toggleFavoriteRequest,
  updateAlert as updateAlertRequest,
  type Favorite,
  type SavedOffer,
  type SearchHistoryEntry,
  type UserAlert,
} from '../services/userActivityService'

export type NewSavedOffer = Omit<SavedOffer, 'id' | 'created_at'>

type SearchHistoryState = {
  userId: string
  entries: SearchHistoryEntry[]
}

const EMPTY_SEARCH_HISTORY: SearchHistoryEntry[] = []

export function useUserActivity() {
  const { user, isLoading: isAuthLoading } = useAuth()
  const { showToast } = useToast()
  const [favorites, setFavorites] = useState<Favorite[]>([])
  const [alerts, setAlerts] = useState<UserAlert[]>([])
  const [savedOffers, setSavedOffers] = useState<SavedOffer[]>([])
  const [searchHistoryState, setSearchHistoryState] =
    useState<SearchHistoryState | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!user) {
      setFavorites([])
      setAlerts([])
      setSavedOffers([])
      setSearchHistoryState(null)
      setLoading(false)
      return
    }

    setLoading(true)
    try {
      const requestSignal = signal ?? new AbortController().signal
      const activity = await getUserActivity(requestSignal)
      if (requestSignal.aborted) return
      setFavorites(activity.favorites)
      setAlerts(activity.alerts)
      setSavedOffers(activity.savedOffers)
      setSearchHistoryState({ userId: user.id, entries: activity.searchHistory })
    } catch (requestError) {
      if (!signal?.aborted) {
        const message =
          requestError instanceof Error
            ? requestError.message
            : 'No se pudo cargar la actividad de tu cuenta.'
        showToast(message, 'error')
      }
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [showToast, user])

  useEffect(() => {
    if (isAuthLoading) return
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [isAuthLoading, refresh])

  const runMutation = useCallback(
    async <T,>(operation: () => Promise<T>): Promise<T> => {
      if (!user) {
        const message = 'Inicia sesión para guardar tu actividad.'
        showToast(message, 'error')
        throw new Error(message)
      }
      try {
        return await operation()
      } catch (requestError) {
        const message =
          requestError instanceof Error
            ? requestError.message
            : 'No se pudo guardar la actividad.'
        showToast(message, 'error')
        throw requestError
      }
    },
    [showToast, user],
  )

  const toggleFavorite = useCallback(
    (gameId: string, gameTitle: string, gameImage: string | null) =>
      runMutation(async () => {
        const result = await toggleFavoriteRequest(gameId, gameTitle, gameImage)
        setFavorites((current) =>
          result.isFavorite && result.favorite
            ? [result.favorite, ...current.filter((item) => item.game_id !== gameId)]
            : current.filter((item) => item.game_id !== gameId),
        )
        return result.isFavorite
      }),
    [runMutation],
  )

  const removeFavorite = useCallback(
    (favoriteId: string) =>
      runMutation(async () => {
        await deleteFavoriteRequest(favoriteId)
        setFavorites((current) => current.filter((item) => item.id !== favoriteId))
      }),
    [runMutation],
  )

  const createAlert = useCallback(
    (
      gameId: string,
      gameTitle: string,
      gameImage: string | null,
      targetPriceArs: number,
    ) =>
      runMutation(async () => {
        const alert = await createAlertRequest(
          gameId,
          gameTitle,
          gameImage,
          targetPriceArs,
        )
        setAlerts((current) => [alert, ...current])
        return alert
      }),
    [runMutation],
  )

  const setAlertActive = useCallback(
    (alertId: string, isActive: boolean) =>
      runMutation(async () => {
        const alert = await updateAlertRequest(alertId, { isActive })
        setAlerts((current) =>
          current.map((item) => (item.id === alertId ? alert : item)),
        )
        return alert
      }),
    [runMutation],
  )

  const updateAlertTargetPrice = useCallback(
    (alertId: string, targetPriceArs: number) =>
      runMutation(async () => {
        const alert = await updateAlertRequest(alertId, { targetPriceArs })
        setAlerts((current) =>
          current.map((item) => (item.id === alertId ? alert : item)),
        )
        return alert
      }),
    [runMutation],
  )

  const removeAlert = useCallback(
    (alertId: string) =>
      runMutation(async () => {
        await deleteAlertRequest(alertId)
        setAlerts((current) => current.filter((item) => item.id !== alertId))
      }),
    [runMutation],
  )

  const saveOffer = useCallback(
    (offer: NewSavedOffer) =>
      runMutation(async () => {
        const savedOffer = await saveOfferRequest(offer)
        setSavedOffers((current) => [savedOffer, ...current])
        return savedOffer
      }),
    [runMutation],
  )

  const removeSavedOffer = useCallback(
    (savedOfferId: string) =>
      runMutation(async () => {
        await deleteSavedOfferRequest(savedOfferId)
        setSavedOffers((current) =>
          current.filter((item) => item.id !== savedOfferId),
        )
      }),
    [runMutation],
  )

  const addSearch = useCallback(
    (term: string) =>
      runMutation(async () => {
        const entry = await addSearchRequest(term)
        const userId = user?.id
        if (userId) {
          setSearchHistoryState((current) => {
            const currentEntries = current?.userId === userId ? current.entries : []
            return {
              userId,
              entries: [entry, ...currentEntries.filter(
                (item) =>
                  item.search_term.toLocaleLowerCase() !==
                  term.trim().toLocaleLowerCase(),
              )].slice(0, 10),
            }
          })
        }
        return entry
      }),
    [runMutation, user?.id],
  )

  const removeSearch = useCallback(
    (searchId: string) =>
      runMutation(async () => {
        await deleteSearchRequest(searchId)
        const userId = user?.id
        if (userId) {
          setSearchHistoryState((current) =>
            current?.userId === userId
              ? {
                  ...current,
                  entries: current.entries.filter((entry) => entry.id !== searchId),
                }
              : current,
          )
        }
      }),
    [runMutation, user?.id],
  )

  const searchHistory =
    user && searchHistoryState?.userId === user.id
      ? searchHistoryState.entries
      : EMPTY_SEARCH_HISTORY

  return {
    favorites,
    alerts,
    savedOffers,
    searchHistory,
    loading: isAuthLoading || loading,
    refresh,
    toggleFavorite,
    removeFavorite,
    createAlert,
    setAlertActive,
    updateAlertTargetPrice,
    removeAlert,
    saveOffer,
    removeSavedOffer,
    addSearch,
    removeSearch,
  }
}
