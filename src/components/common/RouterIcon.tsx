import { Route } from 'lucide-react'

const routerIcons = import.meta.glob<string>('../../assets/swap-routers/*.svg', {
  eager: true,
  import: 'default',
  query: '?url',
})

const routerIconAliases: Record<string, string> = {
  acrossv4: 'across',
  de: 'de1',
  deexchange: 'de1',
  lifi: 'lifiintentsdex',
  lifiintents: 'lifiintentsdex',
  nordsternfinance: 'nordstern',
  relay: 'relaydepository',
  sushi: 'sushiswap',
  sushiswapaggregator: 'sushiswap',
  uniswapv2: 'uniswap',
  uniswapv3: 'uniswap',
  uniswapv4: 'uniswap',
}

export function RouterIcon({ name, compact = false }: { name: string; compact?: boolean; surface?: 'light' | 'dark' }) {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  const url = routerIcons[`../../assets/swap-routers/${routerIconAliases[key] ?? key}.svg`]
  const size = compact ? 'size-4' : 'size-6'
  return url
    ? <img src={url} alt="" className={`${size} shrink-0 rounded-md object-contain`} />
    : <Route aria-hidden="true" className={`${size} shrink-0 text-[var(--v2-accent)]`} />
}
