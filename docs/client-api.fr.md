# API cliente navigateur

[English](client-api.md) · **Français**

Le paquet navigateur exporte `QueensPortraitPlayer` pour le rendu cadencé et la parole, ainsi que `QueensStablePortrait` pour le rendu manuel. `QueensPortraitHost` permet de conserver un canvas et de partager un lecteur entre plusieurs vues successives. L’application contrôle l’accès aux fichiers et la durée de vie de son canvas.

## Charger un portrait

```ts
import { QueensPortraitPlayer } from '@cercle/queen-client';

const player = await QueensPortraitPlayer.load(canvas, { standalone: archiveBytes }, {
  framesPerSecond: 30,
  onFault(error) { console.error(error); },
});
player.resize(720, 720);

// À appeler au démontage de la vue.
await player.dispose();
```

`archiveBytes` peut provenir d’un sélecteur de fichier ou d’une réponse API de confiance. Pour des parties séparées, utilisez `{ queen, makeup, hair }`. Le champ `hair` est facultatif lorsque le portrait de base contient déjà son apparence. Le chargeur vérifie la compatibilité des parties et les limites du format. Le moteur nécessite WebGL2, `createImageBitmap` et `OffscreenCanvas`. [Format d’archive](format.fr.md)

## Piloter la vue

| Besoin | API publique |
| --- | --- |
| Rendre le visage et jouer la parole | `QueensPortraitPlayer.load`, `prepareSpeech`, `playSpeech` |
| Piloter le rendu avec l’horloge de l’application | `QueensStablePortrait.load`, `setSpeechPose`, `render` |
| Réutiliser un lecteur entre des vues successives | `QueensPortraitHost.acquire` et `lease.release()` |
| Redimensionner ou suspendre une vue | `resize`, `setRenderingActive`, `renderNow` |
| Associer pose, regard et expression | `setHeadMotionState` et `createPresenceController` |
| Remplacer ou précharger un portrait | `replacePortrait` et `preloadPortrait` |

Le contrôleur de présence et la réservation du lecteur ont leur propre durée de vie. Libérez la réservation en fin de vue, détruisez le contrôleur de présence et attendez `dispose()` lorsque le dernier propriétaire a terminé. Le lecteur signale les erreurs via `onFault`. Après une perte du contexte graphique, détruisez le lecteur avant de recharger le portrait sur un canvas utilisable.

[Exemple client typé](../packages/queen-client/examples/portrait.ts) · [Synchronisation audio](speech.fr.md) · [API HTTP](http-api.fr.md)
