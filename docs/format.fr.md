# Format de portrait `.queen`

[English](format.md) · **Français**

Le portrait `.queen` est un fichier binaire de rendu. Il contient les images, la géométrie, le calibrage et les données dont le lecteur a besoin pour animer le visage. La voix et ses repères de parole sont des entrées séparées du lecteur.

## Conteneur et validation

| Champ | Contrat |
| --- | --- |
| En-tête | Enveloppe binaire little-endian en version 2.0, dont la signature commence par `QUEEN\0\r\n`. |
| Répertoire | Un index borné décrit les positions, tailles stockées et logiques, types et empreintes des blocs. Le premier bloc est un manifeste JSON UTF-8. |
| Données | Le manifeste référence la géométrie, les images, les masques et les calibrages du portrait. Les images du lecteur utilisent des blocs WebP. |
| Intégrité | Le lecteur vérifie tailles, alignements, contraintes du manifeste et SHA-256 avant de charger les contenus. L’application choisit une source de confiance. |
| Limites | Le lecteur applique un maximum de 96 Mio ainsi que des plafonds par image, géométrie et taille décodée. |

Les définitions exécutables se trouvent dans le [lecteur de conteneur](../packages/queen-commons/src/buddy/assets/queen-container-v2.ts) et le [décodeur du portrait](../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs). Une archive autonome produite par le générateur se charge avec `{ standalone: archiveBytes }` dans `QueensPortraitPlayer.load` ou `QueensStablePortrait.load`.

Un portrait peut aussi être livré en fichiers séparés `.queen`, `.makeup` et `.hair` facultatif. Les fichiers d’apparence doivent correspondre à la base prévue. Utilisez le chargeur public du SDK pour les appliquer et une version compatible du lecteur pour les archives liées à une empreinte de moteur.

[Démo navigateur](../examples/browser/) · [Parole](speech.fr.md) · [Génération](generation.fr.md)
