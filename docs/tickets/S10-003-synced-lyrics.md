# Ticket S10-003 — Paroles synchronisées dans un panneau latéral

Statut : fait. Prouvé par [`lyrics.test.ts`](../../apps/server-effect/src/http/lyrics.test.ts) et [`lyrics-panel.test.ts`](../../apps/web/src/effect-pages/lyrics-panel.test.ts).

## Objectif

Ajouter `GET /api/v1/tracks/{trackId}/lyrics` (fichiers `.lrc` locaux + LRCLIB documenté) et le panneau latéral de paroles synchronisées dans la barre de lecture.

## Hors périmètre

- Édition de paroles.

## Dépendances

- [Spec P2-synced-lyrics](../spec/features/P2-synced-lyrics.md)

## Critères d'acceptation

1. `GET /api/v1/tracks/{trackId}/lyrics`, `LyricLine` et `TrackLyrics` ajoutés dans `docs/spec/contract/openapi.yaml`, `scripts/check-contract.rb` et `@sonar/api-client`.
2. `apps/server-effect/src/library/lyrics.ts` parse le format LRC, résout les `.lrc` locaux en priorité, puis interroge LRCLIB avec timeout 4 s et repli gracieux `source: "none"`.
3. Panneau latéral **Paroles** dans `apps/web/src/effect-pages/player-bar.ts` mettant en évidence la ligne active, permettant le saut temporel au clic, affichant la source, avec libellés i18n FR/EN.
4. Tests unitaires et HTTP (`apps/server-effect/src/http/lyrics.test.ts`, `apps/web/src/effect-pages/player-bar.test.ts`).

## Commande de vérification

```bash
pnpm fmt:check && pnpm lint && pnpm lint:effect && pnpm typecheck && pnpm test apps/server-effect/src/http/lyrics.test.ts apps/web/src/effect-pages/player-bar.test.ts
```
