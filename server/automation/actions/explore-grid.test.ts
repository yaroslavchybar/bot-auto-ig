import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gridRow, type GridTile } from './post-grid.js'

const tile = (number: number, x: number, y: number, width = 280, height = 374): GridTile => ({
  href: `/p/post_${number}/`,
  box: { x, y, width, height },
})
const row = [tile(1, 198, 88), tile(2, 479, 88), tile(3, 761, 88), tile(4, 1042, 88)]

test('Explore captures only one row of up to four tiles, ignoring the cut-off next row', () => {
  const all = [...row, tile(5, 198, 463), tile(6, 479, 463)]
  assert.deepEqual(gridRow(all, { width: 1440, height: 680 }), row)
  assert.deepEqual(
    gridRow(
      [
        tile(1, 10, 20, 120, 160),
        tile(2, 131, 20, 120, 160),
        tile(3, 252, 20, 120, 160),
        tile(4, 10, 181, 120, 160),
      ],
      { width: 390, height: 600 },
    ).map((item) => item.href),
    ['/p/post_1/', '/p/post_2/', '/p/post_3/'],
  )
  assert.equal(
    gridRow(
      Array.from({ length: 6 }, (_, i) => tile(i, i * 101, 10, 100, 150)),
      { width: 1000, height: 600 },
    ).length,
    4,
  )
})