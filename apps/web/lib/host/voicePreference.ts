// Whether this viewer wants the host to speak (ADR-0049). A convenience kept in
// this browser only; storage can be blocked, and then the voice starts muted.
const STORAGE_KEY = 'auctionx-host-voice';

export function readVoicePreference(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function saveVoicePreference(on: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // The choice then lasts only as long as this page.
  }
}

// Browsers play speech only once the visitor has clicked or typed since the
// page loaded. Where that cannot be asked, assume not yet.
export function canSpeakNow(): boolean {
  return navigator.userActivation?.hasBeenActive ?? false;
}
