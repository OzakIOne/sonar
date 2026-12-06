# ADR-0023 — Cache de préchargement privé, distinct du Hors-ligne

Statut : accepté (2026-12-05)

## Contexte

**Garder hors-ligne** est aujourd'hui le seul chemin qui pose des octets audio sur l'appareil : action explicite, visible dans la page Hors-ligne, comptée dans l'usage, verrouillée à la déconnexion (S2-028). Précharger `N` pistes d'avance crée un second ensemble d'octets que la personne n'a pas demandé à conserver, sur une surface publique par nature (navigateur partagé, Cache Storage lisible par l'origine). Sans règle écrite, le préchargement dérive en téléchargement implicite : liste Hors-ligne polluée, usage faussé, données d'un compte laissées derrière une déconnexion.

## Décision

1. **Deux caches, deux contrats** : `sonar-preload-v1` (éphémère, borné, invisible) et `sonar-offline-v1` (explicite, listé, verrouillé). Le préchargement n'écrit jamais dans le cache hors-ligne ; une piste déjà gardée hors-ligne n'est pas recopiée.
2. **Éphémère et borné** : fenêtre + 2 entrées au plus, éviction des plus anciennes, concurrence 1, abandon sur invalidation de file.
3. **Privé** : la déconnexion et le changement de compte purgent `sonar-preload-v1`. Le cache n'est jamais listé dans Hors-ligne, jamais compté dans l'usage affiché, jamais exposé au partage.
4. **Aucune nouvelle surface HTTP** : le préchargement lit `GET /api/v1/download/{trackId}`, exactement ce que fait le Hors-ligne. Le contrat gelé et la conformité ne changent pas.
5. **Réglage client, pas serveur** : la fenêtre vit sous `sonar.player.preload`. Deux navigateurs du même compte peuvent précharger différemment ; aucun état serveur à migrer.

## Conséquences

- Les octets d'albums non gardés transitent sur l'appareil : c'est accepté, borné et purgé à la déconnexion.
- Le quota de l'origine est partagé entre les deux caches ; une écriture qui échoue réduit la fenêtre au lieu d'interrompre la lecture.
- La page Hors-ligne garde une seule signification : ce que la personne a demandé.
- Réversible sans migration : supprimer `sonar-preload-v1` ramène le comportement antérieur.
