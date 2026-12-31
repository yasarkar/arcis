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
    <tr className="relative hover:z-30 hover:bg-[var(--v2-surface-subtle)]/65 transition-colors group h-[52px]">
      {/* Quick Preview */}
      <td className="px-1.5 py-2 text-center">
        <div className="flex items-center justify-center">
          <HistoryPreviewButton
            item={item}
            onPreview={onPreview}
            isPreviewOpen={isPreviewOpen}
          />
        </div>
      </td>

      {/* Tx Hash */}
      <td className="px-2.5 py-2 text-left">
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
      <td className="px-2 py-2 text-center">
        <div className="flex items-center justify-center">
          <HistoryChainIcons item={item} />
        </div>
      </td>

      {/* Type */}
      <td className="px-2 py-2 text-left">
        <div className="flex items-center justify-start min-w-0">
          <HistoryTypeBadge item={item} globalPrivate={globalPrivate} />
        </div>
      </td>

      {/* Amount / Detail */}
      <td className="px-2.5 py-2 text-left">
        <div className="flex items-center justify-start min-w-0">
          <HistoryAmount
            item={item}
            globalPrivate={globalPrivate}
            maskSymbol={settings.maskSymbol}
          />
        </div>
      </td>

      {/* Value (tx-time USD) */}
      <td className="px-2.5 py-2 text-left">
        <div className="flex items-center justify-start">
          <HistoryUsdValue
            item={item}
            globalPrivate={globalPrivate}
            maskSymbol={settings.maskSymbol}
          />
        </div>
      </td>

      {/* Recipient */}
      <td className="px-2.5 py-2 text-left">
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
      <td className="px-2.5 py-2 text-[var(--v2-ink-muted)] text-left relative hover:z-30">
        <div className="flex items-center justify-start select-none">
          <Tooltip content={tooltipTime} position="top" align="end" portal surface="light">
            <span className="inline-flex items-center gap-1.5 cursor-default v2-tabular whitespace-nowrap">
              <Clock className="w-3.5 h-3.5 text-[var(--v2-ink-muted)] shrink-0" aria-hidden="true" />
              <span className="text-[var(--v2-ink-muted)] text-xs">
                {timeFormat === 'utc' ? formatUtcTime(item.timestamp) : getRelativeTime(item.timestamp)}
              </span>
            </span>
          </Tooltip>
        </div>
      </td>
    </tr>
  )
}
