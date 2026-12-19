# Native

The Android app is Ikram's host console. It creates sessions and shows links. It does not capture the screen. The person sharing uses a browser, or the desktop shell below when a laptop has to keep sharing in the background. Viewers stay on the website.

The message contract is `shared/protocol.ts`. Connect to `ws(s)://<host>/ws` and speak JSON.

## Session, from the sharer's side

1. `POST /api/sessions/:id/access` with `{ "token": "<share token>" }` if you want to fail before capture. The website does this in parallel with the picker. A native app can do it first.
2. Open the socket. On every connection, including after a drop, send:

```json
{ "type": "join", "role": "sharer", "sessionId": "abcd2345", "peerId": "nativesharer1", "token": "<share token>" }
```

`peerId` is 8–16 characters from `a-z` and `2-9`. Reuse it across reconnects so the server rebinds the same sharer instead of treating you as a second one.

3. The server replies `joined`, including `viewerIds`. Then send `{ "type": "sharer-status", "live": true }`.
4. For each viewer id, create a peer connection, add the screen track, and send:

```json
{ "type": "signal", "to": "<viewer id>", "generation": 1, "description": { "type": "offer", "sdp": "..." } }
```

5. Trickle ICE as `{ "type": "signal", "to": "<viewer id>", "generation": 1, "candidate": { "candidate": "...", "sdpMid": "0", "sdpMLineIndex": 0 } }`.
6. Apply the viewer's answer when `signal.from` matches and `generation` matches the offer you sent. Ignore older generations.
7. `viewer-joined` means a new offer. `reconnect-media` means that viewer lost the connection and needs a new offer with the next generation. `session-stopped` means stop capture. `replaced` means another client took the share link.

ICE servers come from `GET /api/config`. Use them as-is, including TURN when the server is configured with it. Keep `iceTransportPolicy` at `all`.

Do not send media to the signaling socket. Bits go peer to peer.

## Desktop: Electron

`native/electron/main.mjs` is the laptop sharer. From the repo root, with the server already running:

```bash
npm install
npm run dev
npm run desktop
```

`LIVESHARE_URL` points it at another origin. The default is `http://127.0.0.1:43123`.

One screen is used without an extra list. Several screens are asked once and remembered until quit, so a reload does not ask again. `backgroundThrottling` is off, and the process disables Chromium's background timer throttling, so minimizing the window does not freeze the page the way a browser tab does.

macOS still shows the system Screen Recording permission the first time. That permission sticks. The website cannot request it. Tauri cannot do this: its webviews have no `setDisplayMediaRequestHandler` ([tauri#11272](https://github.com/tauri-apps/tauri/issues/11272)).

Quitting the app forgets the screen. The machine still has to be awake.

## Android

`native/android` is Ikram's phone app. It creates sessions (**Même Wi-Fi** via mDNS, **N'importe où** via the public address saved in the app) and can also share the phone's screen: MediaProjection, a JPEG every 1, 2, 5, or 10 seconds, posted to `/api/sessions/:id/frames`. Build steps are in [android/README.md](android/README.md).

## iOS: Broadcast Upload Extension

No iOS code in this repo. `RPScreenRecorder` (in-app ReplayKit) pauses as soon as the app is backgrounded. The path that keeps going is a Broadcast Upload Extension:

- A separate extension target subclassing `RPBroadcastSampleHandler`.
- An App Group shared by the app and the extension. The app writes the session id, share token, and ICE servers there. The extension reads them in `broadcastStarted` and opens the WebSocket itself. The extension is a different process. It cannot use the page's `RTCPeerConnection`.
- `RPSystemBroadcastPickerView` with `preferredExtension` set to the extension's bundle id. The person starts the broadcast from that system control. Apple does not let an app start a device-wide broadcast silently.
- `processSampleBuffer` turns `CMSampleBuffer` frames into the WebRTC track. Handle `broadcastPaused` and `broadcastFinished`.

That capture continues while they use other apps. It does not capture the lock screen. A PWA, WKWebView, or Capacitor plugin cannot ship a Broadcast Upload Extension.

## What not to build

- A service worker that keeps the stream alive. Workers cannot hold a `MediaStream` from `getDisplayMedia`, and a hidden document's wake lock is released.
- Reusing an Android 14 capture intent across sessions. The platform throws `SecurityException`.
- Skipping the iOS system broadcast picker. There is no supported API for that.
- Tauri as the desktop shell until WebView2 and WKWebView grow a desktop-capture override. Electron is the one that exists today.
