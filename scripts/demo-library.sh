#!/usr/bin/env bash
set -euo pipefail

root="${1:-/tmp/sonar-demo/library}"
ffmpeg_bin="${SONAR_FFMPEG:-ffmpeg}"
mkdir -p "$root"
index=0
while IFS='|' read -r album artist title track; do
  index=$((index + 1))
  directory="$root/$artist/2024 - $album"
  mkdir -p "$directory"
  "$ffmpeg_bin" -v error -f lavfi -i "sine=frequency=$((300 + index * 40)):duration=20" \
    -c:a aac -b:a 128k \
    -metadata "title=$title" -metadata "artist=$artist" -metadata "album=$album" \
    -metadata "album_artist=$artist" -metadata "track=$track" \
    -metadata "date=2024-05-21" -metadata "genre=Rap FR" \
    -y "$directory/$(printf '%02d' "$track") $title.m4a"
done <<'TRACKS'
Nuit Blanche|QB9|Nuit Blanche|1
Nuit Blanche|QB9|Salle Commune|2
Nuit Blanche|QB9|Ça va|3
Salle Commune|Étienne|Matin|1
Salle Commune|Étienne|Train|2
Late Night Drive|The Midnight|Drive|1
Late Night Drive|The Midnight|Neon|2
Late Night Drive|The Midnight|Roads|3
Mixtape|Nekfeu|Tempête|1
Mixtape|Nekfeu|Ciel|2
Mixtape|Nekfeu|Zone|3
Sessions|Alpha Wann|Vibe|1
TRACKS
printf 'generated %s tracks in %s\n' "$index" "$root"
