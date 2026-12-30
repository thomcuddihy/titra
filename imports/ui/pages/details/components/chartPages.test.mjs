import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { scheduleCharts } from '../chartLifecycle.js'
import { collectExportPages } from '../../../../utils/exportCollection.js'
import { normalizeExportPageInput } from '../../../../api/timecards/server/exportPolicy.js'

function harness(callAsync, route = {}, cards = []) {
  let events
  let created
  let rendered
  const charts = []
  let helpers
  class ReactiveVar {
    constructor(value) { this.value = value }
    get() { return this.value }
    set(value) { this.value = value }
  }
  const instance = {
    find: () => ({ isConnected: true }),
    data: Object.fromEntries(['project', 'customer', 'resource', 'period'].map(key => [key, new ReactiveVar('all')])),
    subscriptionsReady: () => true, view: {}, autorun(fn) { this.run = fn },
  }
  const source = readFileSync(new URL('../dashboard.js', import.meta.url), 'utf8')
    .replace(/^import\s+['"][^'"]+['"]\s*;?\r?\n/gm, '')
    .replace(/^import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?\r?\n/gm, '')
  vm.runInNewContext(source.replace("import('frappe-charts')", 'Promise.resolve({ Chart: MockChart })'), {
    MockChart: class { constructor(element, config) { charts.push(config) } },
    scheduleCharts: (...args) => scheduleCharts(...args, {
      requestAnimationFrame: callback => callback(), cancelAnimationFrame() {},
    }),
    Dashboards: { findOne() {} }, getUserSetting: () => 2, getGlobalSetting: () => 'YYYY-MM-DD',
    emojify: async value => value, randomColor: () => [],
    $: () => ({ text: value => ({ html: () => value }) }),
    ReactiveVar, collectExportPages, t: key => key, FlowRouter: { getParam: () => route.id },
    Timecards: { find: ({ date }) => ({ fetch: () => cards.filter(card => (
      (!date?.$gte || card.date >= date.$gte) && (!date?.$lt || card.date < date.$lt)
    )) }) },
    timeInUserUnit: value => value.toFixed(2), Meteor: { callAsync, user: () => ({}) }, dayjs: { extend() {}, utc: value => ({ format: () => String(value) }) }, utc: {}, customParseFormat: {},
    Template: { instance: () => instance, dashboard: {
      onCreated(fn) { created = fn }, helpers(obj) { helpers = obj }, events(obj) { events = obj }, onRendered(fn) { rendered = fn }, onDestroyed() {},
    } },
  })
  created.call(instance)
  return { instance, helpers, rendered, charts, events }
}

test('Charts uses authorized pages across the 500 row boundary and sorts by date', async () => {
  const calls = []
  const { instance, helpers, rendered, charts } = harness(async (name, parameters) => {
    assert.equal(name, 'timecards.exportPage')
    const { page, limit } = normalizeExportPageInput(structuredClone(parameters))
    calls.push([page, limit])
    const rows = Array.from({ length: page === 1 ? 500 : 1 }, (_, i) => ({
      hours: 1, task: 'Example', date: new Date(501 - (page - 1) * limit - i), _id: page + '-' + i,
    }))
    return { rows, keys: rows.map(x => x._id), page, totalEntries: 501 }
  })
  instance.run({})
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [[1, 500], [2, 500]])
  assert.equal(helpers.timecards().length, 501)
  assert.equal(+helpers.timecards()[0].date, 1)
  rendered()
  instance.run({ onInvalidate() {} })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(charts.length, 2)
  for (const chart of charts) assert.equal(chart.animate, false)
  assert.equal(charts[0].type, 'bar')
  assert.equal(charts[1].type, 'pie')
  assert.equal(charts[1].data.labels.length, 1)
  for (const chart of charts) assert.equal(chart.data.datasets[0].values.reduce((a, b) => a + b), 501)
})

test('Charts discards obsolete replies and reports failed reads separately from empty results', async () => {
  let resolvePage
  const { instance, helpers } = harness(() => new Promise(resolve => { resolvePage = resolve }))
  const first = {}
  instance.run(first)
  await new Promise(resolve => setImmediate(resolve))
  first.invalidated = true
  resolvePage({ rows: [{ _id: 'old' }], keys: ['old'], page: 1, totalEntries: 1 })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(helpers.timecards(), false)
  instance.run({})
  await new Promise(resolve => setImmediate(resolve))
  resolvePage({ rows: [], keys: [], page: 1, totalEntries: 1 })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(helpers.chartError(), true)
  assert.equal(helpers.timecards(), false)
})

test('visitor filters include late entries, reject reversed dates and reset per share', () => {
  const route = { id: 'alpha' }
  const cards = ['2026-10-31T23:59:59.999Z', '2026-11-01T00:00Z'].map(date => ({ date: new Date(date) }))
  const { instance, helpers, events } = harness(assert.fail, route, cards)
  const start = { valueAsDate: new Date('2026-10-31') }
  let invalid = false
  const end = { valueAsDate: new Date('2026-10-31'), setCustomValidity() {}, reportValidity() { invalid = true } }
  instance.find = selector => selector.endsWith('start') ? start : end
  const apply = () => events['submit .js-dashboard-date-range']({ preventDefault() {} }, instance)
  apply()
  assert.deepEqual(helpers.timecards(), cards.slice(0, 1))
  route.id = 'beta'
  assert.deepEqual(helpers.timecards(), cards)
  route.id = 'alpha'
  events['reset .js-dashboard-date-range']({}, instance)
  assert.deepEqual(helpers.timecards(), cards)
  end.valueAsDate = new Date('2026-10-29')
  apply()
  assert.ok(invalid)
  assert.deepEqual(helpers.timecards(), cards)
})

test('invalidation releases both observers, clears stale SVGs and blocks delayed mounts', async () => {
  let draw
  let stop
  const events = []
  const computation = { onInvalidate(fn) { stop = fn } }
  const frames = {
    requestAnimationFrame(fn) { draw = fn; return 7 },
    cancelAnimationFrame(id) { events.push(id) },
  }
  class Chart {
    constructor(element, options) { events.push(options.animate) }
    destroy() { events.push('disconnect') }
  }
  const host = { isConnected: true, replaceChildren() { events.push('clear') } }
  scheduleCharts(computation, async (mount) => {
    mount(Chart, host, { type: 'bar' })
    mount(Chart, host, { type: 'pie' })
    mount(Chart, { isConnected: false }, {})
    await Promise.resolve()
    mount(Chart, host, {})
  }, assert.fail, frames)
  const pending = draw()
  computation.invalidated = true
  stop()
  await pending
  await draw()
  assert.deepEqual(events, [false, false, 7, 'disconnect', 'clear', 'disconnect', 'clear'])
})
