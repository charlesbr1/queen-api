# Générer un avatar à partir d’une photo

[English](generation.md) · [Présentation](../README.fr.md)

Queen API assemble un portrait `.queen` autonome et lisible dans le navigateur à partir d’une image originale et d’observations mesurées du même sujet. La photo d’entrée fixe l’identité et le cadrage. Une chaîne native compatible fournit les vues et expressions supplémentaires. Le générateur peut aussi requalifier des observations déjà acquises si leurs reçus sont disponibles. Consulte la documentation du format et du client avant de distribuer une sortie.

## Étapes du générateur

| Étape | Traitement |
| --- | --- |
| Préparation | Décoder la photo, normaliser le cadrage et la couleur, détourer le sujet et mesurer les repères du visage. L’empreinte SHA-256 lie le résultat aux octets sources. |
| Acquisition | Produire ou accepter les photographies natives qui couvrent les angles et les expressions de la recette. Le manifeste déclare le moteur et les limites de calcul. |
| Qualification | Vérifier les angles mesurés, la position des paupières et de la bouche et la provenance des vues. Un refus peut déclencher une reprise bornée. Si la couverture exigée ne peut pas être obtenue, la génération s’arrête. |
| Assemblage | Ajuster la géométrie et recalibrer le visage, les lèvres, les matières buccales et les cheveux. Préparer les textures et les mouvements du client. La fondation du corps est une entrée facultative explicite. |
| Encodage | Encoder les photos et masques, contrôler le filigrane de la recette, écrire le conteneur `.queen` et le relire avec le validateur du client. Le résultat enregistre l’empreinte du fichier et les étapes achevées. |

La sortie a d’abord le statut de diagnostic. Vérifie son rendu dans le client navigateur visé avant de la considérer comme un avatar finalisé.

## Environnement natif

La recette fournie cible macOS avec Apple Vision et un moteur d’image MLX/Metal compatible Apple Silicon. La CLI et la file HTTP utilisent Node 26.8.1 ou une version 26.x ultérieure. Le client navigateur peut ouvrir une archive compatible existante indépendamment de cette installation native.

Le manifeste référence également des environnements Python de traitement d’image et de mesure, des modèles de repérage du visage et de segmentation, le moteur de génération choisi et ses poids, `cwebp` et l’environnement de marquage TrustMark. La liste exacte dépend de la recette. Les [dépendances de marquage](../tools/queen-generator/python/requirements-watermark.txt) et de [mesure des paupières](../tools/queen-generator/python/requirements-eyelids.txt) couvrent deux des environnements Python. Installe et vérifie les autres exécutables et modèles séparément.

Le dépôt distribue du code et des données synthétiques de vérification. Installe les modèles et outils externes selon leurs conditions propres. Garde les photos sources, les poids de modèles, les configurations locales, les jetons et les archives `.queen` générées hors de l’historique Git.

La recette d’exemple fixe le modèle `AbstractFramework/flux.2-klein-4b-4bit` et sa révision. Le manifeste déclare les chemins des exécutables dans `runtime.executables`, les sources et les dépendances dans `runtime.sources` et `runtime.dependencies`, puis les tailles et empreintes attendues des poids dans `runtime.weights`. Il décrit aussi la commande, l’environnement, la politique d’acquisition et le profil de confinement. Les chemins relatifs se résolvent depuis le fichier manifeste.

## Configurer et lancer

1. Installe les outils natifs et les modèles de la recette choisie. Les sources du [mesureur de repères Vision](../tools/queen-generator/scripts/detect_face_landmarks.swift) et du [générateur de masque de personne](../tools/queen-generator/scripts/generate_person_mask.swift) peuvent être compilées avec `swiftc` sous macOS.
2. Copie le [manifeste d’exemple](../tools/queen-generator/config/manifest.example.json) en `tools/queen-generator/config/manifest.local.json`. Garde-le à côté de l’exemple pour conserver la résolution des chemins relatifs.
3. Renseigne `runtime.writeRoot` avec un répertoire privé existant. Adapte les chemins des exécutables, des sources et du profil de confinement, ainsi que l’environnement. Fais correspondre les tailles et empreintes SHA-256 des modèles à la recette documentée, puis vérifie ces fichiers. Les ressources de cadrage et les repères se résolvent également depuis le répertoire du manifeste.
4. Choisis une image PNG, JPEG ou WebP contenant un visage visible. Les limites sont de 20 Mio et de 40 mégapixels. Choisis une sortie sous `runtime.writeRoot`. L’identifiant du sujet accepte au maximum 64 lettres minuscules, chiffres et tirets et doit commencer par une lettre ou un chiffre.

Lance le précontrôle depuis la racine. Il vérifie la recette, les outils, les chemins et les preuves fournies sans acquérir d’image ni de consigne supplémentaire. Le statut `ready` confirme que le précontrôle est terminé. Un résultat bloqué renvoie le code de sortie 2. La qualification des poses et des matières a lieu pendant la génération.

```sh
npm run generate -- \
  --manifest tools/queen-generator/config/manifest.local.json \
  --photo /chemin/absolu/vers/portrait.jpg \
  --subject portrait \
  --output-dir /chemin/absolu/vers/travail/jobs/portrait \
  --check
```

Lorsque la machine, l’entrée et la destination sont prêtes, relance sans `--check`. Le générateur écrit la progression sur stderr et le résultat JSON sur stdout. Le chemin du résultat permet de charger l’archive compilée dans le lecteur navigateur.

`--resume` revérifie un travail précédent. Le générateur peut également recevoir un travail natif et des caches d’observations et de matières buccales authentifiés séparément. Le mode `--cached-only` exige les preuves nécessaires et refuse toute nouvelle acquisition de photographie ou de consigne. Fournis une recette de corps facultative avec `--body-foundation`.

Le [lanceur par lot](../tools/queen-generator/scripts/generate-production.mjs) accepte `--manifest`, `--batch` et `--output-root`. Son JSON d’entrée contient un tableau `portraits` avec `subject`, `photo`, `photoSha256` et `photoBytes` pour chaque élément. Le lanceur journalise l’avancement, reprend les travaux existants et peut attendre un reçu de revue du premier portrait avant de lancer la suite.

## Travaux HTTP locaux

`npm run serve` expose la même chaîne de génération complète. Le serveur écoute sur `127.0.0.1`. Crée un fichier de jeton privé avec le mode `0600` et 32 à 256 caractères ASCII sans espaces.

```sh
npm run serve -- \
  --manifest tools/queen-generator/config/manifest.local.json \
  --token-file /chemin/absolu/vers/jeton-prive \
  --port 8787
```

Les requêtes authentifiées utilisent `Authorization: Bearer TOKEN`. `POST /jobs` reçoit un JSON avec le chemin absolu de la photo **sur la machine du serveur**. Consulte `GET /jobs/ID` pour la progression et télécharge `GET /jobs/ID/queen` après validation. La file exécute les travaux en série et garde leur état public en mémoire pendant la session serveur. Pour un navigateur, passe l’origine exacte à `--allowed-origin`. [Référence de l’API HTTP](http-api.fr.md)

## Vérifier

```sh
npm run generate -- --help
npm run serve -- --help
npm run test:generator
python3 -B tools/queen-generator/python/tests/test_expression_measurements.py
```

Les tests du générateur utilisent des données synthétiques pour exercer la file, l’authentification, la progression, l’annulation, l’intégrité des archives et des étapes de compilation hors ligne. Lance-les après `npm ci` avec `python3` dans ton chemin d’exécution. Les tests HTTP ouvrent des ports de bouclage temporaires. La génération native et son évaluation visuelle se vérifient avec les outils externes et une photo que tu es autorisé à utiliser.
