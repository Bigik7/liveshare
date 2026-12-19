export type DisplaySurfaceKind = "monitor" | "window" | "browser" | "unknown";
export type WakeLockState = "on" | "off" | "unsupported";

export interface ShareHealthInput {
  hidden: boolean;
  muted: boolean;
  stalled: boolean;
  surface: DisplaySurfaceKind;
  wakeLock: WakeLockState;
  viewerSummary: string;
  signaling: "open" | "reconnecting" | "connecting" | "closed";
}

export function normalizeSurface(value: string | undefined): DisplaySurfaceKind {
  if (value === "monitor" || value === "window" || value === "browser") return value;
  return "unknown";
}

/**
 * Status copy for an in-progress share. This does not claim the browser can
 * capture while locked. It distinguishes a hidden tab (often still painting
 * a full screen on desktop Chrome) from a surface that has actually stopped.
 */
export function describeShareHealth(input: ShareHealthInput): string {
  const parts: string[] = [];
  if (input.signaling === "reconnecting" || input.signaling === "connecting") {
    parts.push("Reconnecting to LiveShare.");
  }
  if (input.viewerSummary) parts.push(input.viewerSummary);

  if (input.muted || (input.stalled && !input.hidden)) {
    parts.push(frozenSentence(input.surface));
  } else if (input.hidden) {
    parts.push(hiddenSentence(input.surface));
  } else {
    parts.push(visibleSentence(input.surface, input.wakeLock));
  }
  return parts.join(" ");
}

function frozenSentence(surface: DisplaySurfaceKind): string {
  if (surface === "window") {
    return "That window stopped painting. Minimized windows often freeze, especially on Mac. Restore it, or share the whole screen.";
  }
  if (surface === "browser") {
    return "The shared tab stopped painting. Share the whole screen if you need to switch apps.";
  }
  return "Frames stopped. Come back to this tab. Phones and Safari usually pause capture in the background, and no website can keep sharing through a locked screen.";
}

function hiddenSentence(surface: DisplaySurfaceKind): string {
  if (surface === "monitor") {
    return "This tab is in the background. A whole-screen share often keeps moving on desktop Chrome. Safari, Firefox, and phones usually pause it until you return.";
  }
  if (surface === "window") {
    return "This tab is in the background. A shared window freezes if that window is minimized. Come back if the picture stops.";
  }
  return "This tab is in the background. A shared browser tab often freezes when it is not on screen. Share the whole screen if you will switch apps.";
}

function visibleSentence(surface: DisplaySurfaceKind, wakeLock: WakeLockState): string {
  const stay = "Leave this tab open. Closing it stops the share.";
  const wake = wakeLock === "on" ? " The screen stays awake while this tab is visible." : "";
  if (surface === "monitor") {
    return `Sharing the whole screen, so other apps stay in the picture.${wake} ${stay}`;
  }
  if (surface === "window") {
    return `Sharing one window. It can freeze if that window is minimized.${wake} ${stay}`;
  }
  if (surface === "browser") {
    return `Sharing a browser tab. Switch to Entire screen if you need other apps in the picture.${wake} ${stay}`;
  }
  return `Choose Entire screen next time if you will switch apps.${wake} ${stay}`;
}
