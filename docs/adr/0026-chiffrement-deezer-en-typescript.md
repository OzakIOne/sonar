# ADR-0026 — Déchiffrement Deezer en TypeScript plutôt qu'avec le fournisseur OpenSSL legacy

Statut : accepté (2026-12-07)

## Contexte

Deezer sert ses fichiers chiffrés en Blowfish-CBC, préfixés par une bande `BF_CBC_STRIPE`. Le portage de streamrip utilise `node:crypto` et `createDecipheriv("bf-cbc", …)`. Node 24 embarque OpenSSL 3, où `bf-cbc` a quitté le fournisseur par défaut : l'appel ne rend pas un résultat faux, il lève `ERR_OSSL_EVP_UNSUPPORTED` avant toute lecture. Télécharger depuis Deezer était donc mort, pas dégradé, et le test qui couvrait le chemin ne l'a pas vu parce qu'il ne déchiffrait rien.

Trois sorties existaient.

1. **Activer le fournisseur legacy au démarrage du serveur** : `--openssl-legacy-provider` dans `NODE_OPTIONS`, ou `OPENSSL_CONF` pointant sur une configuration qui charge `legacy.dll`. Coût : un drapeau de sécurité qui vaut pour tout le processus, donc pour TLS et pour tout le reste de l'application, et qui change de forme selon la plateforme d'OpenSSL empaquetée (macOS, Debian, Alpine/musl).
2. **Déléguer à une image Docker avec OpenSSL 1.1 ou un fournisseur legacy** : une dépendance d'exécution, un conteneur de plus à opérer, et un déchiffrement qui ne peut plus tourner dans le même processus que le reste du pipeline, donc un protocole de transfert de fichiers pour ce seul besoin.
3. **Réimplémenter Blowfish-CBC en TypeScript**, sans dépendance.

Blowfish est un algorithme public, figé, sans paramètre exotique : deux boîtes S de 256 entrées de 32 bits et dix-huit sous-clés dérivées par le même mélange. Il n'y a rien à concevoir, seulement à recopier correctement, et les vecteurs de test du standard permettent de le prouver hors ligne.

## Décision

1. **Blowfish-CBC vit en TypeScript dans `plugins/streamrip/src/blowfish.ts`.** Aucun `NODE_OPTIONS`, aucun fournisseur à charger, aucun conteneur : le déchiffrement reste dans le processus et dans le même canal d'erreur typé que le reste du pipeline.
2. **La preuve est un vecteur connu, pas un aller-retour.** Les tests chiffrent un clair avec `openssl enc -bf-cbc` (LibreSSL) puis exigent que le déchiffreur le rende exactement, en ECB sur un bloc et en CBC sur plusieurs. Un test qui déchiffre ce qu'il vient de chiffrer passerait sur une implémentation fausse des deux côtés.
3. **La dérivation de clé suit l'amont à la lettre** : `int(md5[i], 16) ^ int(md5[i + 16], 16) ^ ord(secret[i])`, puis la bande `BF_CBC_STRIPE` est consommée par blocs de 2048 octets avec l'IV `00…07` figé par le protocole Deezer, et un reliquat non multiple de huit est une erreur, jamais une boucle.
4. **Une dépendance de cryptographie n'entre pas pour ce besoin.** `crypto-js`, `node-forge` ou `@noble/ciphers` apporteraient Blowfish avec bien plus de surface ; la règle maison exige de toute façon une justification écrite par dépendance, et la ligne à justifier serait plus longue que la table à recopier.

## Conséquences

- Environ trois cents lignes de constantes à maintenir, et une revue qui doit porter sur les vecteurs de test plutôt que sur la forme du code. Les tests de `downloadable.test.ts` sont la garde : sans eux, la table n'est qu'une affirmation.
- Aucune variation de plateforme : le même octet sort sur macOS, sur Debian et dans l'image de production, ce que les trois autres options ne garantissaient pas.
- Le coût par piste est plus élevé qu'un déchiffreur natif. Il est négligeable devant le téléchargement et la conversion, et il reste sur le fil d'exécution du téléchargement, sans changement de contexte.
- Rendre la décision réversible est trivial : remplacer l'import par `createDecipheriv` le jour où une dépendance de cryptographie justifiée entre dans le dépôt. Les tests restent valables, seule la provenance du clair change.
- Le chemin MQA de Tidal reste sur `node:crypto` avec AES-128-CTR, qui est, lui, dans le fournisseur par défaut : ce ticket-là est un bogue de longueur d'IV, pas un choix de plateforme.
