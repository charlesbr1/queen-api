# Parole et animation du visage

[English](speech.md) · **Français**

Le SDK prépare l’articulation à partir de l’audio, de la transcription et, s’ils sont fournis, de repères d’alignement. Il traduit les phonèmes horodatés en poses de parole, lisse les transitions entre sons voisins et affiche ces poses au rythme de la lecture audio. La parole peut piloter l’ouverture et la largeur des lèvres, l’arrondissement, la mâchoire et les contacts disponibles. Le résultat dépend des matériaux et des poses observées dans le portrait.

## Préparer et lire une voix

```ts
import { QueensPortraitPlayer } from '@cercle/queen-client';
import { decodeQueensSpeechContract } from '@cercle/queen-commons/speech';

const player = await QueensPortraitPlayer.load(canvas, { standalone: archiveBytes });
const contract = decodeQueensSpeechContract(speechContractJson);
const prepared = await player.prepareSpeech(audioFile, contract);
const playback = await player.playSpeech(prepared);
await playback.finished;
await player.dispose();
```

`archiveBytes` contient un avatar fourni par l’application. `audioFile` accepte un `Blob`, un `ArrayBuffer`, une vue d’octets ou un `AudioBuffer`. `prepareSpeech` utilise la transcription fournie. Le mode français peut estimer les repères en l’absence d’un alignement phonétique mesuré. L’anglais, l’allemand, l’italien, le portugais brésilien et l’espagnol d’Amérique latine utilisent un alignement phonétique fourni. Un alignement mesuré et correspondant à l’audio est particulièrement utile pour les rendus en gros plan.

Pour une synchronisation mesurée, l’application fournit l’audio, sa transcription et les repères correspondants obtenus auprès d’un outil externe d’alignement ou de synthèse vocale. Transmettez ces repères dans `wordAlignment` à `prepareSpeech`, ou utilisez le contrat de parole partagé comme dans l’exemple. Les repères suivent une horloge canonique à 16 kHz, quelle que soit la fréquence d’échantillonnage du fichier audio. Utilisez `phoneTiming: 'interval'` pour les intervalles phonétiques mesurés et `phoneTiming: 'emission'` pour les positions d’émission CTC. Lancez la lecture après un geste de l’utilisateur dans le navigateur.

## Composer le visage

- `QueensPortraitPlayer` coordonne le rendu et la lecture de la parole.
- `QueensStablePortrait` permet à l’application de piloter le rendu image par image.
- `setHeadMotionState` associe pose, regard, clignement et expression à la pose de parole. L’application peut fournir ces commandes ou utiliser le contrôleur de présence fourni.

Consultez l’[exemple client typé](../packages/queen-client/examples/portrait.ts) pour charger, faire parler et libérer le lecteur. Le [guide de génération](generation.fr.md) détaille le parcours de la photo à l’avatar.
