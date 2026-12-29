# S37-001. Enchaîner des pistes en lecture aléatoire

Statut : à faire. Décision : [ADR-0042](../adr/0042-chaines-de-pistes.md). Règles : [S37](../spec/features/S37-chaines-de-pistes.md).

## Objectif

Que deux pistes ou plus, liées par un compte, restent ensemble et dans l'ordre quand le mélange de la file en tire une.

## Travail

1. Contrat : ajouter `TrackChain`, les quatre opérations sur les chaînes, les deux opérations `/api/v1/settings/track-chains` et les erreurs `track_already_chained` et `track_chain_not_found`. Geler le document et régénérer `@sonar/api-client`. Ajouter le terme au domaine.
2. Serveur : ajouter les tables et les colonnes `chain_entry` et `chain_complete` de `user_settings` au schéma logique et une migration additive réversible. Ajouter le repository et ses gardes HTTP. Supprimer la chaîne réduite à moins de deux pistes dans la transaction qui retire une piste.
3. Client, modèle : une fonction pure qui transforme un ordre mélangé en ordre chaîné à partir des chaînes et des deux réglages, utilisée par `shuffledOrder`, `reshuffled` et l'ajout à une file mélangée.
4. Client, lecteur : les réglages « Point d'entrée » (depuis le début ou piste seule) et « Compléter les chaînes », le bouton « Passer l'enchaînement », le toast de lecture manuelle et le lien dans la file.
5. Client, gestion : l'entrée « Enchaîner… » du menu de piste, sa fenêtre et la liste dans Réglages › Lecture. Tout le texte passe par l'i18n.

## Critères d'acceptation

- La migration fonctionne sur une base neuve et sur une base existante, et s'annule sans toucher aux autres tables.
- La conformité couvre la lecture et la mise à jour partielle des réglages avec leurs valeurs par défaut, la création, le remplacement, la suppression répétée, `401`, `403`, `404`, `409` et `422`, ainsi que l'isolation entre deux comptes.
- Supprimer une piste d'une chaîne de deux pistes supprime la chaîne.
- Les tests du modèle couvrent les deux points d'entrée, une piste tirée au milieu, la piste de départ, la complétion activée ou non, deux chaînes dans la même file et le retour à l'ordre d'origine.
- Un test navigateur crée une chaîne, mélange une file et voit les pistes s'enchaîner, puis passe l'enchaînement.

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
```

## Hors périmètre

Voir la [spec S37](../spec/features/S37-chaines-de-pistes.md).
