# ADR-0034 — Fédération de serveurs par import du catalogue

Statut : accepté le 24 décembre 2026. Porte à double sens : la migration `20_federation` est réversible, et le retour en arrière garde les pistes importées, masquées.

## Contexte

Une bibliothèque peut être répartie sur plusieurs machines qui ne sont pas toujours allumées, par exemple un MacBook et un PC Windows. Chacune fait tourner son serveur Sonar. On veut lire la musique du PC depuis le MacBook tant que le PC est allumé, sans copier les fichiers ni dépendre d'une machine centrale.

## Décision

1. Chaque serveur garde sa base, ses comptes et ses fichiers. Un serveur **lit** un autre avec un jeton que le propriétaire de cet autre serveur a créé. L'accès va dans un seul sens ; on relie dans les deux sens pour la symétrie.
2. Le serveur lecteur **importe le catalogue** du pair sous forme de lignes `tracks` ordinaires, rattachées par `federation_tracks`. Tags, playlists, favoris et écoutes s'y appliquent sans code particulier.
3. Un pair injoignable rend ses pistes `missing`, comme un disque débranché ; son retour les rend disponibles.
4. L'audio reste chez le pair. Le client ne parle qu'à son serveur, qui relaie le flux.
5. Un pair n'exporte que ses fichiers locaux, jamais ce qu'il a importé : il n'y a ni boucle ni transitivité.
6. Un fichier de même empreinte présent localement masque la copie du pair, qui redevient visible si le fichier local disparaît.
7. Le jeton ne donne que la lecture du catalogue, de l'audio et des pochettes. Il est haché chez le pair, chiffré chez le lecteur, jamais journalisé ni renvoyé, et n'est envoyé qu'en HTTPS ou vers une adresse privée. Les redirections ne sont pas suivies.

## Conséquences

- Tags, playlists et favoris **ne sont pas synchronisés** : ceux posés sur le MacBook restent sur le MacBook.
- Tous les comptes du serveur lecteur voient les pistes du pair, comme celles d'un dossier local.
- Un pair s'affiche ou disparaît au bout d'une minute au plus. Une lecture en cours s'arrête si sa machine s'éteint.
- Retirer un pair masque ses pistes et efface son jeton ; les pistes et ce qui s'y rattache restent en base, et reviennent si le même serveur est ajouté de nouveau.
- Lire hors du réseau local demande que le pair soit exposé en HTTPS ou joint par un VPN.

## Alternatives écartées

- **Un serveur unique qui lit des dossiers partagés** : plus simple, mais rien ne marche quand la machine centrale est éteinte.
- **Interroger les pairs à chaque recherche** : chaque liste dépendrait de la machine la plus lente, et une piste distante ne pourrait ni être taguée ni entrer dans une playlist.
- **Copier les fichiers** : double l'espace disque et oblige à gérer les conflits.
- **Synchroniser aussi tags et playlists** : demande une résolution de conflits entre bases, à décider à part.
