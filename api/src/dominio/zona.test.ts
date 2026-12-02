import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { esquemaZona, esZonaHoraria } from "./zona.js";

describe("esZonaHoraria", () => {
  it("acepta nombres IANA", () => {
    for (const zona of ["Europe/Dublin", "Europe/Madrid", "America/New_York", "America/Argentina/Buenos_Aires", "UTC", "Etc/GMT+5", "Pacific/Kiritimati"]) {
      assert.equal(esZonaHoraria(zona), true, zona);
    }
  });

  it("rechaza desplazamientos, abreviaturas mal formadas, zonas inventadas e inyecciones", () => {
    for (const zona of ["", "+01:00", "-05", "Europe/Atlantida", "Marte/Olympus", "Europe/Madrid'; DROP TABLE x;--", "../etc/passwd", "a".repeat(80)]) {
      assert.equal(esZonaHoraria(zona), false, zona);
    }
  });
});

describe("esquemaZona", () => {
  it("sin valor, Europe/Dublin; con valor, la recorta", () => {
    assert.equal(esquemaZona.parse(undefined), "Europe/Dublin");
    assert.equal(esquemaZona.parse(" Europe/Madrid "), "Europe/Madrid");
  });

  it("una zona no válida no pasa", () => {
    assert.equal(esquemaZona.safeParse("Hora/Inventada").success, false);
    assert.equal(esquemaZona.safeParse(["Europe/Madrid"]).success, false);
  });
});
