/**
 * Detects a capture that has stopped producing frames while this tab is
 * visible. requestVideoFrameCallback is tied to the document, so it goes
 * quiet in a background tab even when desktop Chrome is still encoding the
 * screen. Callers must ignore a stall while document.hidden is true.
 */
export function watchFrames(stream: MediaStream, onStall: (stalled: boolean) => void): () => void {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  void video.play().catch(() => {});

  if (typeof video.requestVideoFrameCallback !== "function") {
    return () => {
      video.pause();
      video.srcObject = null;
    };
  }

  let lastFrame = performance.now();
  let stalled = false;
  let handle = 0;
  const timer = window.setInterval(() => {
    if (document.visibilityState === "hidden") {
      lastFrame = performance.now();
      if (stalled) {
        stalled = false;
        onStall(false);
      }
      return;
    }
    const frozen = performance.now() - lastFrame > 2_500;
    if (frozen !== stalled) {
      stalled = frozen;
      onStall(frozen);
    }
  }, 1_000);

  const loop = () => {
    lastFrame = performance.now();
    if (stalled) {
      stalled = false;
      onStall(false);
    }
    handle = video.requestVideoFrameCallback(loop);
  };
  handle = video.requestVideoFrameCallback(loop);

  return () => {
    window.clearInterval(timer);
    video.cancelVideoFrameCallback(handle);
    video.pause();
    video.srcObject = null;
  };
}
