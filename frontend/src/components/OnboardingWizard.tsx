import { useEffect, useRef, useState } from 'react';

const KEY = 'freetunes-onboarded';

/** First-run wizard: Trust → install player apps → pick folders. */
export function shouldShowOnboarding(): boolean {
  try {
    return localStorage.getItem(KEY) !== '1';
  } catch {
    return false;
  }
}

export function dismissOnboarding() {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    /* private mode */
  }
}

export default function OnboardingWizard({
  onDone,
  onGo,
}: {
  onDone: () => void;
  onGo: (view: string) => void;
}) {
  const [step, setStep] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);

  // aria-modal hides the page behind: take focus so keyboard users land here.
  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  const steps = [
    {
      title: 'Plug in & Trust',
      body: 'Connect your iPhone with a USB cable, unlock it, and tap Trust on the phone. The banner at the top turns green when freetunes sees it.',
      cta: 'Check device status',
      go: 'device',
    },
    {
      title: 'Install the player apps',
      body: 'Apple only lets third parties hand files to other apps. Install VLC (music), Readest (ebooks) and BookPlayer (audiobooks) free from the App Store, and open each once.',
      cta: 'See missing apps',
      go: 'music',
    },
    {
      title: 'Pick your library folders',
      body: 'Point Music / Books / Audiobooks at the folders on this computer. Then Preview shows what would copy, and Sync copies only what is new.',
      cta: 'Open Settings',
      go: 'settings',
    },
  ];
  const s = steps[step];
  return (
    <div className="ft-palette-backdrop" onClick={onDone}>
      <div
        ref={dialogRef}
        className="ft-onboard"
        role="dialog"
        aria-modal="true"
        aria-label="Get started with freetunes"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onDone();
          }
        }}
      >
        <div className="ft-onboard-steps" aria-hidden="true">
          {steps.map((_, i) => (
            <i key={i} className={i === step ? 'active' : i < step ? 'done' : ''} />
          ))}
        </div>
        <h2>{s.title}</h2>
        <p>{s.body}</p>
        <div className="ft-onboard-actions">
          {step > 0 && (
            <button className="ft-icon-btn" onClick={() => setStep(step - 1)}>
              Back
            </button>
          )}
          <button
            className="ft-sync-btn"
            onClick={() => {
              onGo(s.go);
            }}
          >
            {s.cta}
          </button>
          {step < steps.length - 1 ? (
            <button className="ft-link-btn" onClick={() => setStep(step + 1)}>
              Next
            </button>
          ) : (
            <button className="ft-link-btn" onClick={onDone}>
              Get started
            </button>
          )}
        </div>
        <button className="ft-link-btn" onClick={onDone}>
          Skip tour
        </button>
      </div>
    </div>
  );
}
