import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { parser as go } from '@lezer/go'
import { parser as rust } from '@lezer/rust'
import { parseSync } from 'oxc-parser'
import { parse } from 'parse5'
import { Input } from 'postcss'
import tokenize from 'postcss/lib/tokenize'

function hasExternalLink(text) {
  for (const [link] of text.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
    const url = URL.parse(link.replace(/[.,;:!?)}\]]+$/, ''))
    if (url && /\.[a-z]{2,}$/i.test(url.hostname) && !/\.(local|localhost)$/i.test(url.hostname))
      return true
  }
  return false
}

const hashFiles = /(?:\.(?:sh|ya?ml|toml|conf|vrl|caddy|gitignore|dockerignore)|\bDockerfile)$/
const codeFiles = /\.(?:[cm]?[jt]sx?|css|html|rs|go|jsonc?)$/

export function commentViolations(file, source) {
  const lines = []
  function check(value, offset) {
    if (!hasExternalLink(value)) lines.push(source.slice(0, offset).split('\n').length)
  }

  function script(code, offset = 0) {
    const result = parseSync(/\.(html|jsonc?)$/.test(file) ? 'inline.js' : file, code)
    if (result.errors.length) throw new Error(file + ' - ' + result.errors[0].message)
    for (const comment of result.comments) check(comment.value, offset + comment.start)
  }

  function style(css, offset = 0) {
    const tokens = tokenize(new Input(css))
    while (!tokens.endOfFile()) {
      const [kind, text, start] = tokens.nextToken()
      if (kind === 'comment') check(text.slice(2, -2), offset + start)
    }
  }

  function html(node) {
    const loc = node.sourceCodeLocation
    if (node.nodeName === '#comment') check(node.data, loc.startOffset)
    if (node.tagName === 'script' || node.tagName === 'style') {
      const start = loc.startTag.endOffset
      const body = source.slice(start, loc.endTag?.startOffset ?? loc.endOffset)
      if (node.tagName === 'style') style(body, start)
      else if (
        !node.attrs.some(({ name, value }) => name === 'type' && /json|importmap/.test(value))
      )
        script(body, start)
    }
    for (const child of node.childNodes ?? []) html(child)
    if (node.content) html(node.content)
  }

  if (file.endsWith('.css')) style(source)
  else if (file.endsWith('.html')) html(parse(source, { sourceCodeLocationInfo: true }))
  else if (/\.(rs|go)$/.test(file)) {
    const parser = file.endsWith('.rs') ? rust : go
    parser.parse(source).iterate({
      enter({ name, from, to }) {
        if (name.endsWith('Comment')) check(source.slice(from, to), from)
      },
    })
  } else if (hashFiles.test(file)) {
    for (const match of source.matchAll(/^[ \t]*#.*$/gm)) {
      if (match.index === 0 && file.endsWith('.sh') && match[0].startsWith('#!')) continue
      if (match.index === 0 && file.endsWith('Dockerfile') && match[0].startsWith('# syntax='))
        continue
      check(match[0], match.index)
    }
  } else if (/\.jsonc?$/.test(file)) script('(' + source + '\n)', -1)
  else script(source)
  return lines
}

if (import.meta.main) {
  const files = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8' },
  )
  for (const file of files.split('\0')) {
    if (!codeFiles.test(file) && !hashFiles.test(file)) continue
    if (file.startsWith('convex/_generated/') || !existsSync(file)) continue
    for (const line of commentViolations(file, readFileSync(file, 'utf8'))) {
      console.error(file + ':' + line + ' Remove this comment or link to the external issue.')
      process.exitCode = 1
    }
  }
}
