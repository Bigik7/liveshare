/**
 * Web capture seam.
 *
 * A native client replaces this module. The publisher does not care where
 * the frames come from. On the web, the W3C Screen Capture spec requires a
 * fresh user choice on every getDisplayMedia() call and forbids persisting
 * the grant. displaySurface is only a hint that reorders the picker. Chrome's
 * surfaceSwitching flag lets the person change the shared tab later without
 * a second call. None of that selects a screen for them.
 */

let skipAudio = false;

const VIDEO_ONLY: DisplayMediaStreamOptions = { video: true, audio: false };

type CaptureControllerLike = {
  setFocusBehavior: (behavior: "focus-captured-surface" | "no-focus-change") => void;
};

type RichDisplayOptions = DisplayMediaStreamOptions & {
  selfBrowserSurface?: "include" | "exclude";
  surfaceSwitching?: "include" | "exclude";
  monitorTypeSurfaces?: "include" | "exclude";
  systemAudio?: "include" | "exclude";
  controller?: CaptureControllerLike;
};

export function startCaptureAttempt(): Promise<MediaStream> {
  if (!window.isSecureContext) {
    return Promise.reject(new DOMException("Screen capture needs a secure context.", "SecurityError"));
  }
  const media = navigator.mediaDevices;
  if (!media?.getDisplayMedia) {
    return Promise.reject(new DOMException("getDisplayMedia is not available.", "NotSupportedError"));
  }
  const controller = createController();
  const constraints = skipAudio ? VIDEO_ONLY : preferredOptions(controller);
  // Must run synchronously from the click or the share-link turn. The focus
  // hint has to be set before the picker resolves, or Chrome throws.
  if (controller) {
    try {
      controller.setFocusBehavior("no-focus-change");
    } catch {
      // The browser does not support conditional focus. The picker still works.
    }
  }
  return media.getDisplayMedia(constraints).catch((error: unknown) => {
    if (skipAudio || !shouldRetryWithoutAudio(error)) throw error;
    skipAudio = true;
    return media.getDisplayMedia(VIDEO_ONLY);
  });
}

export function captureOnNextGesture(): { promise: Promise<MediaStream>; cancel: () => void } {
  let cancel = () => {};
  const promise = new Promise<MediaStream>((resolve, reject) => {
    const onClick = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-cancel-arming]")) return;
      cleanup();
      event.preventDefault();
      event.stopPropagation();
      resolve(startCaptureAttempt());
    };
    const cleanup = () => document.removeEventListener("click", onClick, true);
    cancel = () => {
      cleanup();
      reject(new DOMException("Cancelled", "AbortError"));
    };
    document.addEventListener("click", onClick, true);
  });
  return { promise, cancel };
}

export function stopStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) track.stop();
}

export async function tuneStream(stream: MediaStream): Promise<void> {
  const video = stream.getVideoTracks()[0];
  if (!video) return;
  try {
    video.contentHint = "detail";
  } catch {
    // Older browsers reject content hints.
  }
  try {
    await video.applyConstraints({ frameRate: { ideal: 15, max: 30 } });
  } catch {
    // The browser kept its own frame rate. The stream is still usable.
  }
}

function preferredOptions(controller: CaptureControllerLike | null): RichDisplayOptions {
  // The spec says this constraint cannot reject the user's choice. Chrome
  // uses it to open the Screens pane first. Sharing a monitor is what keeps
  // updating when they switch apps. Sharing a tab or a minimized window does not.
  const options: RichDisplayOptions = {
    video: { displaySurface: "monitor" },
    audio: true,
    ...(controller ? { controller } : {}),
  };
  if (isChromiumDesktop()) {
    options.selfBrowserSurface = "exclude";
    options.surfaceSwitching = "include";
    options.monitorTypeSurfaces = "include";
    options.systemAudio = "include";
  }
  return options;
}

function isChromiumDesktop(): boolean {
  const ua = navigator.userAgent;
  if (/CriOS|FxiOS|EdgiOS/.test(ua)) return false;
  return /Chrome|Chromium|Edg\//.test(ua);
}

function createController(): CaptureControllerLike | null {
  const ctor = (window as unknown as { CaptureController?: new () => CaptureControllerLike }).CaptureController;
  if (!ctor) return null;
  try {
    return new ctor();
  } catch {
    return null;
  }
}

function shouldRetryWithoutAudio(error: unknown): boolean {
  if (!(error instanceof DOMException)) return false;
  if (error.name === "NotAllowedError" || error.name === "AbortError" || error.name === "SecurityError") return false;
  return error.name === "OverconstrainedError" || error.name === "NotSupportedError" || /audio/i.test(error.message);
}
