interface PositionSource {
  isLoading: boolean
  isError: boolean
  dataUpdatedAt: number
  refetch: () => unknown
  partial?: boolean
}

export function positionState(source: PositionSource) {
  if (source.isError) return source.dataUpdatedAt ? 'stale' : 'unavailable'
  if (source.isLoading) return 'loading'
  return source.partial ? 'partial' : 'ready'
}
