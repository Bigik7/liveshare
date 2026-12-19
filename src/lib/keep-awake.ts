export type WakeLockState = "on" | "off" | "unsupported";

export interface PresenceSnapshot {
  hidden: boolean;
  wakeLock: WakeLockState;
}

type WakeSentinel = { release: () => Promise<void>; addEventListener: (type: "release", listener: () => void) => void };

/**
 * Screen Wake Lock only works while the document is visible. The browser
 * drops it as soon as the tab is hidden, and there is no web API that keeps
 * the CPU awake in the background. We re-request it when the tab returns.
 */
export function holdScreenAwake(onChange: (snapshot: PresenceSnapshot) => void): () => void {
  let sentinel: WakeSentinel | null = null;
  let stopped = false;
  const supported = "wakeLock" in navigator;

  const emit = () => {
    onChange({
      hidden: document.visibilityState === "hidden",
      wakeLock: !supported ? "unsupported" : sentinel ? "on" : "off",
    });
  };

  const acquire = async () => {
    if (stopped || !supported || document.visibilityState !== "visible") return;
    try {
      const next = await navigator.wakeLock.request("screen");
      if (stopped) {
        await next.release();
        return;
      }
      sentinel = next;
      next.addEventListener("release", () => {
        if (sentinel === next) sentinel = null;
        emit();
      });
    } catch {
      sentinel = null;
    }
    emit();
  };

  const onVisibility = () => {
    emit();
    if (document.visibilityState === "visible") void acquire();
  };

  document.addEventListener("visibilitychange", onVisibility);
  void acquire();
  emit();

  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", onVisibility);
    const current = sentinel;
    sentinel = null;
    void current?.release().catch(() => {});
  };
}
