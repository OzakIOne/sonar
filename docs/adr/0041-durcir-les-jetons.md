# ADR-0041 — Durcir les jetons d'API

Statut : accepté le 24 décembre 2026, à la demande du propriétaire du projet. Complète l'[ADR-0040](0040-jetons-api-personnels.md), dont il corrige la conséquence « un jeton volé en crée d'autres, qui lui survivent ». Porte à double sens : annuler `25_token_security` efface le journal et révoque les jetons créés par un autre jeton, par la clé du serveur ou limités à des réseaux, pour qu'aucun ne gagne des droits.

## Contexte

Toute l'API s'ouvre à un jeton `full` et à `SONAR_API_TOKEN`. Un jeton ou une session volés pouvaient donc fabriquer un accès sans fin, et rien ne montrait au propriétaire ce qui s'était passé.

## Décision

1. **Un jeton créé par un jeton en est l'enfant.** Il expire au plus tard avec lui, meurt avec lui et reste dans ses réseaux. Un jeton créé avec `SONAR_API_TOKEN` garde l'empreinte de cette clé et meurt si elle change, est coupée ou perd la portée du jeton.
2. **Une session prouve le mot de passe** pour créer un jeton `full`. Un jeton n'a rien à prouver, sinon un script devrait garder le mot de passe ; la règle 1 le borne.
3. **Un journal de sécurité par compte** : jetons, mots de passe, comptes, fédération, clé du serveur. Chaque ligne dit qui a agi, avec quel jeton et depuis quelle adresse. Personne ne peut l'effacer ; il dure 365 jours. L'événement est écrit dans la transaction de l'action.
4. **Des alertes** en viennent : jeton créé, utilisé depuis une nouvelle adresse, refusé depuis une adresse interdite. S'y ajoutent les jetons qui expirent sous 7 jours. Marquer une alerte comme vue demande une session, seule exception avec la déconnexion : un jeton volé ne cache pas sa trace.
5. **`SONAR_API_TOKEN` se borne** par `SONAR_API_TOKEN_SCOPE` (plafond) et se réduit ou se coupe dans les réglages.
6. **Un jeton peut être limité à des réseaux** (adresses ou CIDR).
7. **Vingt jetons faux et différents** depuis une adresse en 15 minutes bloquent tout jeton venant d'elle. On compte des jetons différents, car un script qui répète un jeton révoqué n'est pas une attaque et ne doit pas couper les autres. Un jeton inconnu envoyé à côté d'une session valide compte aussi : la session répond, mais un membre connecté ne peut pas deviner la clé du serveur sans limite.

## Conséquences

- Les jetons existants gardent leurs droits, sans parent ni réseau.
- Le journal contient des adresses IP. Chaque compte ne voit que le sien ; le propriétaire ne lit pas celui des membres. Le supprimer avec le compte est automatique.
- Derrière un proxy absent de `SONAR_TRUSTED_PROXIES`, toutes les adresses sont celle du proxy : réseaux, alertes et blocage n'ont alors pas de sens par client.
- Une session volée peut encore créer un mot de passe Subsonic ou un jeton `read` ou `write`. Le journal le montre.

## Alternatives écartées

- **OAuth, JWT, signature des requêtes** : beaucoup de mécanique, aucun gain pour un serveur familial dont les jetons sont opaques et révocables.
- **Demander le mot de passe à un jeton** : obligerait les scripts à le garder.
- **Bloquer dès N échecs, même identiques** : un script oublié couperait toute la maison.
