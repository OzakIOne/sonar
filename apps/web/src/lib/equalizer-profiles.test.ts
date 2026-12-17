// @vitest-environment happy-dom
import { beforeEach, describe, expect, test } from "vitest";
import { EQUALIZER_PRESETS } from "./equalizer.ts";
import {
  MAX_EQUALIZER_PROFILES,
  decodeEqualizerProfiles,
  deleteEqualizerProfile,
  encodeEqualizerProfiles,
  equalizerProfiles,
  reloadEqualizerProfilesFromStorage,
  saveEqualizerProfile,
} from "./equalizer-profiles.ts";

beforeEach(() => {
  globalThis.localStorage.clear();
  reloadEqualizerProfilesFromStorage();
});

describe("equalizer profiles", () => {
  test("saves, updates by name, deletes, and persists profiles", () => {
    const first = saveEqualizerProfile({ name: "  Casque  ", bands: EQUALIZER_PRESETS.bass });
    expect(first.kind).toBe("saved");
    expect(equalizerProfiles.get()).toHaveLength(1);
    expect(equalizerProfiles.get()[0]?.name).toBe("Casque");
    expect(equalizerProfiles.get()[0]?.bands).toEqual(EQUALIZER_PRESETS.bass);

    const updated = saveEqualizerProfile({ name: "casque", bands: EQUALIZER_PRESETS.night });
    expect(updated.kind).toBe("saved");
    expect(equalizerProfiles.get()).toHaveLength(1);
    const id = equalizerProfiles.get()[0]?.id;
    expect(id).toBeDefined();
    expect(equalizerProfiles.get()[0]?.bands).toEqual(EQUALIZER_PRESETS.night);

    reloadEqualizerProfilesFromStorage();
    expect(equalizerProfiles.get()).toHaveLength(1);
    expect(equalizerProfiles.get()[0]?.name).toBe("casque");

    if (id !== undefined) deleteEqualizerProfile(id);
    expect(equalizerProfiles.get()).toEqual([]);
    expect(globalThis.localStorage.getItem("sonar.player.equalizer-profiles")).toBeNull();
  });

  test("rejects blank names and enforces the profile limit", () => {
    expect(saveEqualizerProfile({ name: "   ", bands: EQUALIZER_PRESETS.flat })).toEqual({
      kind: "invalid-name",
    });
    for (let index = 0; index < MAX_EQUALIZER_PROFILES; index += 1) {
      expect(
        saveEqualizerProfile({
          name: `Profil ${index}`,
          bands: EQUALIZER_PRESETS.flat,
        }).kind,
      ).toBe("saved");
    }
    expect(saveEqualizerProfile({ name: "Profil en trop", bands: EQUALIZER_PRESETS.flat })).toEqual(
      { kind: "limit" },
    );
    expect(saveEqualizerProfile({ name: "Profil 0", bands: EQUALIZER_PRESETS.bass }).kind).toBe(
      "saved",
    );
  });

  test("decodes corrupt, duplicate, and out-of-range stored values safely", () => {
    expect(decodeEqualizerProfiles(null)).toEqual([]);
    expect(decodeEqualizerProfiles("not-json")).toEqual([]);
    expect(decodeEqualizerProfiles('[{"id":"a","name":"   ","bands":[]}]')).toEqual([]);
    expect(
      decodeEqualizerProfiles(
        JSON.stringify([
          { id: "a", name: "  Voiture  ", bands: [99, -99] },
          { id: "a", name: "Doublon id", bands: [] },
          { id: "b", name: "voiture", bands: [] },
        ]),
      ),
    ).toEqual([
      {
        id: "a",
        name: "Voiture",
        bands: [12, -12, 0, 0, 0, 0, 0, 0, 0, 0],
      },
    ]);
  });

  test("encodes only normalized profiles", () => {
    const encoded = encodeEqualizerProfiles([{ id: "a", name: "  Night  ", bands: [99, -99] }]);
    expect(decodeEqualizerProfiles(encoded)).toEqual([
      { id: "a", name: "Night", bands: [12, -12, 0, 0, 0, 0, 0, 0, 0, 0] },
    ]);
  });
});
