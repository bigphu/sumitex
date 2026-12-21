import { useCallback, useRef } from 'react'

/**
 * Runs requests one after another, in the order they were made: of several
 * quick changes to someone's permissions, the last one stands.
 */
export function useQueue() {
  const tail = useRef<Promise<unknown>>(Promise.resolve())
  return useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const next = tail.current.then(work)
    tail.current = next.catch(() => {})
    return next
  }, [])
}
