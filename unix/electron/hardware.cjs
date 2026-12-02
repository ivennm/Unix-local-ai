// Hardware scan: GPU(s) + VRAM, system RAM, CPU, and free disk space.
// Only reports facts; src/modelState.js decides which models fit.
const { execFile } = require('node:child_process')
const os = require('node:os')
const fs = require('node:fs/promises')
const path = require('node:path')

// Oldest NVIDIA driver Ollama's CUDA build supports, and the oldest GPU generation (compute capability).
const MIN_NVIDIA_DRIVER = 531
const MIN_COMPUTE_CAP = 5.0

const run = (file, args, timeout = 15000) =>
  new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout }, (err, stdout) => resolve(err ? '' : String(stdout)))
  })

const round1 = (n) => Math.round(n * 10) / 10

function vendorOf(text) {
  if (/nvidia/i.test(text)) return 'nvidia'
  if (/amd|advanced micro|radeon|ati\b/i.test(text)) return 'amd'
  if (/intel/i.test(text)) return 'intel'
  return 'other'
}

// nvidia-smi is the reliable source for NVIDIA cards (exact VRAM, driver, GPU generation).
async function nvidiaGpus() {
  const fmt = ['--format=csv,noheader,nounits']
  let out = await run('nvidia-smi', ['--query-gpu=name,memory.total,driver_version,compute_cap', ...fmt])
  // Older drivers don't know compute_cap and reject the whole query.
  if (!out.trim()) out = await run('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', ...fmt])
  return out
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((line) => {
      const [name, mib, driver, cc] = line.split(',').map((s) => s.trim())
      return {
        vendor: 'nvidia',
        name,
        vramGb: round1(Number(mib) / 1024),
        driver,
        computeCap: cc ? Number(cc) : null,
        integrated: false,
      }
    })
}

// All display adapters that are present right now. VRAM comes from the driver's registry entry,
// because WMI's AdapterRAM is a 32-bit value and caps out at 4 GB.
async function windowsGpus() {
  const script = `
$present = @(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name })
$cls = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}'
$list = @(Get-ChildItem $cls -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\\d{4}$' } | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath
  if ($p.DriverDesc -and ($present -contains $p.DriverDesc)) {
    [pscustomobject]@{ name = $p.DriverDesc; provider = $p.ProviderName; mem = $p.'HardwareInformation.qwMemorySize' }
  }
})
ConvertTo-Json -InputObject $list -Compress`
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])
  let list = []
  try {
    list = JSON.parse(out || '[]') || []
  } catch {
    return []
  }
  const seen = new Set()
  return list
    .filter((g) => g && g.name && !seen.has(g.name) && seen.add(g.name))
    .map((g) => {
      const vendor = vendorOf(`${g.name} ${g.provider || ''}`)
      const vramGb = g.mem ? round1(Number(g.mem) / 1024 ** 3) : 0
      // Intel iGPUs and small AMD APUs use system RAM, not their own VRAM.
      const integrated = vendor === 'intel' ? !/arc/i.test(g.name) || vramGb < 4 : vramGb < 2
      return { vendor, name: g.name, vramGb, driver: null, computeCap: null, integrated }
    })
}

async function scanHardware() {
  const [nvidia, windows] = await Promise.all([nvidiaGpus(), windowsGpus()])
  // Prefer nvidia-smi's numbers for NVIDIA cards; keep the other adapters from Windows.
  const gpus = [...nvidia, ...windows.filter((g) => !(nvidia.length && g.vendor === 'nvidia'))]

  const warnings = []
  for (const g of nvidia) {
    const major = parseInt(g.driver, 10)
    if (major && major < MIN_NVIDIA_DRIVER) {
      warnings.push(`Your NVIDIA driver (${g.driver}) is too old for GPU acceleration. Update it to ${MIN_NVIDIA_DRIVER} or newer.`)
    }
    if (g.computeCap && g.computeCap < MIN_COMPUTE_CAP) {
      warnings.push(`${g.name} is too old for GPU acceleration, so models will run on the CPU.`)
    }
  }

  // The card models can run on: the dedicated GPU with the most VRAM that Ollama can use.
  const usable = gpus.filter(
    (g) =>
      !g.integrated &&
      !(g.vendor === 'nvidia' && g.computeCap && g.computeCap < MIN_COMPUTE_CAP) &&
      !(g.vendor === 'nvidia' && parseInt(g.driver, 10) < MIN_NVIDIA_DRIVER)
  )
  const gpu = usable.sort((a, b) => b.vramGb - a.vramGb)[0] || null

  const cpus = os.cpus()
  return {
    gpu,
    gpus,
    ramGb: round1(os.totalmem() / 1024 ** 3),
    cpu: { model: (cpus[0]?.model || 'Unknown CPU').trim(), threads: cpus.length },
    warnings,
    scannedAt: Date.now(),
  }
}

// Free space on the drive holding `dir` (the folder may not exist yet, so walk up to one that does).
async function freeDiskGb(dir) {
  let d = path.resolve(dir)
  for (;;) {
    try {
      const s = await fs.statfs(d)
      return round1((s.bavail * s.bsize) / 1024 ** 3)
    } catch {
      const up = path.dirname(d)
      if (up === d) return null
      d = up
    }
  }
}

module.exports = { scanHardware, freeDiskGb }
