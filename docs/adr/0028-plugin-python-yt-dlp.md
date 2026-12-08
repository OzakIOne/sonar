# ADR-0028 — Un plugin Python derrière uv

Statut : accepté le 8 décembre 2026. Porte à double sens : supprimer le plugin ne touche ni le serveur ni le contrat, et remplacer uv par un autre gestionnaire ne touche que les deux modules qui l'appellent, `src/runner.ts` et `src/jobs.ts`.

## Contexte

Le système de plugins charge des modules TypeScript dans le processus du serveur et n'expose que des actions nommées, appelées en série dans la requête HTTP. yt-dlp est l'inverse : un projet Python qui suit les sites en continu, avec des centaines d'extracteurs et des post-traitements `ffmpeg`. Deux contraintes en découlent.

1. Réécrire yt-dlp en TypeScript, comme le portage de streamrip, reviendrait à maintenir une copie d'un projet qui change chaque semaine ; streamrip est un cas différent, son périmètre est stable.
2. Appeler un `yt-dlp` installé sur la machine rendrait le plugin non reproductible : la version dépendrait de l'hôte, et l'image Docker n'en embarque aucune.

Le host, lui, ne peut pas tenir une action de plusieurs minutes : les actions d'un plugin s'exécutent en série, et une requête ne doit pas attendre un téléchargement.

## Décision

1. Un plugin = un adaptateur TypeScript mince (schémas, configuration, cycle de vie) plus un paquet Python dans `plugins/yt-dlp/python/`, déclaré par `pyproject.toml` et figé par `uv.lock`.
2. uv est le seul gestionnaire : il installe son interpréteur et l'environnement dans `$SONAR_DATA_DIR/plugins/yt-dlp/`, jamais dans le dépôt, et `uv run --frozen --no-dev` garantit que la version exécutée est celle du lock.
3. Le contrat entre les deux langages est un protocole JSON : requête sur stdin, événements sur stdout, dernier événement `result` ou `error`. Les commandes courtes (`info`, `search`, `doctor`) utilisent ce protocole ; `download` reçoit un répertoire et écrit `progress.json` et `result.json`, ce qui survit à un redémarrage du serveur.
4. L'adaptateur ne duplique aucune connaissance de yt-dlp : il valide, persiste, borne la concurrence et relaie. La normalisation des métadonnées, les options de post-traitement et le choix des fichiers vivent en Python, testés par pytest.
5. Les fichiers arrivent dans `SONAR_INBOX_DIR`, balisés par yt-dlp, et le scan existant les ingère. Aucune route, aucun schéma, aucune migration.

## Conséquences

- Le coût d'ajout d'un autre outil Python est faible : un second `pyproject.toml` et le même protocole. Le coût d'ajout d'un outil TypeScript reste nul.
- L'image serveur doit embarquer `uv`, sinon `doctor` répond `uv_missing`. Le volume de données porte l'environnement Python (quelques dizaines de Mo) et l'interpréteur téléchargé au premier lancement.
- Le premier `doctor` demande du réseau vers PyPI ; les suivants sont locaux.
- Le plugin dépend de `ffmpeg` pour l'extraction audio et les tags, comme la transcodification du serveur.
- Deux langages dans un même dépôt : chaque côté a ses tests (`pytest` pour le Python, Vitest pour l'adaptateur), et `pnpm check` ne couvre que le second. Le ticket porte donc la commande qui exécute les deux.

## Alternatives écartées

- **Porter yt-dlp en TypeScript** : périmètre mouvant, des centaines d'extracteurs, et une régression silencieuse à chaque changement de site.
- **Appeler un `yt-dlp` du `PATH`** : non reproductible, absent de l'image Docker, et la version devient une variable cachée de chaque bug.
- **`uvx yt-dlp` sans paquet** : supprime le lock et notre normalisation, et laisse la CLI décider de la sortie au lieu d'un protocole stable.
- **Exécuter yt-dlp dans l'action HTTP** : une requête de plusieurs minutes, sérialisée avec les autres actions du plugin.
- **Passer par Pyodide ou un interpréteur embarqué** : pas d'accès réseau et `ffmpeg` sous cette forme, pour un gain nul.
