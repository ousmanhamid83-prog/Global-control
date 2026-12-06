import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ageLibelle, cleProvenance, pasAuSol, resumeImagerie } from "./image-a-l-ecran.ts";

// Le 5 décembre 2026 à 22 h 20 UTC, et des en-têtes réellement servis par le poste ce soir-là.
const SOIR = Date.parse("2026-12-05T22:20:00Z");
const viirs = (hhmm: string) => ({ via: "VIIRS-NOAA20", prise: `2026-12-05T${hhmm}:00Z` });

describe("ce que montre la carte, dit par ses tuiles", () => {
  it("la clé d'une tuile ignore le seau de fraîcheur", () => {
    assert.equal(cleProvenance("/api/tile?l=vis&z=9&x=277&y=241&t=1234"), "vis/9/277/241");
    assert.equal(cleProvenance("/api/tile?l=vis&z=9&x=277"), null);
    assert.equal(cleProvenance("/api/tile"), null);
  });

  it("N'Djamena au zoom 9 : VIIRS NOAA-20 du 5 vers 12 h 30 UTC, une heure estimée, dite telle", () => {
    assert.equal(
      resumeImagerie([viirs("12:26"), viirs("12:29"), viirs("12:32")], SOIR, null),
      "Image à l'écran : VIIRS NOAA-20, passage du 5 déc. vers 12 h 30 UTC ±1 h (il y a environ 9 h 50)",
    );
  });

  it("une vue large : des passages étalés sur la journée, et l'image de l'heure ailleurs", () => {
    const r = resumeImagerie(
      [
        viirs("03:21"),
        viirs("18:23"),
        viirs("12:26"),
        { via: "HIT:GEO", prise: "2026-12-05T22:00:00Z" },
      ],
      SOIR,
      null,
    );
    assert.equal(
      r,
      "Image à l'écran : VIIRS NOAA-20, passages du 5 déc. vers 3 h 20 à 18 h 20 UTC ±1 h (le dernier il y a environ 4 h 00) (3 tuiles) · géostationnaire, prise le 5 déc. 22 h 00 UTC (il y a 20 min) (1 tuile)",
    );
  });

  it("l'archive Esri datée par ses métadonnées au centre, ou dite sans date", () => {
    const esri = [
      { via: "ESRI", prise: "mosaic" },
      { via: "HIT:ESRI", prise: "mosaic" },
    ];
    // N'Djamena, métadonnées Esri lues le 5 décembre 2026 : Vantor, 12 janvier 2024, 0,46 m.
    assert.equal(
      resumeImagerie(esri, SOIR, { date: "2024-01-12", res: 0.46, fournisseur: "Vantor" }),
      "Image à l'écran : archive Esri prise le 12 janv. 2024 au centre (il y a 2 ans et 10 mois, 0,46 m)",
    );
    assert.equal(
      resumeImagerie(esri, SOIR, null),
      "Image à l'écran : archive Esri, date de prise inconnue",
    );
    // Aux zooms larges, la mosaïque Earthstar : Esri n'en publie pas la date, et c'est dit.
    assert.equal(
      resumeImagerie(esri, SOIR, { date: null, res: 15, fournisseur: "Earthstar Geographics" }),
      "Image à l'écran : archive Esri (Earthstar Geographics, 15 m), date de prise non publiée par Esri",
    );
    assert.equal(
      resumeImagerie(esri, SOIR, { date: null, res: null, fournisseur: null }),
      "Image à l'écran : archive Esri, date de prise non publiée par Esri",
    );
    // La vue vient de bouger : la date se lit encore, elle n'est pas dite inconnue.
    assert.equal(
      resumeImagerie(esri, SOIR, "lecture"),
      "Image à l'écran : archive Esri, date de prise en lecture",
    );
  });

  it("les tuiles sans image sont comptées, pas cachées ; rien reçu, rien dit", () => {
    assert.equal(
      resumeImagerie(
        [{ via: "EMPTY", prise: "" }, { via: "EMPTY", prise: "" }, viirs("10:56")],
        SOIR,
        null,
      ),
      "Image à l'écran : sans image (2 tuiles) · VIIRS NOAA-20, passage du 5 déc. vers 11 h 00 UTC ±1 h (il y a environ 11 h) (1 tuile)",
    );
    assert.equal(resumeImagerie([], SOIR, null), "");
    // Une source qu'on n'a pas pu joindre n'est pas une tuile vide : elle est dite à part.
    assert.equal(
      resumeImagerie([{ via: "INJOIGNABLE", prise: "" }, viirs("10:56")], SOIR, null),
      "Image à l'écran : source injoignable (1 tuile) · VIIRS NOAA-20, passage du 5 déc. vers 11 h 00 UTC ±1 h (il y a environ 11 h) (1 tuile)",
    );
  });

  it("l'âge en mots, des minutes aux années", () => {
    const min = 60_000;
    assert.equal(ageLibelle(30_000), "à l'instant");
    assert.equal(ageLibelle(20 * min), "il y a 20 min");
    assert.equal(ageLibelle(9 * 60 * min + 48 * min), "il y a 9 h 48");
    assert.equal(ageLibelle(22 * 60 * min), "il y a 22 h");
    assert.equal(ageLibelle(3 * 24 * 60 * min), "il y a 3 jours");
    assert.equal(ageLibelle(200 * 24 * 60 * min), "il y a 6 mois");
    assert.equal(ageLibelle(3 * 365 * 24 * 60 * min), "il y a 2 ans et 11 mois");
  });

  it("des passages polaires de deux jours, et MODIS Aqua estimé comme VIIRS", () => {
    assert.equal(
      resumeImagerie(
        [
          { via: "VIIRS-NOAA20", prise: "2026-12-04T21:08:00Z" },
          { via: "HIT:VIIRS-NOAA20", prise: "2026-12-05T01:31:00Z" },
        ],
        SOIR,
        null,
      ),
      "Image à l'écran : VIIRS NOAA-20, passages du 4 déc. 21 h 10 UTC au 5 déc. 1 h 30 UTC ±1 h (le dernier il y a environ 20 h)",
    );
    assert.equal(
      resumeImagerie([{ via: "MODIS-AQUA", prise: "2026-12-04T22:20:00Z" }], SOIR, null),
      "Image à l'écran : MODIS Aqua, passage du 4 déc. vers 22 h 20 UTC ±1 h (il y a environ 24 h)",
    );
  });

  it("le pas au sol montré : le plus grossier de la tuile et de la source", () => {
    // Zoom 8 à N'Djamena (tuile de 596 m) : VIIRS montre 596 m, le géostationnaire 1 km.
    assert.equal(pasAuSol("VIIRS-NOAA20", 596, true, null), 596);
    assert.equal(pasAuSol("HIT:GEO", 596, true, null), 1000);
    // Zoom 9 (298 m) : VIIRS ne montre pas mieux que ses 375 m.
    assert.equal(pasAuSol("VIIRS-NOAA21", 298, true, null), 375);
    assert.equal(pasAuSol("MODIS-AQUA", 298, true, null), 298);
    // Zoom 19 (0,29 m) sur l'archive de N'Djamena (GeoEye-1, 0,46 m) : 0,46 m, pas 0,29.
    assert.equal(pasAuSol("ESRI", 0.29, false, 0.46), 0.46);
    assert.equal(pasAuSol("ESRI", 1.2, false, 0.46), 1.2);
    // Archive sans résolution lue, tuile vide : le pas de la tuile.
    assert.equal(pasAuSol("CLARITY", 0.6, false, null), 0.6);
    assert.equal(pasAuSol("EMPTY", 150, false, null), 150);
    // Tuile pas encore reçue : le pire cas aux zooms du jour, la tuile aux zooms de l'archive.
    assert.equal(pasAuSol(undefined, 596, true, null), 1000);
    assert.equal(pasAuSol(undefined, 150, false, null), 150);
  });
});
