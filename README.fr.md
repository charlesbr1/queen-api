# Queen API

[English](README.md) · **Français**

Queen API réunit un générateur d’avatars local et un SDK navigateur TypeScript. Le générateur construit un portrait `.queen` affichable à partir d’une image de référence, avec des modèles de génération et des vérifications de qualité. Le SDK anime le visage et synchronise les mouvements des lèvres avec un enregistrement fourni. L’application peut aussi piloter la pose, le regard, les clignements et l’expression.

[Guide de génération](docs/generation.fr.md) · [API HTTP](docs/http-api.fr.md) · [Format](docs/format.fr.md) · [API cliente](docs/client-api.fr.md) · [Parole et animation](docs/speech.fr.md) · [Démo navigateur](examples/browser/)

## Vesper

| Portrait de référence | Rendu du SDK Queen |
| --- | --- |
| <img src="docs/media/vesper-reference.png" alt="Portrait de référence de Vesper de face" width="360"> | <img src="docs/media/vesper-speaking.gif" alt="Visage de Vesper animé par Queen avec des lèvres synchronisées, un clignement et une rotation de tête" width="360"> |

L’image fixe est le frontal retenu pour produire l’avatar de Vesper. Le GIF silencieux a été rendu localement avec le SDK navigateur Queen. Une voix enregistrée et ses repères temporels pilotent les lèvres. Les mouvements de tête et le clignement sont commandés par l’application.

## Fonctionnement

![Architecture de Queen API. Le générateur local prépare les vues mesurées à partir de la photo et écrit une archive Queen vérifiée. Le navigateur associe l’archive, la piste d’articulation issue de la voix et les commandes de pose.](docs/media/architecture.fr.svg)

| Composant | Rôle |
| --- | --- |
| Générateur de portraits | Préparer la référence, acquérir et mesurer les vues et les expressions, calibrer les matériaux et la géométrie, puis encoder et vérifier l’archive. |
| API HTTP locale | Mettre les générations en file, suivre leur progression, les annuler et fournir un résultat vérifié avec sa taille et son SHA-256. |
| SDK navigateur | Afficher un portrait `.queen` en WebGL2, piloter le visage et synchroniser les lèvres et la mâchoire avec la lecture audio. |

La génération et la lecture utilisent des environnements distincts. La chaîne photo native s’appuie sur une configuration macOS et des fichiers de modèles externes. La lecture nécessite un navigateur avec WebGL2, `createImageBitmap` et `OffscreenCanvas`. Le générateur peut conserver des étapes intermédiaires et reprendre un travail avec les mêmes entrées. Une archive vérifiée peut être ouverte dans le lecteur pour contrôler son apparence et son articulation. [Détail de la chaîne](docs/generation.fr.md)

## Démarrage

Utilisez Node.js 26.8.1 et npm. La démo écoute en local et charge un avatar que vous fournissez.

```sh
git clone https://github.com/charlesbr1/queen-api.git
cd queen-api
npm ci
npm run build
npm run demo
```

Ouvrez [127.0.0.1:4173](http://127.0.0.1:4173/) et sélectionnez une archive `.queen` locale. La démo ouvre les portraits autonomes ou les portraits accompagnés de leurs fichiers de maquillage et de coiffure. Les commandes de pose permettent d’examiner le visage avant d’intégrer le lecteur à une application. [Démo navigateur](examples/browser/)

## Générer un avatar

Préparez un manifeste local et installez les outils et poids de la recette. Fournissez une photo PNG, JPEG ou WebP utilisable et choisissez une destination sous le répertoire d’écriture configuré dans le manifeste.

```sh
npm run generate -- --manifest /chemin/manifest.local.json \
  --photo /chemin/absolu/portrait.jpg --subject portrait \
  --output-dir /chemin/racine-ecriture/portrait
```

L’API HTTP lance la même chaîne. Elle reçoit un chemin absolu vers la photo sur la machine qui exécute l’API. Le [guide de génération](docs/generation.fr.md) détaille l’installation et le précontrôle. Le [contrat HTTP](docs/http-api.fr.md) décrit la création de travaux, l’autorisation, le suivi et le téléchargement.

## Animer une voix

Le SDK prépare l’articulation à partir de l’audio, de sa transcription et, s’ils sont fournis, des repères des mots ou des phonèmes. Les phonèmes alignés déterminent les poses de parole sur l’horloge de lecture. Le moteur combine ces poses avec les matériaux de bouche et les commandes de visage de l’application. Un mode français estime les repères en l’absence d’un alignement externe mesuré. Les intervalles phonétiques mesurés suivent une horloge canonique à 16 kHz. [Contrat audio et exemple](docs/speech.fr.md)

## Sources et vérifications

- [`packages/queen-client`](packages/queen-client/) contient le lecteur et le moteur de rendu.
- [`packages/queen-commons`](packages/queen-commons/) contient les contrats partagés d’archive et de parole.
- [`tools/queen-generator`](tools/queen-generator/) contient le générateur et l’API locale.
- Lancez `npm test` pour construire les paquets et exécuter les tests portables.

Les statistiques de langage GitHub portent sur l’intégration du SDK et les contrats partagés. Le moteur de rendu facial utilise JavaScript. La chaîne de génération utilise JavaScript et Python.

## Licence

Le code source de Queen API est distribué sous [licence MIT](LICENSE). Les outils et modèles externes conservent leurs conditions. Les [visuels de Vesper](docs/media/README.md) servent à la présentation. Les archives `.queen` générées restent dans le parcours local.
