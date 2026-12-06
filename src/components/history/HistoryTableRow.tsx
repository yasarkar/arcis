import { Clock } from 'lucide-react'
import type { HistoryItem } from '../../utils/history'
import { Tooltip } from '../common/Tooltip'
import {
  HistoryAmount,
  HistoryChainIcons,
  HistoryHashActions,
  HistoryPreviewButton,
  HistoryRecipient,
  HistoryTypeBadge,
  HistoryUsdValue,
} from './HistoryItemCells'
import { formatUtcTime, getRelativeTime } from './historyHelpers'

export interface HistoryTableRowProps {
  item: HistoryItem
  globalPrivate: boolean
  settings: { maskSymbol: string }
  copiedId?: string | null
  handleCopy?: (txHash: string, itemId: string) => void
  hoveredRecipient: string | null
  setHoveredRecipient: (r: string | null) => void
  timeFormat: 'relative' | 'utc'
  onSelectReceipt: (item: HistoryItem) => void
  onPreview?: (item: HistoryItem, anchorEl: HTMLElement) => void
  isPreviewOpen?: boolean
}

export function HistoryTableRow({
  item,
  globalPrivate,
  settings,
  copiedId,
  handleCopy,
  hoveredRecipient,
  setHoveredRecipient,
  timeFormat,
  onSelectReceipt,
  onPreview,
  isPreviewOpen = false,
}: HistoryTableRowProps) {
  const tooltipTime = timeFormat === 'utc' ? getRelativeTime(item.timestamp) : formatUtcTime(item.timestamp)

  return (
    <tr className="relative hover:z-30 hover:bg-white/[0.04] transition-colors group h-[52px]">
      {/* Quick Preview */}
      <td className="w-[4%] px-2 py-2 text-center">
        <div className="flex items-center justify-center">
          <HistoryPreviewButton
            item={item}
            onPreview={onPreview}
            isPreviewOpen={isPreviewOpen}
          />
        </div>
      </td>

      {/* Tx Hash */}
      <td className="w-[15%] px-3 py-2 text-left">
        <div className="flex items-center justify-start">
          <HistoryHashActions
            item={item}
            globalPrivate={globalPrivate}
            copiedId={copiedId}
            handleCopy={handleCopy}
            onSelectReceipt={onSelectReceipt}
          />
        </div>
      </td>

      {/* Network */}
      <td className="w-[10%] px-2 py-2 text-center">
        <div className="flex items-center justify-center">
          <HistoryChainIcons item={item} />
        </div>
      </td>

      {/* Type */}
      <td className="w-[16%] px-2 py-2 text-left">
        <div className="flex items-center justify-start min-w-0">
          <HistoryTypeBadge item={item} globalPrivate={globalPrivate} />
        </div>
      </td>

      {/* Amount / Detail */}
      <td className="w-[16%] px-3 py-2 text-right">
        <div className="flex items-center justify-end min-w-0">
          <HistoryAmount
            item={item}
            globalPrivate={globalPrivate}
            maskSymbol={settings.maskSymbol}
            align="right"
          />
        </div>
      </td>

      {/* Value (tx-time USD) */}
      <td className="w-[11%] px-3 py-2 text-right">
        <div className="flex items-center justify-end">
          <HistoryUsdValue
            item={item}
            globalPrivate={globalPrivate}
            maskSymbol={settings.maskSymbol}
          />
        </div>
      </td>

      {/* Recipient */}
      <td className="w-[14%] px-3 py-2 text-left">
        <div className="flex items-center justify-start min-w-0">
          <HistoryRecipient
            item={item}
            globalPrivate={globalPrivate}
            copiedId={copiedId}
            handleCopy={handleCopy}
            hoveredRecipient={hoveredRecipient}
            setHoveredRecipient={setHoveredRecipient}
          />
        </div>
      </td>

      {/* Time */}
      <td className="w-[14%] px-3 py-2 text-slate-400 text-right relative hover:z-30" style={{ fontFamily: 'var(--font-app)' }}>
        <div className="flex items-center justify-end select-none">
          <Tooltip content={tooltipTime} position="top" align="end" portal>
            <span className="inline-flex items-center gap-1.5 cursor-default tabular-nums">
              <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="text-slate-400 text-xs">
                {timeFormat === 'utc' ? formatUtcTime(item.timestamp) : getRelativeTime(item.timestamp)}
              </span>
            </span>
          </Tooltip>
        </div>
      </td>
    </tr>
  )
}
