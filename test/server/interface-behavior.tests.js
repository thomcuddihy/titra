import assert from 'node:assert/strict'
import { Meteor } from 'meteor/meteor'
import { Random } from 'meteor/random'
import Projects from '../../imports/api/projects/projects.js'
import InboundInterfaces from '../../imports/api/inboundinterfaces/inboundinterfaces.js'
import OutboundInterfaces from '../../imports/api/outboundinterfaces/outboundinterfaces.js'
import WebhookVerification from '../../imports/api/webhookverification/webhookverification.js'
import {
  getInboundInterfaces, getTasksFromInboundInterface,
  inboundinterfacesinsert, inboundinterfacesremove, inboundinterfacesupdate,
} from '../../imports/api/inboundinterfaces/server/methods.js'
import {
  getOutboundInterfaces, outboundinterfacesinsert, outboundinterfacesremove,
  outboundinterfacesrun, outboundinterfacesupdate,
} from '../../imports/api/outboundinterfaces/server/methods.js'
import {
  getDefaultVerificationType, getWebhookVerification,
  webhookverificationinsert, webhookverificationremove, webhookverificationupdate,
} from '../../imports/api/webhookverification/server/methods.js'

describe('Integration configuration and local processing (server)', function () {
  let admin
  let member
  let projectId
  let name
  let previousPolicy

  beforeEach(async function () {
    previousPolicy = process.env.TITRA_ENABLE_UNSAFE_LEGACY_SCRIPTS
    process.env.TITRA_ENABLE_UNSAFE_LEGACY_SCRIPTS = 'true'
    admin = { userId: await Meteor.users.insertAsync({ isAdmin: true, profile: { name: 'Admin' } }) }
    member = { userId: await Meteor.users.insertAsync({ profile: { name: 'Member' } }) }
    name = Random.id()
    projectId = await Projects.insertAsync({ userId: member.userId, name })
  })

  afterEach(async function () {
    if (previousPolicy === undefined) delete process.env.TITRA_ENABLE_UNSAFE_LEGACY_SCRIPTS
    else process.env.TITRA_ENABLE_UNSAFE_LEGACY_SCRIPTS = previousPolicy
    for (const collection of [InboundInterfaces, OutboundInterfaces, WebhookVerification]) {
      await collection.removeAsync({ name })
    }
    await Projects.removeAsync(projectId)
    await Meteor.users.removeAsync({ _id: { $in: [admin.userId, member.userId] } })
  })

  it('manages inbound integrations and omits their script from the public listing', async function () {
    const input = { name, description: 'Fixture', active: true, processData: 'return null' }
    await assert.rejects(() => inboundinterfacesinsert._execute(member, input), {
      error: 'notifications.auth_error_method',
    })
    await inboundinterfacesinsert._execute(admin, input)
    const { _id } = await InboundInterfaces.findOneAsync({ name })
    const [listed] = await getInboundInterfaces._execute(member)
    assert.equal(listed._id, _id)
    assert.equal(listed.processData, undefined)
    await assert.rejects(() => getTasksFromInboundInterface._execute(member, { _id, projectId }), { error: 'interface-execution-failed' })
    await inboundinterfacesupdate._execute(admin, { ...input, _id, active: false })
    assert.deepEqual(await getInboundInterfaces._execute(member), [])
    await inboundinterfacesremove._execute(admin, { _id })
    assert.equal(await InboundInterfaces.findOneAsync(_id), undefined)
  })

  it('returns an incoming integration’s task suggestions', async function () {
    const _id = await InboundInterfaces.insertAsync({
      name, active: true, processData: 'return [{ name: project.name + " review" }]',
    })
    const tasks = await getTasksFromInboundInterface._execute(member, { _id, projectId })
    assert.ok(Array.isArray(tasks))
    assert.deepEqual(Array.from(tasks, task => task.name), [name + ' review'])
  })

  it('manages and runs an outbound script on local data without an external transport', async function () {
    const input = {
      name, description: 'Fixture', active: true, faIcon: 'test',
      processData: 'if (this.data[0].hours !== 2) throw new Error("unexpected input")',
    }
    await outboundinterfacesinsert._execute(admin, input)
    const { _id } = await OutboundInterfaces.findOneAsync({ name })
    const [listed] = await getOutboundInterfaces._execute(member)
    assert.equal(listed._id, _id)
    assert.equal(listed.processData, undefined)
    assert.equal(await outboundinterfacesrun._execute(member, { _id, data: [{ hours: 2 }] }), 'notifications.success')
    await assert.rejects(() => outboundinterfacesrun._execute(member, { _id, data: [{ hours: 3 }] }), { error: 'interface-execution-failed' })
    await outboundinterfacesupdate._execute(admin, { ...input, _id, faIcon: 'changed' })
    assert.equal((await OutboundInterfaces.findOneAsync(_id)).faIcon, 'changed')
    await outboundinterfacesremove._execute(admin, { _id })
    await assert.rejects(() => outboundinterfacesrun._execute(member, { _id, data: [] }), { error: 'not-authorized' })
  })

  it('requires provisioning before webhook activation and restricts verification to pending users', async function () {
    const input = {
      name, description: 'Fixture', active: false, verificationPeriod: 3, serviceUrl: '', urlParam: '', verificationType: 'Fixture default',
      mappingRules: [{ eventPointer: '/event', eventEquals: 'ok', userIdPointer: '/userId', action: 'complete' }],
    }
    const { _id, secretEnvironmentVariable } = await webhookverificationinsert._execute(admin, input)
    const activate = () => webhookverificationupdate._execute(admin, { ...input, _id, expectedRevision: 0, active: true })
    await assert.rejects(activate, /Provision/)
    process.env[secretEnvironmentVariable] = Buffer.alloc(32, 1).toString('base64url')
    try {
      await activate()
      const [listed] = await getWebhookVerification._execute(member)
      assert.equal(listed._id, _id)
      assert.equal(listed.mappingRules, undefined)
      assert.equal(await getDefaultVerificationType._execute(member), '')
      await Meteor.users.updateAsync(member.userId, { $set: { actionVerification: { required: true, webhookInterfaceId: _id } } })
      assert.equal(await getDefaultVerificationType._execute(member), 'Fixture default')
      await webhookverificationremove._execute(admin, { _id, acknowledgeReferencedUsers: true })
      await assert.rejects(() => getWebhookVerification._execute(member), { error: 'notifications.auth_error_method' })
      assert.deepEqual(await getWebhookVerification._execute(admin), [])
      assert.equal(await getDefaultVerificationType._execute(member), '')
    } finally {
      delete process.env[secretEnvironmentVariable]
    }
  })

  it('does not expose obsolete script processing over DDP', function () {
    assert.equal(Meteor.server.method_handlers['webhookverification.process'], undefined)
  })

  it('excludes legacy webhook scripts from verification choices', async function () {
    await WebhookVerification.insertAsync({ name, active: true, processData: 'return null' })
    assert.deepEqual(await getWebhookVerification._execute(member), [])
  })
})
