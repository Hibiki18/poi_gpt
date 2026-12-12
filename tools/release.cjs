'use strict'

// Build an offline drop-in archive and compare every extracted byte against
// the deployed runtime. No changes to the real poi profile are made here.
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { deploy } = require('./deploy.cjs')
const { name, version } = require('../package.json')

const output = path.resolve(__dirname, '..', 'artifacts')
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'bsdtar'
fs.mkdirSync(output, { recursive: true })
const temp = fs.mkdtempSync(path.join(output, '.build-'))
try {
  const target = path.join(temp, 'poi', 'plugins-extra', 'node_modules')
  fs.mkdirSync(path.join(temp, 'poi'))
  deploy({ appData: temp })
  const files = fs.readdirSync(target, { recursive: true }).sort()
  for (const ext of ['tar.gz', 'zip']) {
    const archive = name + '-' + version + '.' + ext
    // poi recommends a compressed tar archive. Also provide a Windows ZIP.
    const format = ext === 'zip' ? ['-a', '-cf', archive] :
      ['-czf', archive, '--format', 'ustar', '--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'root']
    execFileSync(tar, [...format, '-C', target, name], { cwd: temp })
    const unpacked = path.join(temp, 'unpacked-' + ext)
    fs.mkdirSync(unpacked)
    execFileSync(tar, ['-xf', archive, '-C', unpacked], { cwd: temp })
    assert.deepEqual(fs.readdirSync(unpacked, { recursive: true }).sort(), files)
    for (const file of files) {
      const original = path.join(target, file)
      if (!fs.statSync(original).isFile()) continue
      assert.ok(fs.readFileSync(original).equals(fs.readFileSync(path.join(unpacked, file))), file)
    }
    execFileSync(process.execPath, [path.join(__dirname, 'check-poi.cjs'), path.join(unpacked, name)], { stdio: 'inherit' })
    const hash = createHash('sha256').update(fs.readFileSync(path.join(temp, archive))).digest('hex')
    fs.writeFileSync(path.join(temp, archive + '.sha256'), hash + '  ' + archive + '\n')
    console.log(archive + ' · SHA-256 ' + hash)
  }
  for (const suffix of ['.tar.gz', '.tar.gz.sha256', '.zip', '.zip.sha256']) {
    const file = name + '-' + version + suffix
    fs.renameSync(path.join(temp, file), path.join(output, file))
  }
} finally {
  assert.equal(path.dirname(fs.realpathSync(temp)), fs.realpathSync(output))
  assert.match(path.basename(temp), /^\.build-[a-z0-9]{6}$/i)
  fs.rmSync(temp, { recursive: true, force: true })
}
