import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
]

const DAY_HEADERS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/

export interface CalendarPickerProps {
  initialDateStr?: string
  onApply: (dateIsoStr: string) => void
  onClear: () => void
  onClose: () => void
}

export function CustomCalendarPicker({ initialDateStr, onApply, onClear, onClose }: CalendarPickerProps) {
  const initialDate = initialDateStr ? new Date(initialDateStr) : new Date()
  const validInitial = !isNaN(initialDate.getTime()) ? initialDate : new Date()

  const [viewYear, setViewYear] = useState(validInitial.getFullYear())
  const [viewMonth, setViewMonth] = useState(validInitial.getMonth())
  const [selectedDay, setSelectedDay] = useState(validInitial.getDate())

  const pad = (n: number) => n.toString().padStart(2, '0')
  const [timeStr, setTimeStr] = useState(
    `${pad(validInitial.getHours())}:${pad(validInitial.getMinutes())}:${pad(validInitial.getSeconds())}`
  )
  const [timeError, setTimeError] = useState<string | null>(null)
  const currentYear = new Date().getFullYear()
  const startYear = Math.min(2020, currentYear - 5, viewYear)
  const endYear = Math.max(currentYear + 5, viewYear)
  const yearOptions = Array.from({ length: endYear - startYear + 1 }, (_, i) => startYear + i)

  const dateInputStr = `${pad(viewMonth + 1)}/${pad(selectedDay)}/${viewYear}`

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11)
      setViewYear(prev => prev - 1)
    } else {
      setViewMonth(prev => prev - 1)
    }
  }

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0)
      setViewYear(prev => prev + 1)
    } else {
      setViewMonth(prev => prev + 1)
    }
  }

  // Generate calendar grid
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay()
  const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate()

  const gridDays: Array<{ day: number; isCurrentMonth: boolean; monthOffset: number }> = []

  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    gridDays.push({ day: prevMonthDays - i, isCurrentMonth: false, monthOffset: -1 })
  }
  for (let i = 1; i <= daysInMonth; i++) {
    gridDays.push({ day: i, isCurrentMonth: true, monthOffset: 0 })
  }
  const remaining = (gridDays.length > 35 ? 42 : 35) - gridDays.length
  for (let i = 1; i <= remaining; i++) {
    gridDays.push({ day: i, isCurrentMonth: false, monthOffset: 1 })
  }

  const handleDayClick = (dayObj: { day: number; isCurrentMonth: boolean; monthOffset: number }) => {
    if (dayObj.isCurrentMonth) {
      setSelectedDay(dayObj.day)
    } else {
      if (dayObj.monthOffset === -1) {
        handlePrevMonth()
        setSelectedDay(dayObj.day)
      } else if (dayObj.monthOffset === 1) {
        handleNextMonth()
        setSelectedDay(dayObj.day)
      }
    }
  }

  const handleApplyClick = () => {
    const match = timeStr.trim().match(TIME_PATTERN)
    if (!match) {
      setTimeError('Use HH:mm:ss (00:00:00–23:59:59)')
      return
    }
    const normalizedTime = `${match[1]}:${match[2]}:${match[3] ?? '00'}`
    const formattedIso = `${viewYear}-${pad(viewMonth + 1)}-${pad(selectedDay)}T${normalizedTime}`
    setTimeError(null)
    onApply(formattedIso)
  }

  const today = new Date()
  const isToday = (day: number, isCurrentMonth: boolean) =>
    isCurrentMonth && day === today.getDate() && viewMonth === today.getMonth() && viewYear === today.getFullYear()

  return (
    <div
      className="w-[292px] max-w-[calc(100vw-48px)] rounded-2xl p-4 space-y-3 text-left normal-case tracking-normal bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_24px_56px_-14px_rgba(11,26,51,0.2)]"
      style={{ fontFamily: 'var(--v2-font-sans)' }}
    >
      {/* Top Header Inputs: MM/dd/yyyy and HH:mm:ss */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <span className="block text-[10px] font-semibold text-[var(--v2-ink-subtle)] tracking-[0.02em] mb-1">
            MM/dd/yyyy
          </span>
          <div className="rounded-xl px-2.5 py-1.5 text-center text-xs font-mono v2-tabular text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)]">
            {dateInputStr}
          </div>
        </div>
        <div>
          <label
            htmlFor="history-calendar-time"
            className="block text-[10px] font-semibold text-[var(--v2-ink-subtle)] tracking-[0.02em] mb-1"
          >
            HH:mm:ss
          </label>
          <input
            id="history-calendar-time"
            type="text"
            value={timeStr}
            onChange={(e) => {
              setTimeStr(e.target.value)
              if (timeError) setTimeError(null)
            }}
            placeholder="00:00:00"
            aria-label="Time (HH:mm:ss)"
            aria-invalid={Boolean(timeError)}
            className={`w-full rounded-xl px-2.5 py-1.5 text-center text-base sm:text-xs font-mono v2-tabular text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border transition-[border-color,box-shadow] duration-150 focus:outline-none ${
              timeError
                ? 'border-[var(--v2-danger)] focus:ring-2 focus:ring-[var(--v2-danger)]/15'
                : 'border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15'
            }`}
          />
          {timeError && (
            <p role="alert" className="text-[10px] text-[var(--v2-danger)] mt-1 leading-tight">
              {timeError}
            </p>
          )}
        </div>
      </div>

      {/* Month / Year Bar */}
      <div className="flex items-center justify-between px-0.5 pt-1">
        <button
          type="button"
          onClick={handlePrevMonth}
          aria-label="Previous month"
          className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring"
        >
          <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        <div className="flex items-center gap-1.5">
          <select
            value={viewMonth}
            onChange={(e) => setViewMonth(Number(e.target.value))}
            aria-label="Month"
            className="bg-transparent text-[var(--v2-ink)] font-semibold text-xs rounded-md px-1 py-0.5 cursor-pointer v2-focus-ring"
          >
            {MONTH_NAMES.map((name, idx) => (
              <option key={name} value={idx} className="bg-[var(--v2-surface-solid)] text-[var(--v2-ink)]">
                {name}
              </option>
            ))}
          </select>

          <select
            value={viewYear}
            onChange={(e) => setViewYear(Number(e.target.value))}
            aria-label="Year"
            className="bg-transparent text-[var(--v2-ink)] font-semibold text-xs v2-tabular rounded-md px-1 py-0.5 cursor-pointer v2-focus-ring"
          >
            {yearOptions.map(y => (
              <option key={y} value={y} className="bg-[var(--v2-surface-solid)] text-[var(--v2-ink)]">
                {y}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={handleNextMonth}
          aria-label="Next month"
          className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring"
        >
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Day Headers */}
      <div className="grid grid-cols-7 gap-1 text-center">
        {DAY_HEADERS.map(d => (
          <span key={d} className="text-[11px] font-medium text-[var(--v2-ink-subtle)]">
            {d}
          </span>
        ))}
      </div>

      {/* Days Grid */}
      <div className="grid grid-cols-7 gap-1 text-center">
        {gridDays.map((dObj, idx) => {
          const isSelected = dObj.isCurrentMonth && dObj.day === selectedDay
          const isTodayDay = isToday(dObj.day, dObj.isCurrentMonth)

          return (
            <button
              key={idx}
              type="button"
              onClick={() => handleDayClick(dObj)}
              aria-pressed={isSelected}
              className={`h-8 w-8 mx-auto flex items-center justify-center text-xs rounded-full font-mono v2-tabular transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring ${
                isSelected
                  ? 'bg-[var(--v2-accent)] text-white font-semibold shadow-[0_4px_12px_-4px_rgba(11,83,191,0.5)]'
                  : isTodayDay
                    ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-accent)]/35 font-semibold'
                    : dObj.isCurrentMonth
                      ? 'text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)]'
                      : 'text-[var(--v2-ink-subtle)]/65 hover:text-[var(--v2-ink-muted)] hover:bg-[var(--v2-surface-subtle)]/60'
              }`}
            >
              {dObj.day}
            </button>
          )
        })}
      </div>

      {/* Bottom Actions: Clear & Apply */}
      <div className="flex items-center justify-between pt-2.5 border-t border-[var(--v2-border)]">
        <button
          type="button"
          onClick={() => {
            onClear()
            onClose()
          }}
          className="rounded-full px-3.5 py-1.5 text-xs font-semibold text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring"
        >
          Clear
        </button>
        <button
          type="button"
          onClick={handleApplyClick}
          className="meridian-cta-btn rounded-full px-4 py-1.5 text-xs font-semibold text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] transition-[background-color,transform,box-shadow] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring"
        >
          Apply
        </button>
      </div>
    </div>
  )
}
