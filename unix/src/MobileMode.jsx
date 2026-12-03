// Mobile mode: this PC does the work for the owner's phone or MacBook Neo (over Tailscale).
// While it's on, chat on the PC itself is paused, so the two never compete for the graphics card
// or edit the same chats at once. The switch lives in the sidebar and in Settings; App.jsx owns the state.
import { useId } from 'react'
import { PhoneIcon } from './Icons.jsx'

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
export function MobileModeLock({ onTurnOff }) {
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
        {/* Step 2 (gateway over Tailscale) puts the phone address, a QR code and the device in use here. */}
        <p className="mobile-lock-pending dim small">The address to open on your phone will show here.</p>
        <button className="primary" onClick={onTurnOff}>
          Turn off Mobile mode
        </button>
        <p className="dim small">Closing Unix stops it. It comes back on the next time you open Unix.</p>
      </div>
    </div>
  )
}
