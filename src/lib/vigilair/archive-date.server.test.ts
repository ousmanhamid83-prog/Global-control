import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coucheMetadonnees, datePrise, metadonneesRecentes } from "./archive-date.server.ts";

/** Un extrait de la vraie configuration Wayback d'Esri, lue le 5 décembre 2026 (199 versions). */
const CONFIG = {
  "10": {
    itemTitle: "World Imagery (Wayback 2014-02-20)",
    metadataLayerUrl:
      "https://metadata.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Metadata_2014_r01/MapServer",
  },
  "3692": {
    itemTitle: "World Imagery (Wayback 2026-11-18)",
    metadataLayerUrl:
      "https://metadata.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Metadata_2026_r11/MapServer",
  },
  "43291": {
    itemTitle: "World Imagery (Wayback 2026-10-29)",
    metadataLayerUrl:
      "https://metadata.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Metadata_2026_r10/MapServer",
  },
};

/** Les attributs réellement rendus pour N'Djamena (12,134° N, 15,034° E), couche 6, ce jour-là. */
const NDJAMENA = {
  OBJECTID: "3067743",
  SRC_DATE: "20240112",
  SRC_RES: "0.46",
  SRC_DESC: "GE01",
  NICE_NAME: "Vivid Advanced",
  SRC_DATE2: "1/12/2024",
  NICE_DESC: "Vantor",
};

describe("la vraie date de prise de l'archive Esri", () => {
  it("la version la plus récente, d'après la date de son titre, pas d'après l'ordre des clés", () => {
    assert.equal(
      metadonneesRecentes(CONFIG),
      "https://metadata.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Metadata_2026_r11/MapServer",
    );
    // Une version plus récente sans service de métadonnées : la plus récente qui en a un. Une
    // entrée illisible en tête n'arrête pas la lecture des suivantes.
    assert.equal(
      metadonneesRecentes({
        a: { itemTitle: "World Imagery (Wayback 2026-12-01)" },
        b: { itemTitle: "World Imagery (Wayback 2026-10-29)", metadataLayerUrl: "u-r10" },
        c: { itemTitle: "World Imagery (Wayback 2026-09-24)", metadataLayerUrl: "u-r09" },
      }),
      "u-r10",
    );
    // Une configuration illisible ou sans version datée : on ne devine pas.
    assert.equal(metadonneesRecentes(null), null);
    assert.equal(metadonneesRecentes("rien"), null);
    assert.equal(metadonneesRecentes({ a: { itemTitle: "World Imagery" } }), null);
    assert.equal(metadonneesRecentes({ a: { itemTitle: "(Wayback 2026-11-18)" } }), null);
  });

  it("la couche de métadonnées de chaque niveau de tuile : 1,9 cm (0) à 150 m (13)", () => {
    // Le nom des couches du service : 19 → « 30cm », 17 → « 1.2m », 14 → « 9.6m », 10 → « 150m ».
    assert.equal(coucheMetadonnees(19), 4);
    assert.equal(coucheMetadonnees(17), 6);
    assert.equal(coucheMetadonnees(15), 8);
    assert.equal(coucheMetadonnees(14), 9);
    assert.equal(coucheMetadonnees(12), 11);
    assert.equal(coucheMetadonnees(10), 13);
    // Hors des couches du service : bornées.
    assert.equal(coucheMetadonnees(3), 13);
    assert.equal(coucheMetadonnees(24), 0);
  });

  it("les attributs d'une prise : la date, la résolution, le fournisseur", () => {
    assert.deepEqual(datePrise(NDJAMENA), { date: "2024-01-12", res: 0.46, fournisseur: "Vantor" });
    // Sans date lisible, pas de date ; sans résolution ni fournisseur, la date seule.
    assert.equal(datePrise(undefined), null);
    assert.equal(datePrise({ SRC_DATE: "2024-01-12" }), null);
    assert.equal(datePrise({ SRC_DATE: "" }), null);
    assert.deepEqual(datePrise({ SRC_DATE: 20250325, SRC_RES: "0", NICE_DESC: "" }), {
      date: "2025-03-25",
      res: null,
      fournisseur: null,
    });
    // N'Djamena aux zooms larges (couche 12, mesurée ce jour-là) : la mosaïque Earthstar, que
    // Esri ne date pas. Le fournisseur est dit, la date non.
    assert.deepEqual(
      datePrise({ SRC_DATE: "Null", SRC_RES: "15", NICE_DESC: "Earthstar Geographics" }),
      { date: null, res: 15, fournisseur: "Earthstar Geographics" },
    );
  });
});
