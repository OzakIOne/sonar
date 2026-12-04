# Prototypes S2 — console dense

Trois variantes **jouables** du client, servies par le backend réel (mêmes cookies, même stream), données de démonstration réalistes. Elles sont jetables : une seule sera retenue, le reste part à la poubelle.

| Fichier | Direction | Ce qu'on teste |
| --- | --- | --- |
| `s2-a-console.html` | Console dense (choix initial) | table + inspecteur + palette ⌘K, navigation clavier |
| `s2-b-curation.html` | Curation avant tout | barre de facettes, filtres sauvegardés, panneau de règle de playlist |
| `s2-c-lecteur.html` | Lecteur avant tout | téléphone, pochettes, file d'attente, transport |

## Lancer

```bash
# bibliothèque de démonstration (12 pistes de 20 s)
./scripts/demo-library.sh /tmp/sonar-demo/library

SONAR_PROTOTYPES=1 \
SONAR_DATA_DIR=/tmp/sonar-demo/data \
SONAR_DB_PATH=/tmp/sonar-demo/data/sonar.db \
SONAR_INBOX_DIR=/tmp/sonar-demo/library \
SONAR_LIBRARY_DIR=/tmp/sonar-demo/data/library \
SONAR_CACHE_DIR=/tmp/sonar-demo/data/cache \
pnpm --filter @sonar/server-effect server
```

1. `GET /auth/status` → `setupRequired`, créer l'owner avec `POST /auth/setup`, puis `POST /library/scan?wait=true` (session + `X-Sonar-CSRF`).
2. Ouvrir `http://127.0.0.1:8080/prototypes/s2-a-console.html` (puis `-b-`, `-c-`).
3. Se connecter avec le compte owner créé.

`SONAR_PROTOTYPES=1` est obligatoire : sans lui, la route répond 404. Le routeur ne sert que des fichiers plats de `docs/prototypes`, sans sous-dossier.

## Ce qui est démo et ce qui est réel

- **Réel** : login, bibliothèque, recherche, stream audio (`?format=aac`, repli Opus si le navigateur ne décode pas l'AAC), navigation clavier, transport, file d'attente.
- **Démo (S3)** : les chips de tags, la règle de playlist et la provenance sont générées côté client pour montrer la place du modèle. Aucune écriture, aucun faux appel API.

# Prototype P6 — carte du récapitulatif annuel

`p6-recap-card.html` compare trois directions de carte, sur données de démonstration : **A · Story 9:16**, **B · Carré 1:1**, **C · Ticket**. Variante retenue : **A**, la plus partageable et la seule qui tient les deux classements. Le fichier s'ouvre directement dans un navigateur.
