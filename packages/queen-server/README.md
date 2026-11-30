# @cercle/queen-server — Queen 1

Bibliothèque ESM Node de préparation vocale. L’application appelle les fonctions dont elle a besoin après avoir importé le paquet.

| Exports | Usage |
| --- | --- |
| `speechSynthesisText` | Préparer le texte multilingue destiné à la synthèse. |
| `ensurePcm16WavTerminalSilence` | Garantir le silence terminal nécessaire dans un WAV PCM16. |
| `encodeTtsWebmOpus`, `TTS_DELIVERY_CONTENT_TYPE` | Encoder la livraison WebM/Opus. |
| `ttsSegmentEntryPaths`, `readTtsSegmentEntry`, `publishTtsSegmentEntry`, `publishTtsSegmentAlignment`, `removeTtsSegmentEntry` | Lire et publier les entrées vocales et leurs alignements. |
| `recoverOrRemoveIncompleteTtsEntry` | Traiter une entrée de cache incomplète. |
| `KeyedSingleflight` | Dédupliquer une opération simultanée par clé. |
| `HttpInputError`, `assertLocalJsonRequest` | Valider une requête JSON locale. |

```js
import { speechSynthesisText } from '@cercle/queen-server';
const text = speechSynthesisText('Mon numéro est 0123456789.', 'fr');
```

Seule la racine du paquet est exportée. L’export navigateur vaut `null` : garder cette bibliothèque côté Node. Les signatures exactes sont distribuées dans `dist/index.d.ts`.

Les modules `python/queens_forced_aligner_server.py` et `python/queens_pronunciation.py` sont accompagnés de `python/requirements-speech.txt`. Ils servent à aligner mots et phonèmes sur un audio ; leur environnement et leurs modèles sont à installer séparément. Le dictionnaire partagé se trouve dans `dist/speech-digit-readings.json`.

Depuis la racine, utilisez `npm run build` pour construire les trois bibliothèques. Voir l’[API cliente](../../docs/client-api.fr.md), les [pistes audio](../../docs/speech.fr.md) et le [générateur de portraits](../../docs/generation.fr.md).
