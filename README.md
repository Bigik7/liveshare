# LiveShare

**LiveShare** est une application de partage d'écran par lien, pensée pour les conférences en direct. L'hôte crée une session et envoie un lien **Partager** à une personne distante. Cette personne ouvre le lien dans son navigateur et partage **son** écran, sans rien installer. Les spectateurs suivent avec le lien **Regarder**, et le lien **Arrêter** met fin au partage.

## Fonctionnalités

- Trois liens par session : Partager (`/s/<id>?t=<token>`), Regarder (`/v/<id>`) et Arrêter (`/x/<id>?t=<token>`). Le lien Arrêter demande un clic de confirmation, pour qu'un aperçu de messagerie ne coupe pas la session.
- **Mode captures (par défaut)** : une image JPEG est envoyée toutes les 1, 2, 5 ou 10 secondes (2 s par défaut) par HTTPS. La page Regarder affiche la dernière image et depuis quand elle a été prise. Ce mode passe d'un réseau à l'autre sans WebRTC ni TURN.
- **Mode vidéo en direct (optionnel)** : `?mode=live` utilise WebRTC pair-à-pair, jusqu'à 16 spectateurs.
- **Même Wi-Fi** : l'app Android trouve le serveur toute seule sur le réseau local (mDNS `_liveshare._tcp`). Le lien utilise le HTTPS local (port 43124).
- **N'importe où** : `npm run dev` ouvre un tunnel Cloudflare rapide (`https://….trycloudflare.com`), sans compte.
- **App Android** (console hôte) : crée la session, affiche les liens (Copier / Envoyer), termine la session. **Partager mon écran** permet aussi au téléphone d'envoyer ses propres captures grâce à un service au premier plan (MediaProjection).
- **Shell bureau Electron** (`npm run desktop`) pour la personne qui partage depuis un ordinateur portable : l'écran est mémorisé pendant la session et la page n'est pas ralentie quand la fenêtre est réduite.
- Le serveur garde les 3 dernières captures par session et les supprime à l'arrêt ou à l'expiration (8 heures).

## Architecture et stack

```
shared/           protocole, identifiants, liens, réglages ICE, messages d'état de capture
server/           sessions, signalisation WebSocket (/ws), API HTTP, serveurs dev et prod, tunnel, mDNS
src/lib/          capture, wake lock, surveillance des images, publication, spectateur, captures JPEG
src/pages/        menu, session hôte, regarder, arrêter
native/electron/  shell bureau
native/android/   app Android (Kotlin)
native/README.md  notes de protocole et plan iOS
```

Stack : TypeScript, Vite, Node.js (HTTP + WebSocket `ws`), HTTPS local auto-signé, mDNS (bonjour-service), tunnel Cloudflare (cloudflared), Electron, Android (Kotlin, minSdk 26, targetSdk 35).

## Installation et lancement

Prérequis : Node.js 22 ou plus récent.

```bash
npm install
npm run dev
```

Ouvre http://127.0.0.1:43123. Le journal affiche l'adresse `Anywhere: https://…`.

| Commande | Rôle |
| --- | --- |
| `npm run dev` | Interface et serveur sur le port 43123 |
| `npm test` | Tests des sessions, de la signalisation et du shell bureau |
| `npm run typecheck` | Vérification TypeScript |
| `npm run build` / `npm start` | Construction puis service de `dist/` |
| `npm run desktop` | Shell Electron (lancer `npm run dev` d'abord) |

App Android (SDK 35, `ANDROID_HOME` défini) :

```bash
cd native/android
./gradlew assembleDebug testDebugUnitTest
```

L'APK est produit dans `app/build/outputs/apk/debug/`. Ne copie `.env.example` vers `.env` que pour le mode vidéo en direct avec un serveur TURN.

## Roadmap

### Déjà fait
- [x] Partage d'écran par lien avec WebRTC et signalisation WebSocket.
- [x] Shell bureau Electron et partage Android en arrière-plan.
- [x] App Android transformée en console hôte (liens Partager / Regarder / Arrêter).
- [x] Découverte du serveur sur le Wi-Fi, choix Même Wi-Fi / N'importe où.
- [x] Mode captures JPEG par défaut, qui fonctionne entre réseaux différents.

### Prochaines étapes
- [ ] Tester le mode captures sur de vrais téléphones Android et différents réseaux.
- [ ] Rendre l'adresse publique stable (tunnel nommé ou serveur hébergé) au lieu d'une adresse qui change à chaque redémarrage.
- [ ] Fiabiliser la découverte Wi-Fi (QR code affichant l'adresse locale en secours).
- [ ] Partage natif iOS (Broadcast Upload Extension), aujourd'hui seulement à l'état de plan.
- [ ] Sessions persistantes au redémarrage du serveur.
