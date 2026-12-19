import { SESSION_TTL_MS } from "../../shared/limits.ts";
import { sessionIdFromInput } from "../../shared/links.ts";
import { createSession, fetchConfig } from "../lib/api.ts";
import { copyText } from "../lib/dom.ts";
import { h } from "../lib/dom.ts";
import { navigate } from "../lib/router.ts";
import { loadLastHost, saveHost } from "../lib/storage.ts";

const HOURS = Math.round(SESSION_TTL_MS / 3_600_000);

export function renderMenu(root: HTMLElement): () => void {
  const error = h("p", { class: "notice", role: "alert" });
  error.hidden = true;
  const same = h("button", { class: "menu-row", type: "button" }, h("span", null, "Same Wi-Fi"), h("span", { class: "chevron" }, "→"));
  const anywhere = h("button", { class: "menu-row", type: "button" }, h("span", null, "Anywhere"), h("span", { class: "chevron" }, "→"));
  const watchToggle = h("button", { class: "menu-row", type: "button" }, h("span", null, "Watch a session"), h("span", { class: "chevron" }, "→"));
  const last = loadLastHost();
  const latest = last
    ? h("a", { class: "menu-row", href: `/h/${last.id}#${last.record.shareToken}.${last.record.stopToken}` }, h("span", null, "Latest session"), h("span", { class: "chevron" }, "→"))
    : null;

  const input = h("input", { id: "watch-code", type: "text", placeholder: "Paste a watch link or code", autocomplete: "off", spellcheck: "false" });
  const watchError = h("p", { class: "notice", role: "alert" });
  watchError.hidden = true;
  const form = h(
    "form",
    { class: "watch-form", hidden: "hidden" },
    h("label", { for: "watch-code" }, "Watch link or session code"),
    input,
    h("button", { class: "button", type: "submit" }, "Watch"),
    watchError,
  );

  const publicUrl = h("code", { class: "public-url" }, "Opening the public address…");
  const copyPublic = h("button", { class: "text-button", type: "button" }, "Copy public address");
  copyPublic.hidden = true;
  let published = "";
  copyPublic.addEventListener("click", () => {
    if (!published) return;
    void copyText(published).then((ok) => {
      copyPublic.textContent = ok ? "Copied" : "Copy failed";
    });
  });

  root.append(
    h("p", { class: "lede" }, "Hand someone a link. Their screen comes back as a capture every few seconds."),
    h("h1", null, "Menu"),
    h("p", { class: "footnote" }, "Public address for the phone. Paste it once under Anywhere. After that, the phone can create a link on mobile data, with no Wi-Fi discovery."),
    publicUrl,
    copyPublic,
    error,
    h(
      "div",
      { class: "menu-list" },
      same,
      h("p", { class: "menu-note" }, "The other person is on this Wi-Fi. Their browser asks once to trust this computer, then the screen prompt."),
      anywhere,
      h("p", { class: "menu-note" }, "The other person can be on any network. The public address above is what the phone stores."),
      watchToggle,
      latest,
    ),
    form,
    h(
      "p",
      { class: "footnote" },
      `A share link opens the browser's screen prompt, then sends a JPEG every 2 seconds (1, 5, or 10 from the status line). Closing the tab stops it. A phone that must keep capturing in the background uses Share my screen in the Android app. Add ?mode=live to a watch link for the older video path. Sessions last ${HOURS} hours in the server's memory.`,
    ),
  );

  const start = (reach: "lan" | "public") => {
    same.disabled = true;
    anywhere.disabled = true;
    error.hidden = true;
    void createSession(reach)
      .then((created) => {
        const origin = created.origin ?? location.origin;
        saveHost(created.id, { shareToken: created.shareToken, stopToken: created.stopToken, origin });
        navigate(`/h/${created.id}#${created.shareToken}.${created.stopToken}`);
      })
      .catch((reason: Error) => {
        error.hidden = false;
        error.textContent = reason.message || "Couldn't create a session. Check that LiveShare is still running.";
        same.disabled = false;
        anywhere.disabled = false;
      });
  };
  same.addEventListener("click", () => start("lan"));
  anywhere.addEventListener("click", () => start("public"));

  let configTimer = window.setInterval(() => {
    void fetchConfig().then((config) => {
      if (!config.publicOrigin) return;
      published = config.publicOrigin;
      publicUrl.textContent = config.publicOrigin;
      copyPublic.hidden = false;
      window.clearInterval(configTimer);
    }).catch(() => {
      publicUrl.textContent = "The public address is not up yet.";
    });
  }, 2000);
  void fetchConfig().then((config) => {
    if (!config.publicOrigin) return;
    published = config.publicOrigin;
    publicUrl.textContent = config.publicOrigin;
    copyPublic.hidden = false;
    window.clearInterval(configTimer);
  }).catch(() => {});

  watchToggle.addEventListener("click", () => {
    const open = form.hasAttribute("hidden");
    if (open) form.removeAttribute("hidden");
    else form.setAttribute("hidden", "hidden");
    if (open) input.focus();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const id = sessionIdFromInput(input.value);
    if (!id) {
      watchError.hidden = false;
      watchError.textContent = "That isn't a LiveShare session code.";
      return;
    }
    navigate(`/v/${id}`);
  });

  return () => window.clearInterval(configTimer);
}
