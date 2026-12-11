export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  if (typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(pointer: coarse)').matches) {
        return true;
      }
    } catch (_) {}
  }
  return 'ontouchstart' in window || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);
}

/** Touch laptops keep the desktop experience. Include iPadOS desktop browsing mode. */
export function isMobileTouchDevice(): boolean {
  if (!isTouchDevice() || typeof navigator === 'undefined') return false;
  const device = navigator as Navigator & { userAgentData?: { mobile: boolean } };
  return device.userAgentData?.mobile === true
    || /Android|iPhone|iPad|iPod/i.test(device.userAgent)
    || (device.platform === 'MacIntel' && device.maxTouchPoints > 1
      && /Version.*Safari|CriOS/i.test(device.userAgent));
}
