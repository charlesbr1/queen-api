# @cercle/queen-client — Queen 1

Lecteur ESM de portraits autonomes ou en fichiers séparés `.queen`, `.makeup` et `.hair`, avec commandes faciales et parole synchronisée.

Le client compose les matériaux du portrait, y compris les paupières pendant les clignements et les clins d’œil. Les empreintes associent les données du portrait à leur version de géométrie et de rendu.

- `QueensPortraitPlayer` gère chargement, cadence et transport vocal.
- `renderNow()`, le redimensionnement et la reprise du rendu appliquent immédiatement la parole courante ou la dernière articulation manuelle, sans attendre une image d’animation.
- `QueensPortraitHost` partage un lecteur entre vues successives.
- L’option `composition` de `load`/`acquire` et `setComposition(factory)` composent des effets et le portrait sur ce même contexte GPU, dès la première image, avec une texture interne et la cadence du player.
- `QueensStablePortrait` fournit le rendu manuel et la préparation des données.
- `QueensMediaAudioOutput` accompagne un transport HTML existant.
- `createPresenceController` compose la présence avec les commandes du visage.

Documentation : [API et cycle de vie](../../docs/client-api.fr.md), [format `.queen`](../../docs/format.fr.md), [audio et pistes](../../docs/speech.fr.md). Exemple : [portrait.ts](examples/portrait.ts).

Depuis la racine, `npm run build` construit les paquets et `npm run test:sdk` exécute les tests portables. Le module ESM et ses types sont générés dans `dist`. Le sous-chemin `@cercle/queen-client/photo-body` expose le lecteur du corps photographique.
