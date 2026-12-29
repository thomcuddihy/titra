import assert from 'node:assert/strict'
import test from 'node:test'
import { getHolidays } from '../../imports/utils/holiday.js'

test('holiday requests send an object and retain public holidays', async (t) => {
  const calls = []
  const rows = [{ type: 'public', name: 'Test day' }]
  globalThis.Meteor = { callAsync: async (...args) => { calls.push(args); return rows } }
  t.after(() => { delete globalThis.Meteor })
  assert.equal(await getHolidays(), rows)
  assert.equal(await getHolidays(2027), rows)
  assert.deepEqual(calls, [['getHolidays', {}], ['getHolidays', { year: 2027 }]])
})

test('day and week views still receive a list on a failed or malformed holiday response', async (t) => {
  globalThis.Meteor = { callAsync: async () => { throw new Error('offline') } }
  t.after(() => { delete globalThis.Meteor })
  assert.deepEqual(await getHolidays(), [])
  globalThis.Meteor.callAsync = async () => null
  assert.deepEqual(await getHolidays(), [])
})
