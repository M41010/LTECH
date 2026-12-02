import { describe, expect, it } from "vitest";
import { partirEnfasis, textoPlano } from "./enfasis";

const t = (texto: string) => ({ tipo: "texto", texto }) as const;
const c = (texto: string) => ({ tipo: "cursiva", hijos: [t(texto)] }) as const;

describe("partirEnfasis", () => {
  it("texto sin marcadores: un solo segmento", () => {
    expect(partirEnfasis("Hello there")).toEqual([t("Hello there")]);
    expect(partirEnfasis("")).toEqual([]);
  });

  it("cursiva y negrita", () => {
    expect(partirEnfasis("Say *went*, not **goed**.")).toEqual([
      t("Say "),
      c("went"),
      t(", not "),
      { tipo: "negrita", hijos: [t("goed")] },
      t("."),
    ]);
  });

  it("un solo carácter también vale", () => {
    expect(partirEnfasis("*a* y **b**")).toEqual([c("a"), t(" y "), { tipo: "negrita", hijos: [t("b")] }]);
  });

  it("cursiva dentro de negrita", () => {
    expect(partirEnfasis("**muy *poco* claro**")).toEqual([
      { tipo: "negrita", hijos: [t("muy "), c("poco"), t(" claro")] },
    ]);
  });

  it("negrita dentro de cursiva, como corrige el tutor", () => {
    expect(partirEnfasis('*(Small fix: "we **found** it".)* So?')).toEqual([
      { tipo: "cursiva", hijos: [t('(Small fix: "we '), { tipo: "negrita", hijos: [t("found")] }, t(' it".)')] },
      t(" So?"),
    ]);
  });

  it("los asteriscos con espacios alrededor no son énfasis", () => {
    expect(partirEnfasis("2 * 3 * 4")).toEqual([t("2 * 3 * 4")]);
    expect(partirEnfasis("** no **")).toEqual([t("** no **")]);
  });

  it("un marcador sin pareja se queda tal cual (p. ej. a mitad del streaming)", () => {
    expect(partirEnfasis("Try **this")).toEqual([t("Try **this")]);
    expect(partirEnfasis("*sin cerrar")).toEqual([t("*sin cerrar")]);
  });

  it("la cursiva no cruza líneas; la negrita sí", () => {
    expect(partirEnfasis("*uno\ndos*")).toEqual([t("*uno\ndos*")]);
    expect(partirEnfasis("**uno\ndos**")).toEqual([{ tipo: "negrita", hijos: [t("uno\ndos")] }]);
  });

  it("no interpreta HTML: lo deja como texto", () => {
    expect(partirEnfasis("<b>hola</b> *<img src=x onerror=alert(1)>*")).toEqual([
      t("<b>hola</b> "),
      c("<img src=x onerror=alert(1)>"),
    ]);
  });
});

describe("textoPlano", () => {
  it("quita los marcadores y conserva el texto", () => {
    expect(textoPlano("Say *went*, not **goed *at* all**.")).toBe("Say went, not goed at all.");
  });

  it("deja igual el texto sin énfasis", () => {
    expect(textoPlano("2 * 3 = 6")).toBe("2 * 3 = 6");
  });
});
