import { useAuth } from '../contexts/AuthContext'
import { trpc } from '../utils/trpc'
import { toast } from './use-toast'

/** Deletes stored activity for good and refreshes everything that counted it. */
export function useDeleteActivity() {
  const { token } = useAuth()
  const utils = trpc.useContext()
  const mutation = trpc.activeWindowEvents.deleteActivity.useMutation({
    onSuccess: () => {
      void utils.activeWindowEvents.getEventsForDateRange.invalidate()
      void utils.activeWindowEvents.getLatestEvent.invalidate()
      void utils.activeWindowEvents.getRememberedCorrections.invalidate()
      void utils.analytics.getPeriod.invalidate()
      toast({ title: 'Activity Deleted', description: 'It is no longer stored in Tempo.' })
    },
    onError: () => {
      toast({
        title: 'Couldn’t Delete Activity',
        description: 'Nothing was deleted. Try again in a moment.'
      })
    }
  })
  return {
    deleting: mutation.isLoading,
    remove: (eventIds: string[], onDone?: () => void) => {
      if (!token || !eventIds.length) return
      mutation.mutate({ token, eventIds }, { onSuccess: () => onDone?.() })
    }
  }
}
