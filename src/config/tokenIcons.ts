// src/config/tokenIcons.ts
import TokenETH, { __iconNode as ethIconNode } from '@web3icons/react/icons/tokens/TokenETH'
import TokenAVAX, { __iconNode as avaxIconNode } from '@web3icons/react/icons/tokens/TokenAVAX'
import TokenPOL, { __iconNode as polIconNode } from '@web3icons/react/icons/tokens/TokenPOL'
import TokenSOL, { __iconNode as solIconNode } from '@web3icons/react/icons/tokens/TokenSOL'
import TokenSEI, { __iconNode as seiIconNode } from '@web3icons/react/icons/tokens/TokenSEI'
import TokenCRO, { __iconNode as croIconNode } from '@web3icons/react/icons/tokens/TokenCRO'
import TokenXDC, { __iconNode as xdcIconNode } from '@web3icons/react/icons/tokens/TokenXDC'
import TokenMON, { __iconNode as monIconNode } from '@web3icons/react/icons/tokens/TokenMON'
import TokenINJ, { __iconNode as injIconNode } from '@web3icons/react/icons/tokens/TokenINJ'
import TokenHYPE, { __iconNode as hypeIconNode } from '@web3icons/react/icons/tokens/TokenHYPE'
import { __iconNode as daiIconNode } from '@web3icons/react/icons/tokens/TokenDAI'
import { __iconNode as plumeIconNode } from '@web3icons/react/icons/tokens/TokenPLUME'
import { __iconNode as pyusdIconNode } from '@web3icons/react/icons/tokens/TokenPYUSD'
import { __iconNode as usdeIconNode } from '@web3icons/react/icons/tokens/TokenUSDE'
import { __iconNode as usdtIconNode } from '@web3icons/react/icons/tokens/TokenUSDT'
import { __iconNode as wbtcIconNode } from '@web3icons/react/icons/tokens/TokenWBTC'
import NetworkSonic, { __iconNode as sonicNetworkNode } from '@web3icons/react/icons/networks/NetworkSonic'
import TokenXPL, { __iconNode as xplTokenNode } from '@web3icons/react/icons/tokens/TokenXPL'
import TokenOKB, { __iconNode as okbTokenNode } from '@web3icons/react/icons/tokens/TokenOKB'
import NetworkXLayer from '@web3icons/react/icons/networks/NetworkXLayer'
import UsdcIcon from '../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../assets/Token-Icon/EURC Token.svg'
import CircleIcon from '../assets/Token-Icon/CIRCLE Token.svg'
import CirBtcIcon from '../assets/Token-Icon/cirBTC Token.svg'
import CbBtcIcon from '../assets/Token-Icon/cbBTC Token.svg'
import PhrsIcon from '../assets/Token-Icon/PHRS Token.svg'

/**
 * Serializes a pinned Web3 Icons definition to an SVG data URL.
 */
const SVG_CAMEL_ATTRS = new Set([
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'clipPathUnits',
  'patternUnits',
  'viewBox',
])

type TokenIconNodes = NonNullable<typeof ethIconNode.branded>

function serializeIconNodes(nodes: TokenIconNodes | undefined): string {
  if (!nodes) throw new Error('Pinned token icon data is missing.')
  const render = (list: TokenIconNodes): string =>
    list
      .map(([tag, attrs, children]) => {
        const attrStr = Object.entries(attrs || {})
          .map(([k, v]) => {
            const attrName = SVG_CAMEL_ATTRS.has(k)
              ? k
              : k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)
            return `${attrName}="${v}"`
          })
          .join(' ')
        const inner = children ? render(children) : ''
        return `<${tag}${attrStr ? ` ${attrStr}` : ''}>${inner}</${tag}>`
      })
      .join('')

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" viewBox="0 0 24 24" class="web3icons">${render(nodes)}</svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

function whiteMonochromeIcon(nodes: TokenIconNodes | undefined): string {
  return serializeIconNodes(nodes?.map(([tag, attrs, children]): TokenIconNodes[number] => {
    const white = { ...attrs, fill: '#ffffff' }
    return children ? [tag, white, children] : [tag, white]
  }))
}

export const EthIcon: string = serializeIconNodes(ethIconNode.branded)
export const WethIcon: string = EthIcon
export const AvaxIcon: string = serializeIconNodes(avaxIconNode.branded)
export const PolIcon: string = serializeIconNodes(polIconNode.branded)
export const SolIcon: string = serializeIconNodes(solIconNode.branded)
export const SeiIcon: string = serializeIconNodes(seiIconNode.branded)
export const CroIcon: string = serializeIconNodes(croIconNode.branded)
export const XdcIcon: string = serializeIconNodes(xdcIconNode.branded)
export const MonIcon: string = serializeIconNodes(monIconNode.branded)
export const InjIcon: string = serializeIconNodes(injIconNode.branded)
export const HypeIcon: string = serializeIconNodes(hypeIconNode.branded)
export {
  TokenETH,
  TokenAVAX,
  TokenPOL,
  TokenSOL,
  TokenSEI,
  TokenCRO,
  TokenXDC,
  TokenMON,
  TokenINJ,
  TokenHYPE,
}

// Sonic (S) token white SVG icon:
// In web3icons, Sonic's branded variant is pure black (#000), which appears dark/invisible on dark themes.
// We map its mono path with a brilliant white (#ffffff) fill so the S token is crisp and clearly visible.
export const SonicIcon: string = whiteMonochromeIcon(sonicNetworkNode.mono)
export const SIcon: string = SonicIcon
export { NetworkSonic }

// Plasma (XPL) token white SVG icon:
// In web3icons, XPL's branded variant is pure black (#000), which appears dark/invisible on dark themes.
// We map its mono path with a brilliant white (#ffffff) fill so the XPL token is crisp and clearly visible.
export const XplIcon: string = whiteMonochromeIcon(xplTokenNode.mono)
export const PlasmaIcon: string = XplIcon
export { TokenXPL }

// OKB / X Layer token white SVG icon:
// In web3icons, TokenOKB only provides a mono variant (branded is undefined).
// We map its mono path with a brilliant white (#ffffff) fill so OKB is crisp and clearly visible.
export const OkbIcon: string = whiteMonochromeIcon(okbTokenNode.mono)
export const XLayerIcon: string = OkbIcon
export { TokenOKB, NetworkXLayer }

// Pharos (PHRS) token icon
export const PharosIcon: string = PhrsIcon
export { PhrsIcon }

export const TOKEN_ICON_MAP: Record<string, string> = {
  USDC: UsdcIcon,
  USDT: serializeIconNodes(usdtIconNode.branded),
  EURC: EurcIcon,
  DAI: serializeIconNodes(daiIconNode.branded),
  PYUSD: serializeIconNodes(pyusdIconNode.branded),
  USDE: serializeIconNodes(usdeIconNode.branded),
  cirBTC: CirBtcIcon,
  CIRBTC: CirBtcIcon,
  BTC: CirBtcIcon,
  WBTC: serializeIconNodes(wbtcIconNode.branded),
  cbBTC: CbBtcIcon,
  CBBTC: CbBtcIcon,
  CIRCLE: CircleIcon,
  CRCL: CircleIcon,
  WETH: WethIcon,
  wETH: WethIcon,
  ETH: EthIcon,
  AVAX: AvaxIcon,
  AVALANCHE: AvaxIcon,
  POL: PolIcon,
  MATIC: PolIcon,
  SOL: SolIcon,
  SOLANA: SolIcon,
  SEI: SeiIcon,
  CRO: CroIcon,
  XDC: XdcIcon,
  MON: MonIcon,
  MONAD: MonIcon,
  INJ: InjIcon,
  INJECTIVE: InjIcon,
  HYPE: HypeIcon,
  HYPEREVM: HypeIcon,
  PLUME: serializeIconNodes(plumeIconNode.branded),
  S: SonicIcon,
  SONIC: SonicIcon,
  XPL: XplIcon,
  PLASMA: XplIcon,
  OKB: OkbIcon,
  XLAYER: OkbIcon,
  'X-LAYER': OkbIcon,
  PHRS: PhrsIcon,
  PHAROS: PhrsIcon,
  'af-USDC': UsdcIcon,
  'af-USDC-EURC': EurcIcon,
  'af-USDC-cirBTC': CirBtcIcon,
}

export function getTokenIcon(symbol?: string): string | undefined {
  const key = symbol?.trim()
  if (!key) return undefined
  const icon = TOKEN_ICON_MAP[key] ?? TOKEN_ICON_MAP[key.toUpperCase()]
  return typeof icon === 'string' ? icon : undefined
}

export { UsdcIcon, EurcIcon, CircleIcon, CirBtcIcon }


