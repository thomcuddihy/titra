import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { collectExportPages } from '../../../../utils/exportCollection.js'
import { normalizeExportPageInput } from '../../../../api/timecards/server/exportPolicy.js'

function harness(callAsync) {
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
    data: Object.fromEntries(['project', 'customer', 'resource', 'period'].map(key => [key, new ReactiveVar('all')])),
    subscriptionsReady: () => true, view: {}, autorun(fn) { this.run = fn },
  }
  const source = readFileSync(new URL('../dashboard.js', import.meta.url), 'utf8')
    .replace(/^import\s+['"][^'"]+['"]\s*;?\r?\n/gm, '')
    .replace(/^import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?\r?\n/gm, '')
  vm.runInNewContext(source.replace("import('frappe-charts')", 'Promise.resolve({ Chart })'), {
    Chart: class { constructor(element, config) { charts.push(config) } },
    window: { requestAnimationFrame: callback => callback() },
    Dashboards: { findOne() {} }, getUserSetting: () => 2, getGlobalSetting: () => 'YYYY-MM-DD',
    emojify: async value => value, randomColor: () => [], waitForElement: async () => ({}),
    $: () => ({ text: value => ({ html: () => value }) }),
    ReactiveVar, collectExportPages, FlowRouter: { getParam() {} },
    timeInUserUnit: value => value.toFixed(2), Meteor: { callAsync, user: () => ({}) }, dayjs: { extend() {}, utc: value => ({ format: () => String(value) }) }, utc: {}, customParseFormat: {},
    Template: { instance: () => instance, dashboard: {
      onCreated(fn) { created = fn }, helpers(obj) { helpers = obj }, events() {}, onRendered(fn) { rendered = fn }, onDestroyed() {},
    } },
  })
  created.call(instance)
  return { instance, helpers, rendered, charts }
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
  instance.run({})
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(charts.length, 2)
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
