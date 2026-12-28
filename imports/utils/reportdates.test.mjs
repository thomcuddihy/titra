import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc.js'

test('custom reports include the full final UTC day across month and DST boundaries', () => {
  const source = readFileSync(new URL('./reportdates.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace('export default ', '')
  const settings = { customStartDate: new Date('2026-10-31T12:30Z'), customEndDate: new Date('2026-11-01T00:00Z') }
  const resolve = vm.runInNewContext(source + '\ngetCustomReportDates', {
    dayjs, utc, getUserSetting: key => settings[key],
  })
  const { startDate, endDate } = resolve()
  assert.equal(startDate.toISOString(), '2026-10-31T00:00:00.000Z')
  assert.equal(endDate.toISOString(), '2026-11-01T23:59:59.999Z')
  assert.equal(settings.customEndDate.toISOString(), '2026-11-01T00:00:00.000Z')
  delete settings.customEndDate
  assert.equal(resolve().endDate.toISOString().slice(11), '23:59:59.999Z')
})
