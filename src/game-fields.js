'use strict'

// Keep fields shared by the account projections and public quest tables
// on the same allowlist. A malformed cache must not turn into a raw object.
function num(x) {
  if (typeof x === 'string' && /^-?\d{1,16}(?:\.\d+)?$/.test(x)) x = Number(x)
  return Number.isFinite(x) ? x : undefined
}
function label(x, size = 80) {
  if (typeof x !== 'string') return undefined
  if (/:\/\/|(?:cookie|password|authorization|api_token|access_token)\s*[:=]|bearer\s/i.test(x)) return undefined
  return x.replace(/<br\s*\/?>/gi, ' ').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, size)
}

module.exports = { num, label }
