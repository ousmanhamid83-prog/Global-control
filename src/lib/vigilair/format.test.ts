import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { heurePoste } from "./format.ts";

describe("l'heure du poste : celle de N'Djamena, quel que soit le fuseau du PC", () => {
  it("UTC + 1 toute l'année (pas d'heure d'été au Tchad), en heures décimales", () => {
    assert.equal(heurePoste(Date.UTC(2026, 11, 6, 22, 30)), 23.5);
    // Minuit passé à N'Djamena alors qu'il est encore 23 h 30 en UTC.
    assert.equal(heurePoste(Date.UTC(2026, 11, 6, 23, 30)), 0.5);
    assert.equal(heurePoste(Date.UTC(2026, 6, 1, 4, 45)), 5.75);
  });
});
