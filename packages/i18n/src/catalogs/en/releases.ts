import type { Translation } from "../../define-catalog.ts";
import type { releasesCatalog as French } from "../fr/releases.ts";

export const releasesCatalog: Translation<typeof French> = {
  "releases.title": "New releases",
  "releases.upcoming": "Upcoming",
  "releases.recent": "Recent releases",
  "releases.empty": "No recent or upcoming release for the artists you follow.",
  "releases.noFollows": "You don't follow any artist yet. Open an artist page and click Follow.",
  "releases.noProvider":
    "This server has no release source that answers (MusicBrainz or Lidarr). Your follows are kept.",
  "releases.followed": "Followed artists",
  "releases.pending": "Searching MusicBrainz: {names}",
  "releases.ambiguous": "Several artists share this name, their releases are not shown: {names}",
  "releases.notFound": "Not found: {names}",
  "releases.singles": "Singles ({count})",
  "releases.onlySingles": "There are only singles in this period.",
  "releases.view": "View on MusicBrainz",
  "releases.viewLabel": "View on MusicBrainz: {title}",
  "releases.owned": "In the library",
  "releases.ownedLabel": "In the library: {title}",
  "releases.request": "Request",
  "releases.requesting": "Requesting…",
  "releases.requestLabel": "Request {title}",
  "releases.requestSent": "Request sent to Lidarr.",
  "releases.requestDuplicate": "This release is already in the library.",
  "releases.requestFailed": "The request failed.",
  "releases.requestOwnerOnly": "Only the server owner can request a release.",
  "releases.noDate": "Unknown date",
};
