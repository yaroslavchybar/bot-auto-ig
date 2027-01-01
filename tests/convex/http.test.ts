import { expect, test, vi } from 'vite-plus/test'
import { api } from '../../convex/_generated/api'

import {
  createConvexTest,
  createUnauthenticatedConvexTest,
  seedModel,
  seedProfile,
  seedAutomation,
} from './helpers'

function stubEnv(env: Record<string, string>) {
  vi.stubGlobal('process', { env })
}

test('only the authenticated bridge can remove a saved credential by ID', async () => {
  const t = createConvexTest()
  stubEnv({ INTERNAL_API_KEY: 'secret-token' })
  const id = await t.run(ctx => ctx.db.insert('igAccounts', {
    usernameHash: 'unreadable', ciphertext: 'invalid', status: 'available', createdAt: 1,
  }))
  const remove = (token: string) => t.fetch('/api/ig-accounts-store', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ operation: 'remove', id }),
  })
  expect((await remove('wrong')).status).toBe(401)
  expect(await t.run(ctx => ctx.db.get(id))).not.toBeNull()
  expect((await remove('secret-token')).status).toBe(200)
  expect(await t.run(ctx => ctx.db.get(id))).toBeNull()
  expect((await remove('secret-token')).status).toBe(200)
})

test('content cleanup bridge queues only deleted models and acknowledges cleanup', async () => {
  const t = createConvexTest()
  stubEnv({ INTERNAL_API_KEY: 'secret-token' })
  const model = (await seedModel(t, 'Cleanup'))!
  const request = (operation: string, token = 'secret-token') => t.fetch('/api/models/content-cleanup', {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ operation, contentKey: model.contentKey ?? model._id }),
  })
  expect((await request('queue', 'wrong')).status).toBe(401)
  expect((await request('queue')).status).toBe(200)
  const work = () => t.query(api.profiles.queries.maintenanceWork, { bridgeToken: 'secret-token' })
  expect((await work()).contentKeys).toEqual([])
  await t.mutation(api.models.remove, { id: model._id })
  expect((await request('queue')).status).toBe(200)
  expect((await work()).contentKeys).toEqual([model._id])
  expect((await request('finish')).status).toBe(200)
  expect((await work()).contentKeys).toEqual([])
})

test('rejects unauthorized requests when INTERNAL_API_KEY is configured', async () => {
  const t = createConvexTest()
  stubEnv({ INTERNAL_API_KEY: 'secret-token' })

  const response = await t.fetch('/api/models', { method: 'GET' })

  expect(response.status).toBe(401)
  await expect(response.json()).resolves.toEqual({ error: 'Unauthorized' })
})

test('fails closed when INTERNAL_API_KEY is missing', async () => {
  const t = createConvexTest()
  stubEnv({})

  const response = await t.fetch('/api/models', { method: 'GET' })

  expect(response.status).toBe(500)
  await expect(response.json()).resolves.toEqual({
    error: 'Internal API key is not configured',
  })
})

test('maps list responses for authorized requests', async () => {
  const t = createConvexTest()
  const list = await seedModel(t, 'Example model')
  stubEnv({ INTERNAL_API_KEY: 'secret-token' })

  const response = await t.fetch('/api/models', {
    method: 'GET',
    headers: { authorization: 'Bearer secret-token' },
  })
  const body = await response.json()

  expect(response.status).toBe(200)
  expect(body).toEqual([{ id: list!._id, contentKey: list!._id, name: 'Example model' }])
})

test('uses camelCase profile fields across the HTTP boundary', async () => {
  const t = createConvexTest()
  stubEnv({ INTERNAL_API_KEY: 'secret-token' })

  const response = await t.fetch('/api/profiles', {
    method: 'POST',
    headers: {
      authorization: 'Bearer secret-token',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      name: 'Profile A',
      cookiesJson: '{"cookies":[{"name":"sessionid","value":"cookie-1","domain":".instagram.com","path":"/"}]}',
      proxy: 'host:8080',
      proxyType: 'http',
    }),
  })
  const body = await response.json()

  expect(response.status).toBe(200)
  expect(body).toMatchObject({
    name: 'Profile A',
    cookiesJson: '{"cookies":[{"name":"sessionid","value":"cookie-1","domain":".instagram.com","path":"/"}]}',
    proxyType: 'http',
  })
})

test('updates and syncs profiles over the internal HTTP surface without Clerk identity', async () => {
  const t = createUnauthenticatedConvexTest()
  stubEnv({ INTERNAL_API_KEY: 'secret-token' })

  const created = await t.run(async (ctx) =>
    await ctx.db.insert('profiles', {
      createdAt: Date.now(),
      name: 'Profile Start',
      status: 'idle',
      inUse: false,
      modelId: undefined,
    }),
  )

  const updateResponse = await t.fetch('/api/profiles/update-by-name', {
    method: 'POST',
    headers: {
      authorization: 'Bearer secret-token',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      old_name: 'Profile Start',
      name: 'Profile Start',
      fingerprintOs: 'windows',
    }),
  })
  const syncResponse = await t.fetch('/api/profiles/sync-status', {
    method: 'POST',
    headers: {
      authorization: 'Bearer secret-token',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      name: 'Profile Start',
      status: 'running',
      inUse: true,
    }),
  })
  const updated = await t.run(async (ctx) => await ctx.db.get(created))

  expect(updateResponse.status).toBe(200)
  await expect(updateResponse.json()).resolves.toMatchObject({
    name: 'Profile Start',
    fingerprintOs: 'windows',
  })
  expect(syncResponse.status).toBe(200)
  await expect(syncResponse.json()).resolves.toEqual({ ok: true })
  expect(updated).toMatchObject({
    name: 'Profile Start',
    fingerprintOs: 'windows',
    status: 'running',
    inUse: true,
  })
  expect(typeof updated?.lastOpenedAt).toBe('number')
})

test('omits cookies from list responses but includes them on profile detail responses', async () => {
  const t = createConvexTest()
  const profile = await seedProfile(t, {
    name: 'Profile Cookies',
    cookiesJson: '[{"name":"sessionid","value":"cookie-1","domain":".instagram.com","path":"/"}]',
  })
  stubEnv({ INTERNAL_API_KEY: 'secret-token' })

  const listResponse = await t.fetch('/api/profiles', {
    method: 'GET',
    headers: { authorization: 'Bearer secret-token' },
  })
  const listBody = await listResponse.json()

  expect(listResponse.status).toBe(200)
  expect(listBody[0]).not.toHaveProperty('cookiesJson')

  const detailResponse = await t.fetch(`/api/profiles/by-id?profileId=${encodeURIComponent(String(profile!._id))}`, {
    method: 'GET',
    headers: { authorization: 'Bearer secret-token' },
  })
  const detailBody = await detailResponse.json()

  expect(detailResponse.status).toBe(200)
  expect(detailBody).toMatchObject({
    id: profile!._id,
    cookiesJson: '[{"name":"sessionid","value":"cookie-1","domain":".instagram.com","path":"/"}]',
  })
})

test('returns a route-level validation error when automation start is missing an id', async () => {
  const t = createConvexTest()
  stubEnv({ INTERNAL_API_KEY: 'secret-token' })

  const response = await t.fetch('/api/automations/start', {
    method: 'POST',
    headers: {
      authorization: 'Bearer secret-token',
      'content-type': 'application/json',
    },
    body: JSON.stringify({}),
  })

  expect(response.status).toBe(400)
  await expect(response.json()).resolves.toEqual({ error: 'id is required' })
})

test('maps automation rows through the http router', async () => {
  const t = createConvexTest()
  await seedAutomation(t, { name: 'Automation B', status: 'running' })
  stubEnv({ INTERNAL_API_KEY: 'secret-token' })

  const response = await t.fetch('/api/automations?status=running', {
    method: 'GET',
    headers: { authorization: 'Bearer secret-token' },
  })
  const body = await response.json()

  expect(response.status).toBe(200)
  expect(body).toHaveLength(1)
  expect(body[0]).toMatchObject({ name: 'Automation B', status: 'running' })
})

test('serves automation routes over INTERNAL_API_KEY without a Clerk identity', async () => {
  const t = createUnauthenticatedConvexTest()
  stubEnv({ INTERNAL_API_KEY: 'secret-token' })

  const automationId = await t.run(async (ctx) =>
    await ctx.db.insert('automations', {
      name: 'Automation Internal Auth',
      description: 'automation auth bridge',
      modelIds: [],
      status: 'idle',
      isActive: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  )

  const listResponse = await t.fetch('/api/automations?status=idle', {
    method: 'GET',
    headers: { authorization: 'Bearer secret-token' },
  })
  const byIdResponse = await t.fetch(
    `/api/automations/by-id?automationId=${encodeURIComponent(String(automationId))}`,
    {
      method: 'GET',
      headers: { authorization: 'Bearer secret-token' },
    },
  )
  const startResponse = await t.fetch('/api/automations/start', {
    method: 'POST',
    headers: {
      authorization: 'Bearer secret-token',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ id: automationId }),
  })
  const updateStatusResponse = await t.fetch('/api/automations/update-status', {
    method: 'POST',
    headers: {
      authorization: 'Bearer secret-token',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ id: automationId, status: 'running' }),
  })

  expect(listResponse.status).toBe(200)
  await expect(listResponse.json()).resolves.toMatchObject([
    { _id: automationId, name: 'Automation Internal Auth', status: 'idle' },
  ])
  expect(byIdResponse.status).toBe(200)
  await expect(byIdResponse.json()).resolves.toMatchObject({
    _id: automationId,
    name: 'Automation Internal Auth',
    status: 'idle',
  })
  expect(startResponse.status).toBe(200)
  await expect(startResponse.json()).resolves.toMatchObject({
    _id: automationId,
    status: 'pending',
  })
  expect(updateStatusResponse.status).toBe(200)
  await expect(updateStatusResponse.json()).resolves.toMatchObject({
    _id: automationId,
    status: 'running',
  })
})
