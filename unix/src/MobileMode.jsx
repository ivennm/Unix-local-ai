// Mobile mode: this PC does the work for the owner's phone or Mac (over Tailscale). It's always available while Unix is
// open (electron/gateway.cjs). The button in the sidebar and in Settings opens the page with the address and QR code.
// The PC and the devices can be used at the same time: they share one line for the graphics card (src/gpuQueue.js).
import { useEffect, useState } from 'react'
import { PhoneIcon } from './Icons.jsx'
import { getMobileStatus, onMobileStatus, retryMobile } from './ollama.js'

// variant: 'row' (sidebar and Settings) or 'icon' (collapsed sidebar).
export function MobileModeButton({ active = false, onOpen, variant = 'row', className = '' }) {
  const title = 'Use Unix on your phone or Mac while this PC does the work'
  return variant === 'icon' ? (
    <button className={`icon-btn ${active ? 'mobile-on' : ''}`} aria-label="Mobile mode" title={`Mobile mode: ${title}`} onClick={onOpen}>
      <PhoneIcon />
    </button>
  ) : (
    <button className={`${className} ${active ? 'active' : ''}`} title={title} onClick={onOpen}>
      <PhoneIcon /> Mobile mode
    </button>
  )
}

// The address and QR code to open on the phone, and which devices are using the PC right now.
export function MobileModePage() {
  const status = useMobileStatus()
  return (
    <div className="mobile-lock">
      <div className="mobile-lock-card card">
        <span className="mobile-lock-icon" aria-hidden="true">
          <PhoneIcon width={30} height={30} />
        </span>
        <h2>Mobile mode</h2>
        <p>
          Use Unix on your phone or Mac while this PC does the work. You can keep chatting here too: messages from all
          your devices wait in one queue for the graphics card.
        </p>
        <GatewayInfo status={status} />
        <p className="dim small">It works whenever Unix is open on this PC. Closing Unix stops it.</p>
      </div>
    </div>
  )
}

function useMobileStatus() {
  const [status, setStatus] = useState({ state: 'starting' })
  useEffect(() => {
    let live = true
    const off = onMobileStatus((s) => live && setStatus(s))
    getMobileStatus().then((s) => {
      if (!live) return
      setStatus(s)
      if (s.state === 'error') retryMobile() // it may work by now
    })
    return () => {
      live = false
      off()
    }
  }, [])
  return status
}

function GatewayInfo({ status }) {
  const [copied, setCopied] = useState(false)
  if (status.state === 'error') {
    return (
      <div className="mobile-gateway mobile-gateway-error" role="alert">
        <p>{status.error}</p>
        <div className="mobile-gateway-actions">
          {status.link && (
            <a className="ghost" href={status.link} target="_blank" rel="noreferrer">
              Open Tailscale
            </a>
          )}
          <button className="ghost" onClick={() => retryMobile()}>
            Try again
          </button>
        </div>
      </div>
    )
  }
  if (status.state !== 'on') {
    return <p className="mobile-gateway mobile-lock-pending dim small">Setting up the address for your phone…</p>
  }
  const copy = () => {
    navigator.clipboard?.writeText(status.url).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  const devices = status.devices || []
  return (
    <div className="mobile-gateway">
      <img className="mobile-qr" src={status.qr} alt={`QR code for ${status.url}`} width={168} height={168} />
      <p className="small">Scan with your phone's camera, or open this address on your phone or Mac:</p>
      <button className="mobile-url" onClick={copy} title="Copy address">
        {status.url.replace(/^https:\/\//, '')}
        <span className="dim small">{copied ? 'Copied' : 'Copy'}</span>
      </button>
      <p className="dim small">
        {devices.length ? (
          <>
            In use by <strong>{devices.map((d) => d.name).join(', ')}</strong>.
          </>
        ) : (
          'No device is using it right now.'
        )}{' '}
        Only devices signed in to your Tailscale account can open it.
      </p>
    </div>
  )
}
