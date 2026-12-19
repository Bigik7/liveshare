# LiveShare host console for Android

This app creates sessions and can also share this phone. **Partager mon écran** sends a JPEG every 1, 2, 5, or 10 seconds from a foreground service. The person who only receives a link still uses a browser.

The phone finds the computer on the same Wi-Fi for **Même Wi-Fi**. **N'importe où** does not wait for that. `npm run dev` prints a public `https://….trycloudflare.com` address. Paste it once. It is remembered.

## Screens

1. **Home.** Wi-Fi discovery status, **Même Wi-Fi** (only when the computer is found), **N'importe où** (uses the saved public address), a one-time address field, and **Partager mon écran**.
2. **Session.** The share link (Copy and Send), the watch link, the stop link, and **End session**. A line says which kind of link it is. Status refreshes every couple of seconds.

Send uses the Android share sheet. End session calls `POST /api/sessions/:id/stop` with the stop token. The stop link does the same after a confirm click in the browser.

Sessions are remembered on the phone. The server still keeps them only in memory, for 8 hours. If the server restarts, the row says the session is gone.

## Build

Android SDK 35, `ANDROID_HOME` set. From this directory:

```bash
./gradlew assembleDebug testDebugUnitTest
```

Install `app/build/outputs/apk/debug/app-arm64-v8a-debug.apk` on a normal phone. `app-universal-debug.apk` is only for a 32-bit or x86 device. minSdk is 26 (Android 8.0). targetSdk is 35.

## Try it

1. On the computer: `npm run dev`. Wait for `Anywhere: https://…`.
2. Same Wi-Fi: phone on that Wi-Fi, tap **Même Wi-Fi** once the app says it found the computer.
3. Other network: paste the Anywhere address, **Enregistrer l'adresse**, tap **N'importe où**. Discovery may fail. That does not block this button.
4. Open the share link in a browser, or paste it into **Partager mon écran** and accept the system dialog.
5. Open the watch link. A new picture appears every few seconds. **End session** stops uploads.
