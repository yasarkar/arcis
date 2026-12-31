import { useEffect, useState } from 'react'
import { readPoolBalance, type PoolBalance } from '../services/poolAmounts'

export function usePoolBalance(wallet: string, token: string, decimals: number, flow: 'earnDeposit' | 'borrowAction', refresh: number) {
  const key = JSON.stringify([wallet, token, decimals, flow, refresh])
  const [result, setResult] = useState<{ key: string; data: PoolBalance | null }>()
  useEffect(() => {
    if (!wallet || !token) return
    let active = true
    readPoolBalance(wallet, token, decimals, flow)
      .then(data => { if (active) setResult({ key, data }) })
      .catch(() => { if (active) setResult({ key, data: null }) })
    return () => { active = false }
  }, [key, wallet, token, decimals, flow])
  return { data: result?.key === key ? result.data : null, loading: result?.key !== key }
}
