'use strict'

// Only expose the fields used by the picker. CLI versions can add levels,
// so the list comes from this model, not a static table of model names.
function effortId(value) {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]{0,23}$/.test(value) ? value : ''
}

function parseModel(item) {
  const id = item?.model || item?.id
  if (item?.hidden || typeof id !== 'string' || !id.trim() || id.length > 160) return
  const name = typeof item.displayName === 'string' && item.displayName.trim() ? item.displayName : id
  const options = Array.isArray(item.supportedReasoningEfforts) ? item.supportedReasoningEfforts : []
  const efforts = [...new Set(options.map(o => effortId(o?.reasoningEffort)).filter(Boolean))]
  const defaultEffort = efforts.includes(item.defaultReasoningEffort) ? item.defaultReasoningEffort : ''
  return { id, name: name.slice(0, 160), efforts, defaultEffort }
}

// The current thread's configured level takes priority over a generic
// recommendation, but only for its own model and a compatible catalog.
function selection(state) {
  const id = state.selectedModel || state.model
  const model = state.models.find(m => m.id === id)
  const efforts = model?.efforts || []
  const configured = id === state.model ? state.defaultEffort : ''
  const fallback = configured && (!model || efforts.includes(configured)) ? configured :
    model?.defaultEffort || (efforts.length === 1 ? efforts[0] : '')
  const effort = efforts.includes(state.selectedEffort) ? state.selectedEffort : fallback
  return { id, name: model?.name || id, efforts, fallback, effort }
}

module.exports = { effortId, parseModel, selection }
