import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import { weekRange, weekColumns } from './weekRange.js'

test('a bookmarked week includes the entire last day and preserves year across formatted labels', () => {
  const { start, end } = weekRange('2027-01-01', 1)
  assert.equal(start.toISOString(), '2026-12-28T00:00:00.000Z')
  assert.equal(end.toISOString(), '2027-01-03T23:59:59.999Z')
  const days = weekColumns(start, 'MM.DD')
  assert.equal(days.length, 7)
  assert.deepEqual(days[4], { dateOnly: '2027-01-01', label: '01.01' })
  assert.equal(days[0].dateOnly, '2026-12-28')
})

test('Sunday starts, localized week boundaries and invalid date fallbacks', () => {
  for (const first of [0, 7, '0']) {
    assert.equal(weekRange('2026-12-14', first).start.format('YYYY-MM-DD'), '2026-12-13')
  }
  assert.equal(weekRange('2026-12-14', 6).start.format('YYYY-MM-DD'), '2026-12-12')
  for (const date of [undefined, '2026-02-30', 'garbage']) {
    assert.equal(weekRange(date, false, new Date(2026, 11, 30)).start.format('YYYY-MM-DD'), '2026-12-28')
  }
})

test('late subscription readiness cannot overwrite a deep link or let stale totals win', async () => {
  const callbacks = []
  const pending = []
  let created
  let ready = false
  let loggingIn = true
  let account = null
  let subscriptions = 0
  const holidays = []
  let date = '2026-12-14'
  class ReactiveVar {
    constructor(value) { this.value = value }
    get() { return this.value }
    set(value) { this.value = value }
  }
  const instance = {
    subscribe(name) {
      assert.equal(name, 'myprojects')
      subscriptions += 1
      return { ready: () => ready }
    },
    autorun(fn) { callbacks.push(fn) },
  }
  const source = readFileSync(new URL('./weektable.js', import.meta.url), 'utf8')
  vm.runInNewContext(source.slice(source.indexOf('Template.weektable.onCreated'), source.indexOf('Template.weektable.helpers')), {
    Template: { weektable: { onCreated(fn) { created = fn } } },
    ReactiveVar, dayjs, utc, weekRange, getUserSetting: () => 1,
    FlowRouter: { getQueryParam: () => date }, getHolidays: async year => {
      holidays.push(year)
      return [year]
    },
    Meteor: {
      loggingIn: () => loggingIn, userId: () => 'restored', user: () => account,
      callAsync: () => new Promise(resolve => pending.push(resolve)),
    },
  })
  created.call(instance)
  const startup = async () => {
    await Promise.all(callbacks.map(fn => fn({})))
    assert.equal(instance.startDate.get().format('YYYY-MM-DD'), date)
    assert.equal(pending.length, 0)
    assert.deepEqual(holidays, [])
  }
  await startup()
  loggingIn = false
  await startup()
  account = { _id: 'old' }
  await startup()
  assert.equal(subscriptions, 0)
  account = { _id: 'restored' }
  await startup()
  assert.equal(subscriptions, 1)
  ready = true
  const first = {}
  const initial = callbacks.map(fn => fn(first))
  assert.equal(instance.startDate.get().format('YYYY-MM-DD'), date)
  first.invalidated = true
  assert.deepEqual(holidays, [2026])
  // Rerun all dependencies, including the late project subscription.
  const second = {}
  const refreshed = callbacks.map(fn => fn(second))
  assert.equal(instance.startDate.get().format('YYYY-MM-DD'), date)
  second.invalidated = true
  date = '2026-12-21'
  const current = callbacks.map(fn => fn({}))
  pending[4](4)
  pending[5]([4])
  await Promise.all(current)
  pending.slice(0, 4).forEach(resolve => resolve(1))
  await Promise.all([...initial, ...refreshed])
  assert.equal(instance.startDate.get().format('YYYY-MM-DD'), date)
  assert.equal(instance.weekTotal.get(), 4)
  assert.deepEqual(instance.totalForWeekPerDay.get(), [4])
  loggingIn = true
  await Promise.all(callbacks.map(fn => fn({})))
  assert.equal(pending.length, 6)
  assert.equal(instance.weekTotal.get(), 0)
  assert.equal(instance.holidays.get().length, 0)
  assert.equal(instance.totalForWeekPerDay.get().length, 0)
})

test('project rows wait for the Week account and ignore responses after invalidation', () => {
  const callbacks = []
  const requests = []
  let created
  class ReactiveVar {
    constructor(value) { this.value = value }
    get() { return this.value }
    set(value) { this.value = value }
  }
  const { start, end } = weekRange('2026-12-14', 1)
  const instance = {
    data: {
      projectId: 'example', weekAccount: new ReactiveVar(null),
      startDate: new ReactiveVar(start), endDate: new ReactiveVar(end),
    },
    autorun(fn) { callbacks.push(fn) },
  }
  const source = readFileSync(new URL('./weektable.js', import.meta.url), 'utf8')
  vm.runInNewContext(source.slice(source.indexOf('Template.weektablerow.onCreated'), source.indexOf('Template.weektablerow.events')), {
    Template: { weektablerow: { onCreated(fn) { created = fn } }, instance: () => instance },
    ReactiveVar, dayjs, utc,
    Meteor: { call(name, range, done) { requests.push({ name, range, done }) } },
  })
  created.call(instance)
  const load = callbacks[0]
  load({})
  assert.equal(requests.length, 0)
  instance.data.weekAccount.set('restored')
  const computation = {}
  load(computation)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].name, 'userTimeCardsForPeriodByProjectByTask')
  assert.equal(requests[0].range.startDate.toISOString(), '2026-12-14T00:00:00.000Z')
  computation.invalidated = true
  instance.data.weekAccount.set(null)
  load({})
  requests[0].done(null, ['obsolete'])
  assert.equal(instance.methodTimeEntries.get().length, 0)
  assert.equal(requests.length, 1)
})
