import { expect, test } from 'vite-plus/test'
import { api, internal } from '../_generated/api'
import { defaultRoutine } from '../routinePolicy'
import { createConvexTest, seedModel } from '../../tests/convex/helpers'

test('AI settings save per automation and reset without affecting another automation', async () => {
  const t = createConvexTest(),
    first = await seedModel(t),
    second = await seedModel(t, 'Second model')
  const ai = { interestMatch: { model: 'liquid/d1-ultra', prompt: 'Only fishing activities.' } }
  const a = await t.mutation(api.automations.mutations.create, {
    name: 'First',
    modelIds: [first!._id],
    routine: { ...defaultRoutine, ai },
  })
  const b = await t.mutation(api.automations.mutations.create, {
    name: 'Second',
    modelIds: [second!._id],
    routine: defaultRoutine,
  })
  expect(a?.routine?.ai).toEqual(ai)
  expect(b?.routine?.ai).toBeUndefined()
  await t.mutation(api.automations.mutations.update, {
    id: a!._id,
    routine: { ...defaultRoutine, ai: {} },
  })
  expect((await t.query(internal.automations.queries.getInternal, { id: a!._id }))?.routine?.ai).toEqual({})
})
