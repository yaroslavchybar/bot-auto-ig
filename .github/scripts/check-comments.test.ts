import { expect, test } from 'bun:test'
import { commentViolations } from './check-comments.mjs'

test('each comment needs its own external link', () => {
  const code = [
    '// https://github.com/nodejs/node/issues/123',
    '// unrelated explanation',
    '/** missing link */',
    '/* upstream issue\n * https://bugs.webkit.org/show_bug.cgi?id=123 */',
    'const view = <div>{/* todo */}</div>;',
    'const value = 1; // http://localhost:3000/issues/1',
    '// https://',
  ].join('\n')
  expect(commentViolations('example.tsx', code)).toEqual([2, 3, 6, 7, 8])
})

test('comment syntax in strings and regular expressions is data', () => {
  const code = "const url = 'https://example.com'; const glob = 'src/**/a'; const pattern = /[//]/;"
  expect(commentViolations('example.js', code)).toEqual([])
  expect(
    commentViolations('example.css', 'a { content: "/* */"; color: /* todo */ red; }'),
  ).toEqual([1])
})

test('HTML, inline JavaScript and inline CSS use the same rule', () => {
  const html = '<!-- todo -->\n<script>\n// todo\n</script>\n<style>/* todo */</style>'
  expect(commentViolations('index.html', html)).toEqual([1, 3, 5])
})

test('native code allows raw strings and checks line and block comments', () => {
  const rust = '/// todo\nfn f() { let s = r#"// text"#; /* todo */ }'
  const go = 'package main\nvar s = `/* text */` // todo\n/* https://go.dev/issue/123 */'
  expect(commentViolations('example.rs', rust)).toEqual([1, 2])
  expect(commentViolations('main.go', go)).toEqual([2])
})

test('configuration comments are checked and interpreter directives are preserved', () => {
  expect(commentViolations('tsconfig.json', '{\n/* todo */ "include": ["src/**"]\n}')).toEqual([2])
  expect(commentViolations('deploy.sh', '#!/bin/sh\n# todo\necho "# text"')).toEqual([2])
  expect(commentViolations('server/Dockerfile', '# syntax=docker/dockerfile:1.7\n# todo')).toEqual([
    2,
  ])
  expect(commentViolations('deploy.yml', 'name: deploy\n  # todo')).toEqual([2])
})
