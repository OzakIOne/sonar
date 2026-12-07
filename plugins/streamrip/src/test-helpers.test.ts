import { describe, expect, it } from "vitest";
import { sampleAlbum, sampleTrack } from "./test-helpers.ts";

describe("sampleAlbum", () => {
  it("merges a partial info override into the default info", () => {
    const album = sampleAlbum({ info: { label: "Sub Pop" } });

    expect(album.info.label).toBe("Sub Pop");
    expect(album.info.id).toBe("album-1");
    expect(album.info.bitDepth).toBe(16);
  });

  it("keeps the default info when only the surface is overridden", () => {
    const album = sampleAlbum({ album: "Tusk", year: "1979" });

    expect(album.album).toBe("Tusk");
    expect(album.year).toBe("1979");
    expect(album.info.id).toBe("album-1");
  });
});

describe("sampleTrack", () => {
  it("merges a partial album override into the default album", () => {
    const track = sampleTrack({ album: { album: "Tusk" } });

    expect(track.album.album).toBe("Tusk");
    expect(track.album.albumartist).toBe("Fleetwood Mac");
    expect(track.album.info.id).toBe("album-1");
  });

  it("merges a partial info override into the default track info", () => {
    const track = sampleTrack({ info: { bitDepth: 24 } });

    expect(track.info.bitDepth).toBe(24);
    expect(track.info.id).toBe("track-1");
    expect(track.album.info.id).toBe("album-1");
  });
});
