'use strict'

// Resolve development fixtures only. Runtime data and deployment always
// use the profile provided by poi or by the operating system.
const fs = require('node:fs')
const path = require('node:path')

function archivePath(env = process.env) {
  const candidates = []
  if (env.POI_ASAR) {
    candidates.push(path.resolve(env.POI_ASAR))
  } else {
    const installations = env.POI_HOME ? [env.POI_HOME] : [
      env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'poi'),
      ...[env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)']]
        .filter(Boolean).map(base => path.join(base, 'poi')),
    ]
    for (const home of installations) {
      if (home) candidates.push(path.resolve(home, 'resources', 'app.asar'))
    }
  }
  const archive = candidates.find(file => fs.statSync(file, { throwIfNoEntry: false })?.isFile())
  if (!archive) throw Error('找不到 poi 的 app.asar。请将 POI_HOME 设为安装目录，或将 POI_ASAR 设为 app.asar 文件路径。')
  return archive
}

function runtimePath(archive) {
  const home = path.dirname(path.dirname(archive))
  if (path.relative(home, archive) !== path.join('resources', 'app.asar') ||
      !fs.statSync(path.join(home, 'poi.exe'), { throwIfNoEntry: false })?.isFile()) {
    throw Error('Electron 测试需要完整的 Windows 版 poi 安装目录。请核对 POI_ASAR 和 POI_HOME。')
  }
  return home
}

function pluginPath(env = process.env) {
  if (env.POI_PLUGIN_DIR) return path.resolve(env.POI_PLUGIN_DIR)
  if (!env.APPDATA) throw Error('请将 POI_PLUGIN_DIR 设为 poi 第三方插件的 node_modules 目录。')
  return path.resolve(env.APPDATA, 'poi', 'plugins', 'node_modules')
}

module.exports = { archivePath, runtimePath, pluginPath }
