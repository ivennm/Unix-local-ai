// Mobile mode: this PC does the work for the owner's phone or MacBook Neo (over Tailscale).
// While it's on, chat on the PC itself is paused, so the two never compete for the graphics card
// or edit the same chats at once. The switch lives in the sidebar and in Settings; App.jsx owns the state.
import { useEffect, useId, useState } from 'react'
import { PhoneIcon } from './Icons.jsx'
import { getMobileStatus, onMobileStatus, retryMobile } from './ollama.js'

export const MOBILE_TIP =
  'Turn this on when you want to use Unix on a mobile device, like your phone or a MacBook Neo. ' +
  'This PC does the work for it. Chat on this PC is paused until you turn Mobile mode off.'

// The on/off switch with its hover explanation.
//   variant: 'row' (sidebar and Settings: label + switch) or 'icon' (collapsed sidebar).
//   tip: where the explanation pops up: 'top' | 'right' | 'bottom'.
//   className: extra classes for the row button (the sidebar adds nav-item so themes style it like its neighbours).
export function MobileModeSwitch({ on, onChange, variant = 'row', tip = 'top', className = '' }) {
  const tipId = useId()
  return (
    <span className={`tip-wrap tip-${tip}`}>
      {variant === 'icon' ? (
        <button
          className={`icon-btn ${on ? 'mobile-on' : ''}`}
          role="switch"
          aria-checked={on}
          aria-label="Mobile mode"
          aria-describedby={tipId}
          onClick={() => onChange(!on)}
        >
          <PhoneIcon />
        </button>
      ) : (
        <button
          className={`mobile-switch ${className} ${on ? 'on' : ''}`}
          role="switch"
          aria-checked={on}
          aria-describedby={tipId}
          onClick={() => onChange(!on)}
        >
          <PhoneIcon />
          <span className="mobile-switch-label">Mobile mode</span>
          <span className="switch-track" aria-hidden="true">
            <span className="switch-knob" />
          </span>
        </button>
      )}
      <span className="tip" role="tooltip" id={tipId}>
        {MOBILE_TIP}
      </span>
    </span>
  )
}

// Covers the chat area (home, chats, projects) while Mobile mode is on. Settings stays usable.
// Shows what the gateway (electron/gateway.cjs) is doing: the address and QR code to open on the phone,
// and which device is using the PC right now.
export function MobileModeLock({ onTurnOff }) {
  const status = useMobileStatus()
  return (
    <div className="mobile-lock">
      <div className="mobile-lock-card card">
        <span className="mobile-lock-icon" aria-hidden="true">
          <PhoneIcon width={30} height={30} />
        </span>
        <h2>Mobile mode is on</h2>
        <p>
          This PC is doing the work for your phone or MacBook Neo. Chat here is paused so the two don't compete for
          the graphics card.
        </p>
        <GatewayInfo status={status} />
        <button className="primary" onClick={onTurnOff}>
          Turn off Mobile mode
        </button>
        <p className="dim small">Closing Unix stops it. It comes back on the next time you open Unix.</p>
      </div>
    </div>
  )
}

function useMobileStatus() {
  const [status, setStatus] = useState({ state: 'starting' })
  useEffect(() => {
    let live = true
    const off = onMobileStatus((s) => live && setStatus(s))
    getMobileStatus().then((s) => live && setStatus(s))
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
  return (
    <div className="mobile-gateway">
      <img className="mobile-qr" src={status.qr} alt={`QR code for ${status.url}`} width={168} height={168} />
      <p className="small">Scan with your phone's camera, or open this address on your phone or Mac:</p>
      <button className="mobile-url" onClick={copy} title="Copy address">
        {status.url.replace(/^https:\/\//, '')}
        <span className="dim small">{copied ? 'Copied' : 'Copy'}</span>
      </button>
      <p className="dim small">
        {status.device ? (
          <>
            In use by <strong>{status.device.name}</strong>
          </>
        ) : (
          'No device is using it right now.'
        )}{' '}
        Only devices signed in to your Tailscale account can open it.
      </p>
    </div>
  )
}
