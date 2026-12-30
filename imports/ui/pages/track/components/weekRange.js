import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import { dateOnlyFromLocalDate, isDateOnly } from '../../../../utils/timecardDate.js'

dayjs.extend(utc)

export function weekRange(queryDate, firstDay, now = new Date()) {
  const selected = dayjs.utc(isDateOnly(queryDate) ? queryDate : dateOnlyFromLocalDate(now))
  const day = /^[0-7]$/.test(String(firstDay)) ? Number(firstDay) % 7 : 1
  const start = selected.subtract((selected.day() - day + 7) % 7, 'day')
  return { start, end: start.add(6, 'day').endOf('day') }
}

// Display formats often omit the year. Keep the canonical date for lookups.
export function weekColumns(start, format) {
  return Array.from({ length: 7 }, (_, index) => {
    const date = start.add(index, 'day')
    return { label: date.format(format), dateOnly: date.format('YYYY-MM-DD') }
  })
}
