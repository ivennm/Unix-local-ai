// Which model each feature uses on this PC, and whether it's installed.
// Install state is always worked out from what's on disk (Ollama's model list), never from a saved flag.
import catalog from '../electron/catalog.json' // also read by the main process

export const FEATURES = catalog.features
export const MODELS = catalog.models

const byFeature = (featureId) => MODELS.filter((m) => m.feature === featureId)
const norm = (name) => String(name || '').toLowerCase()

// What the catalog compares against. VRAM/RAM are rounded to whole GB (a "16 GB" card reports 15.99).
// hw = null (browser dev / not scanned yet): treat as unknown and allow every model.
export function capacity(hw) {
  if (!hw) return null
  return {
    vramGb: hw.gpu ? Math.round(hw.gpu.vramGb) : 0,
    ramGb: Math.round(hw.ramGb),
    gpuVendor: hw.gpu?.vendor || null,
    driverMajor: hw.gpu?.vendor === 'nvidia' ? parseInt(hw.gpu.driver, 10) || 0 : 0,
  }
}

export function fits(entry, cap) {
  if (!cap) return true
  if (entry.minRamGb > cap.ramGb) return false
  if (entry.minVramGb > 0) {
    if (entry.minVramGb > cap.vramGb) return false
    if (entry.gpuVendors && !entry.gpuVendors.includes(cap.gpuVendor)) return false
    if (entry.minNvidiaDriver && cap.driverMajor < entry.minNvidiaDriver) return false
  }
  return true
}

// Best model in the catalog for this feature on this PC, or null if none fits.
export function recommend(featureId, hw) {
  const cap = capacity(hw)
  return byFeature(featureId).find((m) => fits(m, cap)) || null
}

// Plain-language reason a feature won't run on this PC, based on its least demanding model.
function unsupportedReason(featureId, hw) {
  const cap = capacity(hw)
  const easiest = [...byFeature(featureId)].sort((a, b) => a.minVramGb - b.minVramGb || a.minRamGb - b.minRamGb)[0]
  if (!easiest || !cap) return ''
  const gpuName = easiest.gpuVendors?.includes('nvidia') ? 'an NVIDIA graphics card' : 'a graphics card'
  const wrongVendor = easiest.gpuVendors && !easiest.gpuVendors.includes(cap.gpuVendor)
  if (easiest.minVramGb > 0 && (cap.vramGb < easiest.minVramGb || wrongVendor)) {
    const has = hw.gpu ? `This PC has ${hw.gpu.name} (${cap.vramGb} GB).` : 'No usable graphics card was found.'
    return `Needs ${gpuName} with ${easiest.minVramGb} GB or more of video memory. ${has}`
  }
  if (cap.ramGb < easiest.minRamGb) return `Needs ${easiest.minRamGb} GB of system memory. This PC has ${cap.ramGb} GB.`
  if (easiest.minNvidiaDriver && cap.driverMajor < easiest.minNvidiaDriver) {
    return `Needs NVIDIA driver ${easiest.minNvidiaDriver} or newer. This PC has ${hw.gpu.driver}. Update the driver from nvidia.com, then re-scan in Settings.`
  }
  return ''
}

/**
 * One entry per feature:
 *   { feature, state, entry, recommended, installedEntry, installedOptions, options, reason, download }
 * state: 'installed' | 'downloading' | 'incomplete' | 'not-installed' | 'unsupported' | 'coming-soon'
 * entry = the model to use/show: the installed one, else the user's choice, else the recommendation.
 *
 * options = every model for the feature (catalog, plus found files); installedOptions = the image/video ones on disk,
 * all of them offered in the model menu (chat models no feature uses are listed there by Ollama's own list).
 *
 * found: image/video models the user put in the models folder (electron/localModels.cjs). Optional.
 * installedNames: Set of Ollama model names (from /api/tags).
 * chosen: { [featureId]: modelId } the user picked (setup / Settings, Phase 4+). Optional.
 * downloads: { [modelName]: { state: 'downloading' | 'incomplete', completed, total } } (Phase 4+). Optional.
 */
export function featureStates({ hw, installedNames, chosen = {}, downloads = {}, found = [] }) {
  const has = new Set([...(installedNames || [])].map(norm))
  return FEATURES.map((feature) => {
    const options = [...byFeature(feature.id), ...found.filter((m) => m.feature === feature.id)]
    const installedOptions = feature.runtime === 'comfyui' && feature.available ? options.filter((m) => has.has(norm(m.model))) : []
    const recommended = recommend(feature.id, hw)
    const chosenEntry = options.find((m) => m.id === chosen[feature.id]) || null
    // If the user picked a model for this feature, only that one counts. Otherwise use the
    // recommendation, or any other installed model for this feature (e.g. one they already had).
    const candidates = chosenEntry ? [chosenEntry] : [recommended, ...options]
    const installedEntry =
      feature.available ? candidates.find((m) => m && has.has(norm(m.model))) || null : null
    const entry = installedEntry || chosenEntry || recommended
    // Ollama reports each layer's size only when it reaches that layer, so use the catalog size as the floor.
    const raw = entry ? downloads[entry.model] : null
    const download = raw ? { ...raw, total: Math.max(raw.total || 0, (entry.sizeGb || 0) * 1e9) } : null

    let state
    if (!feature.available) state = 'coming-soon'
    else if (installedEntry) state = 'installed'
    else if (download?.state === 'downloading') state = 'downloading'
    else if (download?.state === 'incomplete') state = 'incomplete'
    else if (!recommended && !chosenEntry) state = 'unsupported'
    else state = 'not-installed'

    const reason = recommended || installedEntry ? '' : unsupportedReason(feature.id, hw)
    return { feature, state, entry, recommended, installedEntry, installedOptions, options, reason, download }
  })
}

// Settings for a model name (context size, CPU-offload expectation, the feature's instructions).
// Prefers the entry the feature states picked, because the same model can appear with different
// settings per tier. Several features can share one model (Coding and General chat both use
// Gemma 4 on smaller PCs), so `featureId` says which of them the user picked; without it the
// first feature using the model wins.
export function modelSettings(name, states, featureId = null) {
  const uses = (s) => s.entry && norm(s.entry.model) === norm(name)
  const picked = (featureId && states?.find((s) => s.feature.id === featureId && uses(s))) || states?.find(uses)
  if (picked) return { ...picked.entry, feature: picked.feature }
  // An image/video model picked in the model menu that isn't the feature's usual one.
  for (const s of states || []) {
    const m = s.installedOptions?.find((x) => norm(x.model) === norm(name))
    if (m) return { ...m, feature: s.feature }
  }
  const any = MODELS.find((m) => norm(m.model) === norm(name))
  return any ? { ...any, feature: FEATURES.find((f) => f.id === any.feature) } : null
}

export const STATE_LABELS = {
  installed: 'Installed',
  downloading: 'Downloading…',
  incomplete: 'Download incomplete',
  'not-installed': 'Model not installed',
  unsupported: 'Not supported on this PC',
  'coming-soon': 'Coming in a later version',
}
