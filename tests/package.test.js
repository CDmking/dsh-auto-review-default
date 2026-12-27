import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const read = path => readFileSync(join(root, path), 'utf8')
const manifest = JSON.parse(read('package.json'))

test('manifest is a host-only local bundle pinned to the running DSH minor', () => {
  assert.equal(manifest.name, '@cdmking/dsh-auto-review-default')
  assert.equal(manifest.private, true)
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.engines.dsh, '^0.4.0-rc.1')
  assert.equal(manifest.dsh.client, undefined)
  assert.equal(manifest.dependencies, undefined)
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.equal(manifest.exports['./locale/*.json'], './locale/*.json')
  assert.equal(manifest.exports['./package.json'], './package.json')
})

test('patch inserts one uniquely identified row that resolves to this package', () => {
  const patch = read('cordis.patch.yml')
  assert.match(patch, /^- insert:\n\s+- id: auto-review-default\n\s+name: '@cdmking\/dsh-auto-review-default'\n?$/s)
  assert.equal((patch.match(/^\s+- id: auto-review-default$/gm) ?? []).length, 1)
  assert.equal((patch.match(/^\s+name: '@cdmking\/dsh-auto-review-default'$/gm) ?? []).length, 1)
})

test('all declared runtime and display files exist and are shipped', () => {
  const shipped = ['index.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'locale/en.json', 'locale/zh.json']
  for (const file of shipped) {
    assert.equal(existsSync(join(root, file)), true, `${file} must exist`)
  }
  for (const file of shipped) {
    const covered = manifest.files.some(pattern => {
      if (pattern === file) return true
      if (pattern.endsWith('/*.json')) {
        return file.startsWith(pattern.slice(0, -'*.json'.length)) && file.endsWith('.json')
      }
      return false
    })
    assert.equal(covered, true, `${file} must be covered by files[]`)
  }
  assert.equal(typeof manifest.exports['.'], 'string')
  assert.equal(existsSync(join(root, manifest.exports['.'])), true)
  assert.equal(existsSync(join(root, manifest.exports['./icon'])), true)
})

test('declares the MIT license and ships its standard text', () => {
  assert.equal(manifest.license, 'MIT')
  assert.equal(manifest.files.includes('LICENSE'), true)
  const license = read('LICENSE').replaceAll('\r\n', '\n')
  assert.match(license, /^MIT License\n\nCopyright \(c\) 2026 Zi Jiaxu\n/)
  assert.match(license, /Permission is hereby granted, free of charge/)
  assert.match(license, /THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND/)
  assert.match(read('README.md'), /MIT License/)
})

test('English and Chinese metadata are plain, localized, and content-complete', () => {
  for (const locale of ['en', 'zh']) {
    const document = JSON.parse(read(`locale/${locale}.json`))
    assert.equal(typeof document.meta.title, 'string')
    assert.equal(typeof document.meta.description, 'string')
    assert.ok(document.meta.title.length > 4)
    assert.ok(document.meta.description.length > 40)
    assert.doesNotMatch(document.meta.title, /[<>]|https?:\/\//)
    assert.doesNotMatch(document.meta.description, /[<>]|https?:\/\//)
    assert.equal(document.meta.detail, undefined, 'README is the detail fallback, with no feature image')
  }
  const en = JSON.parse(read('locale/en.json'))
  const zh = JSON.parse(read('locale/zh.json'))
  assert.equal(en.meta.title, 'Auto review for new sessions')
  assert.equal(zh.meta.title, '新会话默认自动审查')
  assert.notEqual(en.meta.description, zh.meta.description)
})

test('README explains prerequisites, scope, failure behavior, and review risks', () => {
  const readme = read('README.md').replaceAll('**', '')
  for (const phrase of [
    '@deepseek-ai/dsh-experimental-auto-review',
    'auto-review-default',
    '自动审查不是文件沙箱',
    '手动切换',
    '官方自动审查集成不可用',
    '风险确认',
    'run_code',
    '保持启用',
    '拒绝恢复该会话',
  ]) {
    assert.match(readme, new RegExp(phrase))
  }
})

test('icon is a self-contained original 36-unit SVG within the display limit', () => {
  const iconPath = join(root, 'icon.svg')
  const icon = readFileSync(iconPath, 'utf8')
  assert.match(icon, /<svg[^>]*width="36"[^>]*height="36"[^>]*viewBox="0 0 36 36"/)
  assert.ok(statSync(iconPath).size <= 256 * 1024)
  assert.doesNotMatch(icon, /<(style|script|image|foreignObject)\b|on[a-z]+\s*=/i)
  assert.doesNotMatch(icon, /(?:href|src)\s*=|url\(\s*['"]?https?:|file:/i)
  assert.equal((icon.match(/https?:\/\//g) ?? []).length, 1, 'the XML namespace is the only URL')
  assert.match(icon, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
  assert.match(icon, /stroke="url\(#ard-stroke\)"/)
  assert.match(icon, /fill="url\(#ard-badge\)"/)
  assert.match(icon, /stroke="#FFFFFF"/)
})
