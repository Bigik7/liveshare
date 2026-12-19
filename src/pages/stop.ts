import { fetchSession, stopSession } from "../lib/api.ts";
import { h } from "../lib/dom.ts";

export function renderStop(root: HTMLElement, sessionId: string, token: string | null): () => void {
  const status = h("p", { class: "status-line", role: "status" }, "Checking the session…");
  root.append(h("a", { class: "back", href: "/" }, "Menu"), h("h1", null, "Stop this share"), status);

  if (!token) {
    status.textContent = "This stop link is missing its secret. Ask the host for the full link.";
    return () => {};
  }

  const button = h("button", { class: "button danger", type: "button" }, "End the stream");
  const note = h("p", null, "Viewers will see that the stream has ended, and the share link will stop working.");
  button.hidden = true;
  note.hidden = true;
  root.append(note, button);

  const controller = new AbortController();
  void fetchSession(sessionId)
    .then((session) => {
      if (controller.signal.aborted) return;
      if (session.stopped) {
        status.textContent = session.stopReason === "expired" ? "This share has already expired." : "This share has already ended.";
        return;
      }
      if (session.live) {
        status.textContent = "The screen is live.";
        note.textContent = "Ending it disconnects the sharer. Viewers will see that the stream has ended, and the share link will stop working.";
      } else if (session.sharerOnline) {
        status.textContent = "The share link is open, but the screen is not on.";
        note.textContent = "Ending it disables the share link.";
      } else {
        status.textContent = "Nothing is being shared yet.";
        note.textContent = "Ending it disables the share link so it can't be used later.";
      }
      button.hidden = false;
      note.hidden = false;
    })
    .catch((error: Error & { code?: string }) => {
      if (controller.signal.aborted) return;
      status.textContent = error.code === "not-found"
        ? "This session doesn't exist. It may have expired when the server restarted."
        : "Couldn't read the session.";
    });

  button.addEventListener("click", () => {
    button.disabled = true;
    void stopSession(sessionId, token)
      .then(() => {
        status.textContent = "The stream has ended.";
        button.hidden = true;
        note.hidden = true;
      })
      .catch((error: Error) => {
        button.disabled = false;
        status.textContent = error.message;
      });
  });

  return () => controller.abort();
}
