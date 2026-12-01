import { defineCatalog } from "../define-catalog.ts";

export const tagsCatalog = defineCatalog({
  fr: {
    "tags.add": "Ajouter un tag",
    "tags.remove": "Retirer {tag}",
    "tags.inherited": "hérité de {source}",
    "tags.source.album": "l'album",
    "tags.source.artist": "l'artiste",
    "tags.source.track": "la piste",
    "tags.provenance.auto": "auto",
    "tags.provenance.import": "importé",
    "tags.none": "Aucun tag pour l'instant.",
    "tags.emptyCatalog": "Aucun tag disponible. Crée-en un dans Tags.",
    "tags.loadFailed": "Impossible de charger les tags.",
    "tags.saveFailed": "Les tags n'ont pas pu être enregistrés. Rien n'a changé.",
  },
  en: {
    "tags.add": "Add a tag",
    "tags.remove": "Remove {tag}",
    "tags.inherited": "inherited from {source}",
    "tags.source.album": "the album",
    "tags.source.artist": "the artist",
    "tags.source.track": "the track",
    "tags.provenance.auto": "auto",
    "tags.provenance.import": "imported",
    "tags.none": "No tag yet.",
    "tags.emptyCatalog": "No tags available. Create one in Tags.",
    "tags.loadFailed": "Could not load tags.",
    "tags.saveFailed": "Tags could not be saved. Nothing changed.",
  },
});
