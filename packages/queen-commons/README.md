# @cercle/queen-commons — Queen 1

Contrats ESM communs au navigateur et au serveur, sans dépendance npm ni API Node.

- `/speech` : langues, segmentation, alignements et contrat de parole.
- `/archive` : lecture du conteneur binaire, intégrité du répertoire et décodage des blocs.
- La racine réexporte ces deux ensembles.
- Les sous-chemins `/internal/…` explicitement déclarés servent aux paquets du workspace ; les applications utilisent les entrées publiques ci-dessus.

```ts
import {
  parseQueenContainerV2,
  verifyQueenContainerDirectoryV2,
  decodeQueenContainerChunkV2,
} from '@cercle/queen-commons/archive';

export async function verify(bytes: Uint8Array) {
  const container = parseQueenContainerV2(bytes);
  await verifyQueenContainerDirectoryV2(container);
  for (const chunk of container.chunks) await decodeQueenContainerChunkV2(chunk);
}
```

Ce contrôle applique les règles du conteneur générique aux blocs. Sa limite de compression est distincte de l’exception bornée du lecteur de portraits ; les deux sont précisées dans le guide du format. Le client valide aussi les données du portrait avant rendu. Voir le [format `.queen`](../../docs/format.fr.md) et l’[API cliente](../../docs/client-api.fr.md). Construction depuis la racine : `npm run build -w @cercle/queen-commons`.
