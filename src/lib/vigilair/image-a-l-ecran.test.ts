import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ageImageMin,
  ageLibelle,
  cleProvenance,
  pasAuSol,
  resumeImagerie,
  tuileMontree,
  ZOOM_SOUS_ARCHIVE,
} from "./image-a-l-ecran.ts";

// Le 5 décembre 2026 à 22 h 20 UTC, et des en-têtes réellement servis par le poste ce soir-là.
const SOIR = Date.parse("2026-12-05T22:20:00Z");
const viirs = (hhmm: string) => ({ via: "VIIRS-NOAA20", prise: `2026-12-05T${hhmm}:00Z` });

describe("ce que montre la carte, dit par ses tuiles", () => {
  it("la clé d'une tuile ignore le seau de fraîcheur", () => {
    assert.equal(cleProvenance("/api/tile?l=vis&z=9&x=277&y=241&t=1234"), "vis/9/277/241");
    assert.equal(cleProvenance("/api/tile?l=vis&z=9&x=277"), null);
    assert.equal(cleProvenance("/api/tile?z=9&x=277&y=241"), null);
    assert.equal(cleProvenance("/api/tile?l=vis&x=277&y=241"), null);
    assert.equal(cleProvenance("/api/tile?l=vis&z=9&y=241"), null);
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
    // Aux seuils exacts.
    const h = 60 * min;
    const j = 24 * h;
    const mois = 30.44 * j;
    assert.equal(ageLibelle(59_999), "à l'instant");
    assert.equal(ageLibelle(min), "il y a 1 min");
    assert.equal(ageLibelle(59 * min), "il y a 59 min");
    assert.equal(ageLibelle(h), "il y a 1 h 00");
    assert.equal(ageLibelle(10 * h - min), "il y a 9 h 59");
    assert.equal(ageLibelle(10 * h), "il y a 10 h");
    assert.equal(ageLibelle(48 * h - min), "il y a 47 h");
    assert.equal(ageLibelle(48 * h), "il y a 2 jours");
    assert.equal(ageLibelle(71 * h), "il y a 2 jours");
    assert.equal(ageLibelle(59 * j), "il y a 59 jours");
    assert.equal(ageLibelle(60 * j), "il y a 1 mois");
    assert.equal(ageLibelle(24 * mois - j), "il y a 23 mois");
    assert.equal(ageLibelle(24 * mois + j), "il y a 2 ans");
    assert.equal(ageLibelle(37 * mois + j), "il y a 3 ans et 1 mois");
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
    // Sans image, aucun pas au sol : mesuré au COP, une capture en mer disait « GSD 0,3 m ».
    assert.equal(pasAuSol("EMPTY", 150, false, null), Infinity);
    assert.equal(pasAuSol("HIT:EMPTY", 0.3, false, 0.46), Infinity);
    assert.equal(pasAuSol("INJOIGNABLE", 0.3, false, null), Infinity);
    // Tuile pas encore reçue : le pire cas aux zooms du jour, la tuile aux zooms de l'archive.
    assert.equal(pasAuSol(undefined, 596, true, null), 1000);
    assert.equal(pasAuSol(undefined, 150, false, null), 150);
  });

  it("l'image de l'heure à plusieurs créneaux : la plage, le même jour ou d'un jour à l'autre", () => {
    const geo = (iso: string) => ({ via: "GEO", prise: iso });
    // À 30 min près : une seule heure, la plus récente.
    assert.equal(
      resumeImagerie([geo("2026-12-05T21:50:00Z"), geo("2026-12-05T22:20:00Z")], SOIR, null),
      "Image à l'écran : géostationnaire, prise le 5 déc. 22 h 20 UTC (à l'instant)",
    );
    // 31 min : ce n'est plus une seule heure.
    assert.equal(
      resumeImagerie([geo("2026-12-05T21:49:00Z"), geo("2026-12-05T22:20:00Z")], SOIR, null),
      "Image à l'écran : géostationnaire, prises le 5 déc. de 21 h 49 à 22 h 20 UTC (à l'instant)",
    );
    // Au-delà, la plage du jour.
    assert.equal(
      resumeImagerie([geo("2026-12-05T22:10:00Z"), geo("2026-12-05T21:30:00Z")], SOIR, null),
      "Image à l'écran : géostationnaire, prises le 5 déc. de 21 h 30 à 22 h 10 UTC (il y a 10 min)",
    );
    // D'un jour à l'autre.
    assert.equal(
      resumeImagerie([geo("2026-12-04T23:40:00Z"), geo("2026-12-05T00:20:00Z")], SOIR, null),
      "Image à l'écran : géostationnaire, prises du 4 déc. 23 h 40 UTC au 5 déc. 0 h 20 UTC (il y a 22 h)",
    );
  });

  it("les groupes du plus fourni au moins fourni, quel que soit l'ordre d'arrivée ; NOAA-21 nommé", () => {
    assert.equal(
      resumeImagerie(
        [
          { via: "EMPTY", prise: "" },
          { via: "VIIRS-NOAA21", prise: "2026-12-05T13:00:00Z" },
          { via: "HIT:VIIRS-NOAA21", prise: "2026-12-05T13:00:00Z" },
        ],
        SOIR,
        null,
      ),
      "Image à l'écran : VIIRS NOAA-21, passage du 5 déc. vers 13 h 00 UTC ±1 h (il y a environ 9 h 20) (2 tuiles) · sans image (1 tuile)",
    );
  });

  it("le pas au sol : les résolutions natives de chaque source, et les sources inconnues", () => {
    assert.equal(pasAuSol("VIIRS-NOAA20", 298, true, null), 375);
    assert.equal(pasAuSol("MODIS-AQUA", 200, true, null), 250);
    assert.equal(pasAuSol("GEO", 596, true, null), 1000);
    // Une source sans résolution connue, ou pas encore reçue aux zooms de l'archive : la tuile.
    assert.equal(pasAuSol("SOURCE-INCONNUE", 0.5, false, null), 0.5);
    assert.equal(pasAuSol("S2LIVE", 0.5, false, null), 10);
    assert.equal(pasAuSol(undefined, 0.6, false, null), 0.6);
  });

  it("l'âge de l'image d'une tuile, pour la règle « Photo ≤ 60 min » : seulement une prise datée", () => {
    assert.equal(ageImageMin({ via: "GEO", prise: "2026-12-05T22:00:00Z" }, SOIR), 20);
    assert.equal(
      ageImageMin({ via: "HIT:VIIRS-NOAA20", prise: "2026-12-05T12:20:00Z" }, SOIR),
      600,
    );
    // Pas d'image, une archive (des années), une heure illisible, rien reçu : pas d'âge.
    for (const via of ["EMPTY", "INJOIGNABLE", "ESRI", "HIT:CLARITY"]) {
      assert.equal(ageImageMin({ via, prise: "2026-12-05T22:00:00Z" }, SOIR), null, via);
    }
    assert.equal(ageImageMin({ via: "GEO", prise: "mosaic" }, SOIR), null);
    assert.equal(ageImageMin(null, SOIR), null);
    // Une prise annoncée dans le futur (horloges décalées) : 0, jamais un âge négatif.
    assert.equal(ageImageMin({ via: "GEO", prise: "2026-12-05T22:25:00Z" }, SOIR), 0);
  });

  it("Sentinel-2 sans clé : chaque tuile datée de sa scène ; avec clé ou hors ligne, dit tel quel", () => {
    const M = Date.parse("2026-12-16T12:00:00Z");
    const s2 = (prise: string) => ({ via: "S2PUB", prise });
    assert.equal(
      resumeImagerie([s2("2026-12-13T09:23:19Z"), s2("2026-12-13T09:23:19Z")], M, null),
      "Image à l'écran : Sentinel-2, prise le 13 déc. 9 h 23 UTC (il y a 3 jours)",
    );
    assert.equal(
      resumeImagerie([s2("2026-12-03T09:22:59Z"), s2("2026-12-13T09:23:19Z")], M, null),
      "Image à l'écran : Sentinel-2, prises du 3 déc. 9 h 22 UTC au 13 déc. 9 h 23 UTC (il y a 3 jours)",
    );
    assert.equal(
      resumeImagerie([{ via: "S2LIVE", prise: "Sentinel-2 L2A · Copernicus" }], M, null),
      "Image à l'écran : Sentinel-2 Copernicus, mosaïque la moins nuageuse des 20 derniers jours",
    );
    assert.equal(
      resumeImagerie([{ via: "HIT:S2LOCAL", prise: "mosaïque embarquée (hors ligne)" }], M, null),
      "Image à l'écran : mosaïque Sentinel-2 locale, hors ligne, non datée",
    );
    // 10 m natifs : au zoom 15 (4,8 m) l'écran dit 10 m, au zoom 13 (19 m) le pas de la tuile.
    assert.equal(pasAuSol("S2PUB", 4.8, false, null), 10);
    assert.equal(pasAuSol("S2PUB", 19, false, null), 19);
  });

  it("sous un trou de l'archive au-delà du zoom 17, la tuile vue est celle du zoom 17, agrandie", () => {
    // Abéché, mesuré le 16 décembre 2026 : l'archive Esri au zoom 17, rien aux zooms 18 et 19.
    const servies = new Map<string, { via: string; prise: string }>([
      ["vis/19/292483/241805", { via: "EMPTY", prise: "" }],
      ["vis/18/146241/120902", { via: "HIT:EMPTY", prise: "" }],
      ["vis/17/73120/60451", { via: "ESRI", prise: "mosaic" }],
      ["vis/19/100/100", { via: "ESRI", prise: "mosaic" }],
      ["vis/19/8/8", { via: "INJOIGNABLE", prise: "" }],
      ["vis/17/2/2", { via: "EMPTY", prise: "" }],
    ]);
    const lire = (cle: string) => servies.get(cle);
    assert.equal(ZOOM_SOUS_ARCHIVE, 17);
    assert.deepEqual(tuileMontree(19, 292483, 241805, lire), {
      z: 17,
      x: 73120,
      y: 60451,
      p: { via: "ESRI", prise: "mosaic" },
    });
    assert.deepEqual(tuileMontree(18, 146241, 120902, lire).z, 17);
    // Une fille pas encore reçue : ce qu'on voit déjà, c'est la mère agrandie dessous.
    assert.deepEqual(tuileMontree(19, 292482, 241804, lire).z, 17);
    // Une fille qui a son image : elle-même.
    assert.deepEqual(tuileMontree(19, 100, 100, lire), {
      z: 19,
      x: 100,
      y: 100,
      p: { via: "ESRI", prise: "mosaic" },
    });
    // La mère vide aussi : rien à agrandir, la fille reste dite sans image.
    assert.deepEqual(tuileMontree(19, 8, 8, lire), {
      z: 19,
      x: 8,
      y: 8,
      p: { via: "INJOIGNABLE", prise: "" },
    });
    // Au zoom 17 et en dessous, la carte ne pose pas de mère : la tuile, telle quelle.
    assert.deepEqual(tuileMontree(17, 2, 2, lire), {
      z: 17,
      x: 2,
      y: 2,
      p: { via: "EMPTY", prise: "" },
    });
    assert.deepEqual(tuileMontree(12, 5, 5, lire), { z: 12, x: 5, y: 5, p: undefined });
  });
});
