// Read-only source inspection for the locally installed poi build. No extraction.
const fs = require('node:fs')
const file = require('./poi-paths.cjs').archivePath()
const fd = fs.openSync(file, 'r')
function bytes(position, size) {
  const buf = Buffer.alloc(size)
  if (fs.readSync(fd, buf, 0, size, position) !== size) throw Error('Short read')
  return buf
}
const header = bytes(0, 16)
const base = 8 + header.readUInt32LE(4)
const root = JSON.parse(bytes(16, header.readUInt32LE(12)))
function read(path) {
  const node = path.split('/').reduce((dir, key) => dir.files[key], root)
  if (!node || node.unpacked || node.files) throw Error('Not packed: ' + path)
  return bytes(base + Number(node.offset), node.size).toString('utf8')
}
function* list(node = root, prefix = '') {
  for (const [key, child] of Object.entries(node.files)) {
    if (child.files) yield* list(child, prefix + key + '/')
    else yield prefix + key
  }
}
if (require.main === module) {
  const args = process.argv.slice(2)
  if (args.length) for (const path of args) console.log(read(path))
  else for (const path of list()) console.log(path)
  fs.closeSync(fd)
}
module.exports = { read, list }
