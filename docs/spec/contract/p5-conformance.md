# Scénarios de conformité P5

Ce plan accompagne [S10-001](../../tickets/S10-001-social-contract.md). Les scénarios HTTP sont à brancher sur le backend de test après le gel du contrat. Des tests de schéma seuls ne prouvent ni la convergence ni les permissions.

## Acteurs

Préparer une base isolée avec trois comptes : l'hôte, l'invité et un tiers. Pour chaque acteur, ouvrir une vraie session avec son propre cookie et son jeton CSRF. Les comptes supplémentaires viennent des fixtures, jamais d'une route de test déployée.

## Salon

| Cas | Observation attendue |
| --- | --- |
| Créer et accepter | L'hôte crée le salon. Avant acceptation, le destinataire ne voit qu'un aperçu privé de l'invitation. Après acceptation, les deux comptes lisent la même file. |
| Protéger l'invitation | Un tiers avec les identifiants ne peut ni accepter, ni lire, ni modifier. Un compte anonyme est refusé. Un jeton CSRF absent ou invalide n'autorise aucune mutation. |
| Retrouver un salon | Dans une nouvelle session sans identifiant local, l'hôte et l'invité retrouvent les identifiants nécessaires pour fermer, quitter ou révoquer. Le tiers ne voit rien. |
| Protéger l'annuaire | Créer avec un nom connu, inconnu ou identique à l'émetteur renvoie le même statut et la même forme à l'émetteur. Son aperçu n'expose aucun identifiant du destinataire. |
| Distinguer les occurrences | Ajouter deux fois la même piste avec des opérations distinctes. Déplacer puis retirer une occurrence ; l'autre ne bouge pas. |
| Départager deux écritures | Faire modifier une même version par les deux membres. Un seul changement s'applique. L'autre client reçoit un conflit, relit la file et peut réessayer sur la bonne version. |
| Rejouer sans doublon | Répéter une mutation réussie, même après une nouvelle version. L'état n'évolue pas une deuxième fois. Réutiliser la clé avec un autre corps échoue. |
| Refuser une édition invalide | Une piste absente, une ancre inconnue ou une file pleine est refusée. La version et l'ordre restent intacts. |
| Consommer côté hôte | L'hôte se réserve la prochaine entrée par une mutation versionnée avant de la jouer localement. Un conflit empêche le démarrage jusqu'à relecture. Le navigateur invité ne lance jamais l'audio du salon. |
| Expirer, révoquer ou fermer | Une invitation non utilisée expire. Le retrait ou le départ retire aussitôt la lecture et les mutations à l'invité, même avec une clé d'idempotence déjà utilisée. La fermeture retire la file aux deux comptes. |

## Fusion de goûts

| Cas | Observation attendue |
| --- | --- |
| Séparer les consentements | Accepter un salon ne rend visible aucun résultat de goûts. Le calcul reste indisponible après le premier consentement. Seul le destinataire peut donner le second. |
| Signal insuffisant | En dessous de cinq favoris disponibles pour un des deux comptes, le résultat ne contient ni score ni liste de pistes. |
| Score et sélection | Sur jeux connus, vérifier le pourcentage arrondi, y compris 0 et 100, l'ordre global déterministe et le maximum de deux favoris communs et deux exclusifs par compte, jusqu'à six titres sans doublon. Les pistes manquantes ne comptent pas. La réponse ne contient ni attribution ni historique. |
| Révoquer | Chacun des deux comptes retrouve ses consentements depuis une nouvelle session sans identifiant local, puis peut retirer son accord. Après la révocation, une nouvelle lecture ne renvoie aucun résultat, même si les mêmes personnes sont encore dans le salon. |
| Protéger les résultats | Aucun tiers ne lit l'invitation, le score ou les titres. Les réponses privées ne doivent pas être mises en cache par un intermédiaire. |

La suite doit aussi vérifier l'égalité de `GET /openapi.json` avec le contrat gelé. Une réussite Effect ne prouve pas la conformité Go.
