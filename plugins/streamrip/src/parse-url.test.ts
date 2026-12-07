import { describe, expect, it } from "vitest";
import {
  PROVIDER_HOSTS,
  extractDeezerDynamicInfo,
  extractQobuzInterpreterId,
  isAppleMusicUrl,
  isLastfmUrl,
  isSpotifyUrl,
  isYoutubeUrl,
  parseUrl,
} from "./parse-url.ts";

describe("parseUrl", () => {
  it("parses a Qobuz album URL behind a locale segment", () => {
    const parsed = parseUrl("https://www.qobuz.com/fr-fr/album/rumours/0603497941032");
    expect(parsed?.source).toBe("qobuz");
    expect(parsed?.mediaType).toBe("album");
    expect(parsed?.itemId).toBe("0603497941032");
    expect(parsed?.rawUrl).toBe("https://www.qobuz.com/fr-fr/album/rumours/0603497941032");
  });

  it("parses a Tidal UUID playlist id whole", () => {
    const parsed = parseUrl(
      "https://tidal.com/browse/playlist/8f1d5c2a-1b34-4d0e-9a1f-3c2b1a4d5e6f",
    );
    expect(parsed?.mediaType).toBe("playlist");
    expect(parsed?.itemId).toBe("8f1d5c2a-1b34-4d0e-9a1f-3c2b1a4d5e6f");
  });

  it("ignores a provider URL that sits in another host's query", () => {
    expect(parseUrl("https://example.com/album/123?x=https://open.qobuz.com/album/999")).toBeNull();
    expect(parseUrl("https://open.qobuz.com/album/999")?.itemId).toBe("999");
  });

  it("ignores a provider URL that sits in another host's path", () => {
    expect(parseUrl("https://example.com/https://open.qobuz.com/album/999")).toBeNull();
    expect(parseUrl("https://example.com/open.qobuz.com/album/999")).toBeNull();
  });

  it("ignores lookalike hosts", () => {
    expect(parseUrl("https://open.qobuz.com.evil.test/album/999")).toBeNull();
    expect(parseUrl("https://qobuz.com@evil.test/album/999")).toBeNull();
    expect(parseUrl("https://evil.test/?u=qobuz.com/album/999")).toBeNull();
  });

  it("renders no id when the URL stops at the media type", () => {
    expect(parseUrl("https://www.qobuz.com/us-en/album/")).toBeNull();
    expect(parseUrl("https://www.qobuz.com/us-en/album")).toBeNull();
    expect(parseUrl("https://www.qobuz.com/fr-fr/playlist/")).toBeNull();
    expect(parseUrl("https://tidal.com/browse/playlist/")).toBeNull();
    expect(parseUrl("https://www.deezer.com/fr/album/")).toBeNull();
  });

  it("rejects credentials, non-http schemes and empty input", () => {
    expect(parseUrl("https://user:pass@open.qobuz.com/album/999")).toBeNull();
    expect(parseUrl("file:///etc/passwd")).toBeNull();
    expect(parseUrl("javascript:alert(1)")).toBeNull();
    expect(parseUrl("   ")).toBeNull();
    expect(parseUrl("not a url")).toBeNull();
  });
});

describe("PROVIDER_HOSTS", () => {
  it("lists the canonical host of every source for the redirect guard", () => {
    expect(PROVIDER_HOSTS.qobuz).toContain("www.qobuz.com");
    expect(PROVIDER_HOSTS.tidal).toContain("listen.tidal.com");
    expect(PROVIDER_HOSTS.deezer).toContain("dzr.page.link");
    expect(PROVIDER_HOSTS.soundcloud).toContain("on.soundcloud.com");
  });
});

describe("parseUrl fetch target", () => {
  it("rebuilds the URL from the provider host and drops the caller's port", () => {
    const parsed = parseUrl("https://www.qobuz.com:8443/us-en/interpreter/fleetwood-mac");
    expect(parsed?.rawUrl).toBe("https://www.qobuz.com/us-en/interpreter/fleetwood-mac");
    expect(parsed?.needsResolve).toBe(true);
  });

  it("upgrades plain http to https", () => {
    const parsed = parseUrl("http://soundcloud.com/artist/track-name");
    expect(parsed?.rawUrl).toBe("https://soundcloud.com/artist/track-name");
    expect(parsed?.itemId).toBe("https://soundcloud.com/artist/track-name");
  });

  it("drops the query string and the fragment of a short link", () => {
    const parsed = parseUrl("https://deezer.page.link/abc123?next=https://evil.test/");
    expect(parsed?.rawUrl).toBe("https://deezer.page.link/abc123");
    expect(parsed?.itemId).toBe("https://deezer.page.link/abc123");
    expect(parsed?.needsResolve).toBe(true);

    const album = parseUrl("https://open.qobuz.com/album/999#evil.test");
    expect(album?.rawUrl).toBe("https://open.qobuz.com/album/999");
  });

  it("strips the trailing slashes of a SoundCloud URL", () => {
    const parsed = parseUrl("https://soundcloud.com/artist/track-name///");
    expect(parsed?.rawUrl).toBe("https://soundcloud.com/artist/track-name");
  });
});

describe("parseUrl needsResolve", () => {
  it.each([
    ["https://www.qobuz.com/us-en/album/rumours/0603497941032", false],
    ["https://www.qobuz.com/fr-fr/interpreter/fleetwood-mac/12345", false],
    ["https://www.qobuz.com/fr-fr/interpreter/fleetwood-mac", true],
    ["https://tidal.com/browse/track/12345678", false],
    ["https://www.deezer.com/fr/playlist/908622995", false],
    ["https://dzr.page.link/abc123", true],
    ["https://soundcloud.com/artist/track-name", true],
  ])("reports %s as needsResolve=%s", (url, expected) => {
    expect(parseUrl(url)?.needsResolve).toBe(expected);
  });
});

describe("url detection", () => {
  it("anchors the last.fm pattern to the whole URL", () => {
    expect(isLastfmUrl("https://www.last.fm/user/clem/playlists/12126195")).toBe(true);
    expect(isLastfmUrl("https://example.com/?u=https://www.last.fm/user/a/playlists/b")).toBe(
      false,
    );
    expect(isLastfmUrl("https://www.last.fm/user/clem/playlists/12126195/extra")).toBe(false);
    expect(isLastfmUrl("https://www.qobuz.com/album/123")).toBe(false);
  });

  it("anchors the YouTube pattern to the whole URL", () => {
    expect(isYoutubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(true);
    expect(isYoutubeUrl("https://youtu.be/dQw4w9WgXcQ")).toBe(true);
    expect(isYoutubeUrl("https://example.com/watch?v=dQw4w9WgXcQ")).toBe(false);
    expect(isYoutubeUrl("https://example.com/youtu.be/dQw4w9WgXcQ")).toBe(false);
  });

  it("anchors the Spotify and Apple Music patterns to the whole URL", () => {
    expect(isSpotifyUrl("https://open.spotify.com/intl-fr/track/4uLU6hMCjMI75M1A2tKUQC")).toBe(
      true,
    );
    expect(isSpotifyUrl("https://example.com/?t=https://open.spotify.com/track/1")).toBe(false);
    expect(isAppleMusicUrl("https://music.apple.com/us/album/123456789")).toBe(true);
    expect(isAppleMusicUrl("https://example.com/music.apple.com/us/album/123456789")).toBe(false);
  });
});

describe("extractDeezerDynamicInfo", () => {
  it("reads the first Deezer link of a page", () => {
    expect(
      extractDeezerDynamicInfo('<a href="https://www.deezer.com/fr/album/12345">x</a>'),
    ).toEqual({ mediaType: "album", itemId: "12345" });
  });

  it("ignores a Deezer link embedded in another host's path", () => {
    expect(
      extractDeezerDynamicInfo("https://evil.test/https://www.deezer.com/fr/album/12345"),
    ).toBeNull();
  });

  it("returns null when the page carries no Deezer link", () => {
    expect(extractDeezerDynamicInfo("<html><body>nothing</body></html>")).toBeNull();
  });
});

describe("extractQobuzInterpreterId", () => {
  it("reads the similar-artist id", () => {
    expect(extractQobuzInterpreterId("<script>getSimilarArtist('abc123')</script>")).toBe("abc123");
    expect(extractQobuzInterpreterId("<html></html>")).toBeNull();
  });
});
