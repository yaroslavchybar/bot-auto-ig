import { expect, test } from 'vite-plus/test'
import { api, internal } from '../_generated/api'
import { defaultRoutine, validateRoutine } from '../routinePolicy'
import { createConvexTest, seedModel } from '../../tests/convex/helpers'

test('automation interest tags persist and can be removed without restoring old topics', async () => {
  const t = createConvexTest(),
    list = await seedModel(t)
  const interests = [
    { label: 'fishing content' },
    { label: 'ecom income' },
  ]
  const automation = await t.mutation(api.automations.mutations.create, {
    name: 'Interests',
    modelIds: [list!._id],
    routine: { ...defaultRoutine, interests },
  })
  expect(automation?.routine?.interests).toEqual(interests)
  await t.mutation(api.automations.mutations.update, {
    id: automation!._id,
    routine: { ...defaultRoutine, interests: [] },
  })
  expect(
    (await t.query(internal.automations.queries.getInternal, { id: automation!._id }))?.routine?.interests,
  ).toEqual([])
})

test('routine validation bounds tags and rejects duplicate or empty labels', () => {
  for (const interests of [
    [{ label: '' }],
    [{ label: 'x'.repeat(301) }],
    [
      { label: 'Fishing' },
      { label: ' fishing ' },
    ],
    Array.from({ length: 21 }, (_, i) => ({ label: `Tag ${i}` })),
  ])
    expect(() => validateRoutine({ ...defaultRoutine, interests })).toThrow()
})
