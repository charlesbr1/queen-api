# API HTTP locale

[English](http-api.md) · **Français**

Le serveur HTTP exécute le générateur configuré et écoute sur `127.0.0.1`. Chaque travail référence une photo déjà présente sur le système de fichiers du serveur, par son chemin absolu. La démo navigateur peut utiliser la même API depuis une origine explicitement autorisée.

## Démarrer le serveur

Terminez la [configuration du générateur](generation.fr.md) avant de soumettre un travail. Préparez un fichier de jeton appartenant au compte qui lance le serveur, avec le mode `0600`. Cette commande crée un jeton hexadécimal de 64 caractères sans l’afficher.

```sh
mkdir -p .queen-local
(umask 077; node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > .queen-local/token)
npm run generator:api -- --manifest /chemin/manifest.local.json \
  --token-file .queen-local/token --port 8787 \
  --allowed-origin http://127.0.0.1:4173
```

Les requêtes de travail utilisent l’en-tête `Authorization: Bearer <jeton>`. L’origine autorisée doit correspondre exactement à celle de la page. Le port `0` choisit un port local disponible.

## Travaux de génération

| Requête | Résultat |
| --- | --- |
| `POST /jobs` | Reçoit le JSON `{"photo":"/chemin/absolu/portrait.jpg"}` avec `Content-Type: application/json`. Renvoie `202`, l’identifiant du travail et son URL de suivi. |
| `GET /jobs?limit=…&before=…` | Liste les travaux conservés avec une pagination bornée. |
| `GET /jobs/{id}` | Donne l’état, la progression filtrée, puis l’URL, la taille et l’empreinte du résultat quand il est disponible. |
| `DELETE /jobs/{id}` | Annule un travail en attente ou demande l’arrêt d’un travail actif. |
| `GET /jobs/{id}/queen` | Télécharge le résultat binaire lorsqu’une archive diagnostique vérifiée est disponible. |

La file peut signaler les états `queued`, `running`, `cancelling`, `cancelled` et `failed`. Le générateur complet renvoie l’état `diagnostic` et un objet `output` quand l’archive peut être téléchargée. L’archive a alors passé les contrôles de structure et d’intégrité. Ouvrez-la dans le lecteur pour examiner le rendu.

Le serveur borne les nouvelles admissions et les lectures simultanées. Au téléchargement, il vérifie à nouveau la taille de l’archive et son SHA-256. Le client d’exemple vérifie ces deux valeurs avant de remettre les octets au SDK. Les travaux et leurs entrées restent dans les répertoires locaux de la recette. [Exemple de client HTTP](../examples/browser/jobs.mjs) · [Guide de génération](generation.fr.md)
