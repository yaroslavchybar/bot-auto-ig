import { test, expect } from 'bun:test'
import { createServer } from 'node:http'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createDecipheriv, createHmac } from 'node:crypto'
import WebSocket from 'ws'
import { Database } from 'bun:sqlite'
import { nativeFixture } from './native-fixture.testing.js'
import { setupModelInSession } from '../ig-accounts/profile-setup.js'
import { postModelUpdateInSession } from '../ig-accounts/warmup.js'
import type { Page } from 'playwright-core'

const credentialKey = 'aa'.repeat(32)

for (const kind of ['setup', 'post', 'setup retry'] as const) {
  test(`cancellation during ${kind} preparation clears unused pending work before acknowledgement`, async () => {
    const usernames = ['new', 'other']
    const native = await fixture(usernames)
    const previousUrl = process.env.RUNTIME_URL, previousKey = process.env.INTERNAL_API_KEY
    process.env.RUNTIME_URL = native.url
    process.env.INTERNAL_API_KEY = 'fixture-key'
    let release = () => {}
    let owner: Awaited<ReturnType<typeof lease>> | undefined
    try {
      await native.post('/api/ig-accounts/import', { text: 'old:password:JBSWY3DPEHPK3PXP' })
      Object.assign(native.accounts[0], { profileId: 'p', status: 'assigned', browserLoggedInAt: Date.now() - 5 * 86_400_000 })
      native.states = [{ profileId: 'p', modelId: 'model', startedAt: Date.now() - 5 * 86_400_000,
        avatarDone: true, postSourceIds: [], postDates: [], postTarget: 9 }]
      if (kind === 'post') {
        const root = path.join(native.root, 'data/model-content/model')
        await fs.mkdir(path.join(root, 'posts/photo/variants'), { recursive: true })
        await fs.writeFile(path.join(root, 'posts/photo/variants/one.jpg'), 'fixture')
        await fs.writeFile(path.join(root, 'manifest.json'), JSON.stringify([{ id: 'photo', name: 'source.jpg',
          kind: 'posts', variants: ['one.jpg'], assigned: {}, createdAt: 1 }]))
      }
      if (kind === 'setup retry') owner = await lease(native, '/accounts/setup-lease', { profileId: 'p', automationId: 'automation' })
      const blocked = native.blockPendingSave()
      release = blocked.release
      const controller = new AbortController()
      let pageReads = 0, resolved = false
      const page = new Proxy({}, { get() { pageReads++; throw new Error('No browser action may start') } }) as Page
      let result: Promise<unknown>
      if (owner) {
        // Retry uses the same profile index; replace its rejected fixture candidate.
        usernames.shift()
        result = owner.next().then(value => { resolved = true; return value })
        owner.socket.send(JSON.stringify({ result: 'unavailable' }))
      } else {
        const run = kind === 'post' ? postModelUpdateInSession : setupModelInSession
        result = run('p', kind === 'post' ? 'model' : 'automation', page, () => {}, () => false, controller.signal)
          .then(value => { resolved = true; return value })
      }
      await blocked.started
      expect(native.states[0].pending).toBeDefined()
      if (owner) expect(native.states[0].targetUsername).toBe('other')
      if (owner) owner.socket.send(JSON.stringify({ cancel: true }))
      else controller.abort(new Error('Stopped before ready'))
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(resolved).toBe(false)
      release()
      if (owner) expect(await result).toMatchObject({ saved: true })
      else expect(await result).toBe(false)
      expect(pageReads).toBe(0)
      expect(native.states[0].pending).toBeUndefined()
      expect(native.states[0].error).not.toContain('needs review')
      const retry = await lease(native, kind === 'post' ? '/accounts/post-lease' : '/accounts/setup-lease',
        kind === 'post' ? { profileId: 'p', modelId: 'model' } : { profileId: 'p', automationId: 'automation' })
      try {
        expect(retry.ready.error).toBeUndefined()
        expect(retry.ready[kind === 'post' ? 'content' : 'task']).toBeTruthy()
        const acknowledged = retry.next()
        retry.socket.send(JSON.stringify({ cancel: true }))
        expect(await acknowledged).toMatchObject({ saved: true })
      } finally { retry.socket.terminate() }
    } finally {
      release()
      owner?.socket.terminate()
      if (previousUrl === undefined) delete process.env.RUNTIME_URL
      else process.env.RUNTIME_URL = previousUrl
      if (previousKey === undefined) delete process.env.INTERNAL_API_KEY
      else process.env.INTERNAL_API_KEY = previousKey
      await native.stop()
    }
  }, 15_000)
}

for (const outcome of ['applied', 'uncertain', 'disconnect', 'cancelled failed', 'cancelled unavailable', 'cancelled applied']) {
  test(`Rust browser setup lease preserves account ownership and pending state: ${outcome}`, async () => {
    const cancelled = outcome.startsWith('cancelled ')
    const terminal = cancelled ? outcome.slice('cancelled '.length) : outcome
    const native = await fixture()
    try {
      await native.post('/api/ig-accounts/import', { text: 'old:password:JBSWY3DPEHPK3PXP' })
      Object.assign(native.accounts[0], {
        profileId: 'p',
        status: 'assigned',
        browserLoggedInAt: Date.now() - 5 * 86_400_000,
      })
      native.states = [
        {
          profileId: 'p',
          modelId: 'model',
          startedAt: Date.now() - 5 * 86_400_000,
          postSourceIds: [],
          postDates: [],
        },
      ]
      const owner = await lease(native, '/accounts/setup-lease', {
        profileId: 'p',
        automationId: 'automation',
      })
      expect(owner.ready.task).toMatchObject({
        kind: 'username',
        value: 'new',
        currentUsername: 'old',
      })
      expect(native.states[0].pending.kind).toBe('username')
      const busy = await lease(native, '/accounts/setup-lease', {
        profileId: 'p',
        automationId: 'automation',
      })
      expect(busy.ready.error).toContain('busy')
      busy.socket.terminate()
      if (outcome === 'disconnect') owner.socket.terminate()
      else {
        const acknowledgement = owner.next()
        owner.socket.send(JSON.stringify({ result: terminal, ...(cancelled ? { cancelled: true } : {}) }))
        expect((await acknowledgement).saved).toBe(true)
        owner.socket.terminate()
      }
      await new Promise((resolve) => setTimeout(resolve, 30))
      if (terminal === 'applied') {
        expect(native.states[0].usernameDone).toBe(true)
        expect(native.states[0].pending).toBeUndefined()
        const credentials = await (
          await fetch(native.publicUrl + '/api/ig-accounts/credentials/a0')
        ).json()
        expect(credentials.username).toBe('new')
        expect(native.profile!.name).toBe('Old')
        expect(native.profile!.inUse).toBe(true)
      } else if (terminal === 'failed' || terminal === 'unavailable') {
        expect(native.states[0].pending).toBeUndefined()
        expect(native.states[0].usernameDone).not.toBe(true)
        expect(native.states[0].error).not.toContain('needs review')
      } else {
        expect(native.states[0].pending.kind).toBe('username')
        const retry = await lease(native, '/accounts/setup-lease', {
          profileId: 'p',
          automationId: 'automation',
        })
        expect(retry.ready.task).toBeNull()
        retry.socket.terminate()
      }
      expect(native.calls.some((call) => call.includes('/api/mobile'))).toBe(false)
      expect(native.calls.some((call) => call.includes('update-by-name'))).toBe(false)
    } finally {
      await native.stop()
    }
  }, 15_000)
}

async function fixture(usernames = ['new', 'other']) {
  let profile: Record<string, unknown> | null = {
    id: 'p',
    name: 'Old',
    status: 'running',
    inUse: true,
    cookiesJson: '[]',
    modelId: 'model',
    igLoggedIn: true,
    proxy: 'work.test:80',
  }
  const accounts: Array<Record<string, unknown>> = []
  let states: Array<Record<string, any>> = []
  let failFinalize = false
  let failPostSave = false
  let pendingSave: { entered: () => void; wait: Promise<void> } | undefined
  let calls: string[] = []
  const convex = createServer(async (req, res) => {
    expect(req.headers.authorization).toBe('Bearer fixture-key')
    const route = new URL(req.url!, 'http://local').pathname
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}')
    res.setHeader('Content-Type', 'application/json')
    const reply = (value: unknown) => res.end(JSON.stringify(value))
    calls.push(route + ':' + (body.operation || req.method))
    if (route === '/api/models') return reply([{ id: 'model', usernames }])
    if (route === '/api/automations/by-id')
      return reply({ isActive: true, routine: {}, modelIds: ['model'] })
    if (route === '/api/routines/ready') return reply(true)
    if (route === '/api/profiles/by-id' || route === '/api/profiles/by-name') return reply(profile)
    if (route === '/api/profiles' && req.method === 'GET') return reply(profile ? [profile] : [])
    if (route === '/api/profiles/sync-status') {
      profile = { ...profile!, status: body.status, inUse: body.inUse }
      return reply({ ok: true })
    }
    if (route === '/api/profiles/update-by-name') {
      profile = { ...profile!, ...body, pendingRenameFrom: body.oldName }
      return reply(profile)
    }
    if (route === '/api/profiles/finish-rename') {
      delete profile!.pendingRenameFrom
      return reply({ ok: true })
    }
    if (route === '/api/profiles/begin-delete') {
      profile = { ...profile!, status: 'deleting' }
      return reply(profile)
    }
    if (route === '/api/profiles/finish-delete') {
      if (failFinalize) {
        failFinalize = false
        res.statusCode = 500
        return reply({ error: 'offline' })
      }
      profile = null
      return reply({ ok: true })
    }
    if (route === '/api/ig-accounts-store') {
      switch (body.operation) {
        case 'import': {
          let imported = 0
          for (const row of body.rows)
            if (!accounts.some((existing) => existing.usernameHash === row.usernameHash)) {
              accounts.push({
                ...row,
                _id: 'a' + accounts.length,
                createdAt: 1,
                status: 'available',
              })
              imported++
            }
          return reply({ imported })
        }
        case 'page':
        case 'available':
          return reply({ page: accounts.slice(0, body.count), continueCursor: '', isDone: true })
        case 'byId':
          return reply(accounts.find((a) => a._id === body.id) || null)
        case 'byProfile':
          return reply(accounts.find((a) => a.profileId === body.profileId) || null)
        case 'setUsername':
          Object.assign(
            accounts.find((a) => a._id === body.id)!,
            { ciphertext: body.ciphertext, usernameHash: body.usernameHash },
          )
          return reply({ ok: true })
        case 'availableCount':
          return reply({ available: accounts.length })
        case 'modelSetupByProfile':
          return reply(states.find(s => s.profileId === body.profileId) ?? null)
        case 'modelSetupList':
          return reply(states)
        case 'modelSetupPatch': {
          const state = states.find((s) => s.profileId === body.profileId)!
          if (body.patch.postSourceIds && failPostSave) {
            failPostSave = false
            res.statusCode = 500
            return reply({ error: 'offline' })
          }
          Object.assign(state, body.patch)
          for (const key of body.clear) delete state[key]
          if (body.patch.pending && pendingSave) {
            const blocked = pendingSave
            pendingSave = undefined
            blocked.entered()
            await blocked.wait
          }
          return reply({ ok: true })
        }
        case 'modelSetupReconcile': {
          const state = states.find((s) => s.profileId === body.profileId)!
          if (body.resolution === 'completed') {
            state.postSourceIds.push(state.pending.sourceId)
            state.postDates.push(state.pending.date)
          }
          delete state.pending
          delete state.error
          return reply({ ok: true })
        }
      }
    }
    res.statusCode = 404
    reply({ error: 'Unknown fixture request' })
  })
  await new Promise<void>((resolve) => convex.listen(0, '127.0.0.1', resolve))
  const native = await nativeFixture({
    CONVEX_URL: 'http://127.0.0.1:' + (convex.address() as { port: number }).port,
    IG_CREDENTIALS_KEY: credentialKey,
    OPENROUTER_API_KEY: '',
  })
  const post = (route: string, body: unknown = {}) =>
    fetch(native.publicUrl + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const internal = (route: string) =>
    fetch(native.url + route, { method: 'POST', headers: native.headers, body: '{}' })
  return {
    ...native,
    post,
    internal,
    accounts,
    calls,
    blockPendingSave() {
      let entered!: () => void, release!: () => void
      const started = new Promise<void>(resolve => { entered = resolve })
      const wait = new Promise<void>(resolve => { release = resolve })
      pendingSave = { entered, wait }
      return { started, release }
    },
    get profile() {
      return profile
    },
    set profile(value) {
      profile = value
    },
    get states() {
      return states
    },
    set states(value) {
      states = value
    },
    failFinalize() {
      failFinalize = true
    },
    failPostSave() {
      failPostSave = true
    },
    stop: async () => {
      await native.stop()
      await new Promise<void>((resolve) => convex.close(() => resolve()))
    },
  }
}

async function lease(native: Awaited<ReturnType<typeof fixture>>, route: string, args: object) {
  const socket = new WebSocket(native.url.replace(/^http/, 'ws') + route, {
    headers: native.headers,
  })
  const next = () =>
    new Promise<any>((resolve, reject) => {
      const message = (data: WebSocket.RawData) => {
        cleanup()
        resolve(JSON.parse(data.toString()))
      }
      const closed = () => {
        cleanup()
        reject(new Error('Socket closed before reply'))
      }
      const cleanup = () => {
        clearTimeout(timer)
        socket.off('message', message)
        socket.off('close', closed)
        socket.off('error', closed)
      }
      const timer = setTimeout(closed, 5000)
      socket.once('message', message)
      socket.once('close', closed)
      socket.once('error', closed)
    })
  const response = next()
  socket.once('open', () => socket.send(JSON.stringify(args)))
  const ready = await response
  return { socket, ready, next }
}

test('native profile reads retain editable cookies only on details and strip internal secrets', async () => {
  const native = await fixture()
  try {
    Object.assign(native.profile!, { cookiesJson: 'editable', instagramSessionId: 'private', login: 'private', testIp: 'private' })
    const rows = await (await fetch(native.publicUrl + '/api/profiles/')).json()
    expect(rows).toHaveLength(1)
    expect(rows[0].cookiesJson).toBeUndefined()
    const detail = await (await fetch(native.publicUrl + '/api/profiles/by-id?id=p')).json()
    expect(detail.cookiesJson).toBe('editable')
    for (const row of [rows[0], detail]) for (const key of ['instagramSessionId', 'login', 'testIp']) expect(row[key]).toBeUndefined()
    expect((await fetch(native.publicUrl + '/api/profiles/by-id')).status).toBe(400)
  } finally { await native.stop() }
}, 15_000)

test('Rust owns profile locks, rename, restart cleanup and reconciliation without Bun routes', async () => {
  const native = await fixture()
  try {
    const old = path.join(native.root, 'data/profiles/Old')
    await fs.mkdir(old, { recursive: true })
    await fs.writeFile(path.join(old, 'cookies'), 'preserve')
    const owner = await lease(native, '/profiles/lease', { profileName: 'Old' })
    expect(owner.ready.ready).toBe(true)
    // The same SQLite protocol remains exclusive across Rust and Bun processes.
    const db = new Database(path.join(native.root, 'data/profile-locks/old.sqlite'))
    expect(() => db.exec('BEGIN IMMEDIATE')).toThrow()
    db.close()
    expect((await native.internal('/profiles/reconcile')).status).toBe(200)
    expect(native.profile!.inUse).toBe(true)
    const renamedWhileOpen = await fetch(native.publicUrl + '/api/profiles/Old', {
      method: 'PUT',
      body: JSON.stringify({ name: 'New' }),
    })
    expect(renamedWhileOpen.status).toBe(409)
    const released = owner.next()
    owner.socket.send(JSON.stringify({ release: true }))
    expect((await released).released).toBe(true)
    owner.socket.close()
    expect(native.profile!.status).toBe('idle')
    let response: Response
    for (let tries = 0; ; tries++) {
      response = await fetch(native.publicUrl + '/api/profiles/Old', {
        method: 'PUT',
        body: JSON.stringify({ name: 'New' }),
      })
      if (response.ok || tries >= 20) break
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(response!.status).toBe(200)
    expect(await fs.readFile(path.join(native.root, 'data/profiles/New/cookies'), 'utf8')).toBe(
      'preserve',
    )
    expect(native.profile!.pendingRenameFrom).toBeUndefined()
    expect(await (await native.internal('/profiles/reconcile')).json()).toEqual({
      cleared: 0,
      errors: [],
    })
    native.failFinalize()
    expect((await fetch(native.publicUrl + '/api/profiles/New', { method: 'DELETE' })).status).toBe(
      503,
    )
    expect(native.profile!.status).toBe('deleting')
    expect(await fs.exists(path.join(native.root, 'data/profiles/New'))).toBe(false)
    const pending = await lease(native, '/profiles/lease', { profileName: 'New' })
    expect(pending.ready.error).toContain('maintenance')
    pending.socket.terminate()
    expect((await native.internal('/profiles/maintenance')).status).toBe(200)
    expect(native.profile).toBeNull()
    expect((await fetch(native.publicUrl + '/api/profiles/by-id?id=p')).status).toBe(404)
    expect(
      (await fetch(native.publicUrl + '/api/profiles/..%2Fescape', { method: 'DELETE' })).status,
    ).toBe(400)
  } finally {
    await native.stop()
  }
}, 20_000)

test('Rust imports existing credential format, hides secrets, and isolates unreadable rows', async () => {
  const native = await fixture()
  try {
    const raw = 'Example.User:password:with:colons:JBSWY3DPEHPK3PXP'
    expect(await (await native.post('/api/ig-accounts/import', { text: raw })).json()).toEqual({
      imported: 1,
      skipped: 0,
    })
    expect(
      await (
        await native.post('/api/ig-accounts/import', {
          text: raw.toLowerCase().replace('jbswy3dpehpk3pxp', 'JBSWY3DPEHPK3PXP'),
        })
      ).json(),
    ).toEqual({ imported: 0, skipped: 1 })
    const encrypted = native.accounts[0] as { ciphertext: string; usernameHash: string }
    expect(JSON.stringify(encrypted)).not.toContain('password:with:colons')
    const lookup = createHmac('sha256', Buffer.from(credentialKey, 'hex'))
      .update('ig-username-lookup-v1')
      .digest()
    expect(encrypted.usernameHash).toBe(
      createHmac('sha256', lookup).update('example.user').digest('hex'),
    )
    const [, iv, tag, ciphertext] = encrypted.ciphertext.split('.')
    const cipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(credentialKey, 'hex'),
      Buffer.from(iv, 'base64url'),
    )
    cipher.setAAD(Buffer.from(encrypted.usernameHash, 'hex'))
    cipher.setAuthTag(Buffer.from(tag, 'base64url'))
    expect(
      JSON.parse(
        Buffer.concat([
          cipher.update(Buffer.from(ciphertext, 'base64url')),
          cipher.final(),
        ]).toString(),
      ).username,
    ).toBe('Example.User')
    native.accounts.unshift({
      _id: 'broken',
      ciphertext: 'v1.invalid',
      usernameHash: 'b'.repeat(64),
      createdAt: 1,
      status: 'available',
    })
    const { page: listing } = (await (await fetch(native.publicUrl + '/api/ig-accounts/page')).json()) as { page: Array<Record<string, unknown>> }
    expect(listing.map((a) => a.status)).toEqual(['invalid', 'available'])
    expect(JSON.stringify(listing)).not.toContain('password')
    const page = (await (
      await fetch(native.publicUrl + '/api/ig-accounts/page?search=example')
    ).json()) as { page: Array<Record<string, unknown>> }
    expect(page.page.map((a) => a.username)).toEqual(['Example.User'])
    expect((await native.post('/api/ig-accounts/import', { text: 'invalid' })).status).toBe(400)
    expect(
      (await native.post('/api/ig-accounts/create-batch', { modelId: 'model', count: 101 })).status,
    ).toBe(400)
  } finally {
    await native.stop()
  }
}, 15_000)

test('posting continues after Outreach unlocks, once daily until the configured target', async () => {
  const native = await fixture()
  try {
    native.states = [
      {
        profileId: 'p',
        modelId: 'model',
        startedAt: Date.now() - 12 * 86_400_000,
        avatarDone: true,
        postSourceIds: ['first', 'second'],
        postDates: ['2026-09-01', '2026-09-02'],
        postTarget: 4,
      },
    ]
    const root = path.join(native.root, 'data/model-content/model')
    const manifest = []
    for (const id of ['third', 'fourth', 'fifth']) {
      await fs.mkdir(path.join(root, 'posts', id, 'variants'), { recursive: true })
      await fs.writeFile(path.join(root, 'posts', id, 'variants/one.jpg'), 'fixture')
      manifest.push({
        id,
        name: id + '.jpg',
        kind: 'posts',
        variants: ['one.jpg'],
        assigned: {},
        createdAt: 1,
      })
    }
    await fs.writeFile(path.join(root, 'manifest.json'), JSON.stringify(manifest))
    const publish = async () => {
      const owner = await lease(native, '/accounts/post-lease', {
        profileId: 'p',
        modelId: 'model',
      })
      expect(owner.ready.content).not.toBeNull()
      const reply = owner.next()
      owner.socket.send(JSON.stringify({ result: 'shared' }))
      expect((await reply).saved).toBe(true)
      owner.socket.terminate()
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const noPost = async () => {
      const owner = await lease(native, '/accounts/post-lease', {
        profileId: 'p',
        modelId: 'model',
      })
      expect(owner.ready.content).toBeNull()
      owner.socket.terminate()
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    await publish()
    expect(native.states[0].postSourceIds).toHaveLength(3)
    expect(native.states[0].outreachReadyMarked).toBe(true)
    await noPost() // Already posted on this Kyiv date.
    native.states[0].postDates[2] = '2026-09-03'
    await publish()
    expect(native.states[0].postSourceIds).toHaveLength(4)
    expect(native.states[0].outreachReadyMarked).toBe(true)
    native.states[0].postDates[3] = '2026-09-04'
    await noPost() // Target reached even though another source is available.
  } finally {
    await native.stop()
  }
}, 15_000)

for (const outcome of ['shared', 'uncertain', 'disconnect', 'save failure', 'failed']) {
  test(`Rust post lease preserves duplicate protection: ${outcome}`, async () => {
    const native = await fixture()
    try {
      native.states = [
        {
          profileId: 'p',
          modelId: 'model',
          startedAt: Date.now() - 5 * 86_400_000,
          avatarDone: true,
          postSourceIds: [],
          postDates: [],
          postTarget: 9,
        },
      ]
      const root = path.join(native.root, 'data/model-content/model')
      await fs.mkdir(path.join(root, 'posts/photo/variants'), { recursive: true })
      await fs.writeFile(path.join(root, 'posts/photo/variants/one.jpg'), 'fixture')
      await fs.writeFile(
        path.join(root, 'manifest.json'),
        JSON.stringify([
          {
            id: 'photo',
            name: 'source.jpg',
            kind: 'posts',
            variants: ['one.jpg'],
            assigned: {},
            createdAt: 1,
          },
        ]),
      )
      const owner = await lease(native, '/accounts/post-lease', {
        profileId: 'p',
        modelId: 'model',
      })
      expect(owner.ready.error).toBeUndefined()
      expect(owner.ready.content.sourceId).toBe('photo')
      expect(native.states[0].pending.kind).toBe('post')
      expect(
        (await native.post('/api/ig-accounts/warmup/p/reconcile', { resolution: 'completed' }))
          .status,
      ).toBe(409)
      if (outcome === 'disconnect') {
        owner.socket.terminate()
        await new Promise((resolve) => setTimeout(resolve, 50))
      } else {
        if (outcome === 'save failure') native.failPostSave()
        const reply = owner.next()
        owner.socket.send(
          JSON.stringify({ result: outcome === 'save failure' ? 'shared' : outcome }),
        )
        const result = await reply
        if (outcome === 'save failure') expect(result.error).toBeDefined()
        else expect(result.saved).toBe(true)
        owner.socket.terminate()
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
      if (outcome === 'shared') {
        expect(native.states[0].pending).toBeUndefined()
        expect(native.states[0].postSourceIds).toEqual(['photo'])
        expect(native.states[0].outreachReadyMarked).toBeUndefined()
        const next = await lease(native, '/accounts/post-lease', {
          profileId: 'p',
          modelId: 'model',
        })
        expect(next.ready.content).toBeNull()
        next.socket.terminate()
      } else if (outcome === 'failed') {
        expect(native.states[0].pending).toBeUndefined()
        expect(native.states[0].postSourceIds).toEqual([])
      } else {
        expect(native.states[0].pending.sourceId).toBe('photo')
        expect(native.states[0].postSourceIds).toEqual([])
        const next = await lease(native, '/accounts/post-lease', {
          profileId: 'p',
          modelId: 'model',
        })
        expect(next.ready.content).toBeNull()
        next.socket.terminate()
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(
          (await native.post('/api/ig-accounts/warmup/p/reconcile', { resolution: 'completed' }))
            .status,
        ).toBe(200)
        expect(native.states[0].postSourceIds).toEqual(['photo'])
      }
    } finally {
      await native.stop()
    }
  }, 15_000)
}
