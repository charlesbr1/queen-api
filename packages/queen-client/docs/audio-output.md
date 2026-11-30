# Sortie audio stéréo publique

L’API place la parole à gauche ou à droite sans changer le fichier audio, le PCM préparé, les phonèmes, les poses de bouche ni leur horloge. Les voix peuvent rester encodées en Opus mono. La position est choisie par l’application à partir du portrait affiché, indépendamment de son regard ou de sa rotation.

## Parole du portrait

```ts
import { QueensPortraitPlayer } from '@cercle/queen-client';

const player = await QueensPortraitPlayer.load(canvas, parts);
player.setAudioPan(.2); // -1 : gauche ; 0 : centre ; +1 : droite
// Depuis le geste d’écoute de l’utilisateur :
const playback = await player.playSpeech(prepared);
// Le portrait change de position pendant cette même lecture :
player.setAudioPan(-.15);
await playback.finished;
await player.dispose();
```

`setAudioPan(pan)` reçoit un nombre fini entre −1 et +1, sinon il lève `RangeError`. Il ne démarre aucun son, ne crée aucun contexte audio avant l’écoute, et ne modifie pas le débit. Une valeur peut être choisie avant ou pendant la lecture ; les gains rejoignent la cible en 150 ms (`QUEENS_AUDIO_PAN_RAMP_SECONDS`). Sans demande de position non nulle, la connexion historique vers la destination reste exactement la même.

Le déplacement utilise une **balance**, avec un gain unitaire au centre. À droite, seul le canal gauche baisse : `gauche = 1 − pan`, `droite = 1`. À gauche, seul le canal droit baisse : `gauche = 1`, `droite = 1 + pan`. Aucun canal n’est amplifié et aucun écrêtage n’est ajouté. Ce choix évite la baisse de 3 dB au centre d’un panner à puissance constante, ainsi que l’amplification requise pour la compenser. Avec une voix mono et un panoramique de ±0,28, la puissance stéréo totale baisse d’environ 1,2 dB ; le recentrage restitue progressivement le niveau d’origine. Un casque rend cet effet plus perceptible que les haut-parleurs rapprochés d’un téléphone. Pour une direction discrète, l’application peut limiter sa cible à ±0,28 sur ordinateur et ±0,12 sur mobile.

Une sortie déjà stéréo conserve ses canaux gauche et droit. La balance ne fabrique ni distance, ni réverbération. Elle ne garantit pas un volume perçu constant. Le centre du graphe conserve les gains d’origine ; le retour au centre depuis une position latérale suit la même rampe de 150 ms, sans changement de chemin audio.

## Élément média existant

```ts
import { QueensMediaAudioOutput } from '@cercle/queen-client';

const output = new QueensMediaAudioOutput(audio, {
  onFault(error) { afficherErreur(error.message); },
});
output.setAudioPan(.2);
// Appelé depuis le bouton d’écoute, avant le play du même élément :
await output.resume();
await audio.play();

// Audio seul ou portrait désormais au centre :
output.setAudioPan(0);
// Au démontage :
audio.pause();
await output.dispose();
```

`QueensMediaAudioOutput` accepte un `HTMLMediaElement` et l’option facultative `onFault`. Il utilise le même élément : aucune seconde lecture ni horloge n’est créée. `resume()` ne lance pas `play()` et ne change ni `currentTime`, ni `playbackRate`, ni `volume`, ni `muted`, ni l’URL. Le volume et le silence natifs restent effectifs avant la balance. Les mêmes validation de panoramique et rampe que celles du portrait s’appliquent ; `audioPan` expose la cible demandée.

Un seul `MediaElementAudioSourceNode` est créé pour toute la vie de l’élément, même lorsque plusieurs contrôleurs successifs le réutilisent. Le dernier contrôleur ayant repris cet élément possède sa balance. Les éléments capturés partagent un contexte, créé à la première reprise ; quand le dernier contrôleur est disposé après la pause, ce contexte est suspendu pour libérer la sortie matérielle. Le contexte et la source sont conservés pour permettre la réécoute du même élément. `dispose()` est asynchrone et idempotent ; l’instance disposée ne peut plus être utilisée.

Si Web Audio est absent ou ne peut pas démarrer **avant la capture**, `resume()` laisse la lecture native disponible, au centre. Une fois l’élément capturé, fermer son contexte ne restaurerait pas sa sortie native : un échec de reprise est donc rejeté explicitement pour l’interface d’erreur de l’application. Une interruption pendant l’écoute met le véritable média en pause avant d’appeler `onFault` ; sans cet observateur, l’élément reçoit un événement `error`. La reprise requiert ensuite une nouvelle action de lecture. Aucun redémarrage automatique n’est ajouté.

Utiliser cette sortie dès la première capture de l’élément : Web Audio interdit de capturer deux fois un élément déjà confié à un graphe externe. Les URL média doivent aussi respecter les règles CORS habituelles de Web Audio. Une panne limitée aux nœuds de balance conserve une seule connexion directe à la destination quand elle est disponible.

L’application mesure la position visible du portrait et appelle le setter, par exemple dix fois par seconde et lors des changements de fenêtre ou de défilement. Elle transmet zéro en mode audio seul, pour un portrait masqué ou hors écran. Le SDK ne lit pas le DOM, ne surveille pas le curseur et n’ajoute pas d’autoplay.
