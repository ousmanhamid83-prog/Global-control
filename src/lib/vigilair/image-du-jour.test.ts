import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  hauteurSoleil,
  heurePassage,
  joursPolaires,
  POLAIRES,
  SOLEIL_MIN_VISIBLE,
  ZOOM_MAX_POLAIRE,
} from "./image-du-jour.ts";

// Le 5 décembre 2026 à 22 h 20 UTC : l'heure des mesures faites chez la NASA.
const MESURE = Date.parse("2026-12-05T22:20:00Z");
const H = 3_600_000;

describe("image du jour des satellites polaires : quel jour demander, et l'heure du passage", () => {
  it("à Honolulu, le passage du 5 tombe le 6 à 0 h UTC : pas encore là, on prend le 4 (mesuré)", () => {
    const jours = joursPolaires(MESURE, -157.8);
    assert.deepEqual(
      jours.map((j) => j.date),
      ["2026-12-04", "2026-12-03"],
    );
    // Le 4 à 13 h 30, heure solaire de Honolulu : le 5 vers 0 h UTC, il y a environ 22 h.
    const age = (MESURE - jours[0]!.passage) / H;
    assert.ok(age > 22 && age < 22.5, String(age));
  });

  it("à Paris et à N'Djamena, le passage du jour même, de l'après-midi (mesuré : le 5)", () => {
    assert.deepEqual(
      joursPolaires(MESURE, 2.35).map((j) => j.date),
      ["2026-12-05", "2026-12-04"],
    );
    const ndj = joursPolaires(MESURE, 15.03)[0]!;
    assert.equal(ndj.date, "2026-12-05");
    // 13 h 30 solaires à 15° E : 12 h 30 UTC.
    assert.equal(new Date(ndj.passage).toISOString(), "2026-12-05T12:29:52.800Z");
  });

  it("à Tokyo, il est déjà le 6 mais son passage n'a pas eu lieu : le 5 (mesuré)", () => {
    assert.deepEqual(
      joursPolaires(MESURE, 139.69).map((j) => j.date),
      ["2026-12-05", "2026-12-04"],
    );
  });

  it("un passage pas encore en ligne n'est pas demandé : deux heures de délai", () => {
    // N'Djamena, passage du 5 à 12 h 30 UTC : à 14 h 29, pas encore ; à 14 h 30, oui.
    const passage = heurePassage("2026-12-05", 15.03);
    assert.equal(joursPolaires(passage + 2 * H - 1000, 15.03)[0]!.date, "2026-12-04");
    assert.equal(joursPolaires(passage + 2 * H, 15.03)[0]!.date, "2026-12-05");
  });

  it("jamais plus de deux jours, le plus récent d'abord, à toutes les longitudes, à toute heure", () => {
    for (let heure = 0; heure < 24; heure += 0.5) {
      const t = Date.parse("2026-12-06T00:00:00Z") + heure * H;
      for (let lon = -180; lon <= 180; lon += 7.5) {
        const jours = joursPolaires(t, lon);
        assert.equal(jours.length, 2, `${heure} h, ${lon}°`);
        assert.ok(jours[0]!.passage - jours[1]!.passage === 24 * H);
        // Le plus récent a au plus 24 h de plus que le délai de mise en ligne, et 2 h au moins.
        const age = (t - jours[0]!.passage) / H;
        assert.ok(age >= 2 && age <= 26, `${heure} h, ${lon}° : ${age} h`);
      }
    }
  });

  it("le jour solaire du lieu, pas celui de Greenwich : à 1 h UTC, à 170° O, c'est encore le 5", () => {
    // Le 6 à 1 h UTC, à 170° O, il est 13 h 40 le 5 : le passage du 5 a 10 min, pas encore en
    // ligne ; ceux du 4 et du 3, oui. Partir du jour UTC (le 6) n'en trouvait qu'un.
    const t = Date.parse("2026-12-06T01:00:00Z");
    assert.deepEqual(
      joursPolaires(t, -170).map((j) => j.date),
      ["2026-12-04", "2026-12-03"],
    );
  });

  it("la hauteur du soleil : jour, nuit, nuit polaire, aux valeurs connues", () => {
    const h = (lat: number, lon: number, iso: string) => hauteurSoleil(lat, lon, Date.parse(iso));
    // Équinoxe de mars 2026, midi solaire sur l'équateur à Greenwich : le soleil au zénith.
    assert.ok(h(0, 0, "2026-03-20T12:07:00Z") > 89.5);
    // Paris à midi solaire le 5 décembre : 90 − 48,86 − 22,4 ≈ 18,7°.
    assert.ok(Math.abs(h(48.86, 2.35, "2026-12-05T11:41:00Z") - 18.7) < 0.3);
    // N'Djamena à midi solaire le même jour : 90 − 12,13 − 22,4 ≈ 55,5°.
    assert.ok(Math.abs(h(12.13, 15.03, "2026-12-05T10:50:00Z") - 55.5) < 0.3);
    // Tokyo à 7 h locales : le soleil vient de se lever, l'image Himawari était noire (mesuré).
    const tokyo = h(35.68, 139.69, "2026-12-05T22:00:00Z");
    assert.ok(tokyo > 0 && tokyo < SOLEIL_MIN_VISIBLE, String(tokyo));
    // À 22 h 40 UTC, 10° : l'image était encore trop sombre (mesuré), sous le seuil.
    const tokyo2 = h(35.68, 139.69, "2026-12-05T22:40:00Z");
    assert.ok(Math.abs(tokyo2 - 10) < 0.5 && tokyo2 < SOLEIL_MIN_VISIBLE, String(tokyo2));
    // N'Djamena en fin de matinée : au-dessus, l'image de l'heure passe devant.
    assert.ok(h(12.13, 15.03, "2026-12-05T08:30:00Z") > SOLEIL_MIN_VISIBLE);
    // N'Djamena à 23 h locales, Svalbard à midi en décembre : la nuit, et la nuit polaire.
    assert.ok(h(12.13, 15.03, "2026-12-05T22:00:00Z") < -60);
    assert.ok(h(78.22, 15.65, "2026-12-05T12:00:00Z") < 0);
  });

  it("les satellites essayés : VIIRS de NOAA-20 et 21 puis MODIS Aqua, niveau 9 au plus fin", () => {
    assert.deepEqual(
      POLAIRES.map((p) => [p.via, p.nom, p.couche]),
      [
        ["VIIRS-NOAA20", "VIIRS NOAA-20", "VIIRS_NOAA20_CorrectedReflectance_TrueColor"],
        ["VIIRS-NOAA21", "VIIRS NOAA-21", "VIIRS_NOAA21_CorrectedReflectance_TrueColor"],
        ["MODIS-AQUA", "MODIS Aqua", "MODIS_Aqua_CorrectedReflectance_TrueColor"],
      ],
    );
    assert.equal(ZOOM_MAX_POLAIRE, 9);
  });
});
