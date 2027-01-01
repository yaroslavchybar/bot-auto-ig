type Box = { x: number; y: number; width: number; height: number }
export type GridTile = { href: string; box: Box }
export function gridRow(
  tiles: readonly GridTile[],
  viewport: { width: number; height: number },
): GridTile[] {
  const visible = tiles
    .filter(({ box }) => {
      const width = Math.min(viewport.width, box.x + box.width) - Math.max(0, box.x)
      const height = Math.min(viewport.height, box.y + box.height) - Math.max(0, box.y)
      return (
        box.width > 0 &&
        box.height > 0 &&
        width >= box.width * 0.9 &&
        height >= Math.min(box.height * 0.8, viewport.height * 0.8)
      )
    })
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
  if (!visible.length) return []
  const top = visible[0]!.box.y
  return visible.filter((tile) => Math.abs(tile.box.y - top) < 4).slice(0, 4)
}