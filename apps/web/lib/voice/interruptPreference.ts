// Whether speaking cuts the host off in hands-free mode (ADR-0054). It depends
// on the viewer's speakers, so it is remembered in this browser only; storage
// can be blocked, and then it starts on.
const STORAGE_KEY = 'auctionx-voice-interrupt';

export function readInterruptPreference(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function saveInterruptPreference(on: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // The choice then lasts only as long as this page.
  }
}
