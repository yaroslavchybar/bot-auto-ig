import { useCallback, useEffect, useRef } from 'react'
import { useLocation } from '@/lib/router'
import { toast } from 'sonner'
import { captureException } from '@/lib/sentry'

function extractMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'An unexpected error occurred'
}

export function useErrorHandler() {
  const location = useLocation()
  const lastPathRef = useRef(location.pathname)

  useEffect(() => {
    if (lastPathRef.current !== location.pathname) {
      toast.dismiss()
      lastPathRef.current = location.pathname
    }
  }, [location.pathname])

  const handleError = useCallback((error: unknown, context?: string): string => {
    const message = extractMessage(error)
    toast.error(context ? `${context}: ${message}` : message)
    captureException(error instanceof Error ? error : new Error(message), {
      tags: { context: context ?? 'unknown' },
    })
    return message
  }, [])

  return { handleError }
}
