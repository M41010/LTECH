// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { TextoRico } from "./TextoRico";

afterEach(cleanup);

const LECCION = [
  "## Saludos y presentaciones",
  "**Objetivo:** presentarte.",
  "### Ejemplos",
  "- *Ciao, mi chiamo Ana.* — Hola, me llamo Ana.",
  "- *Buongiorno!* — ¡Buenos días!",
  "### Ejercicios",
  "1. Completa: «Io ___ Manuel».\n2. Saluda.",
  "<details>\n<summary>Soluciones</summary>\n\n1. Io mi chiamo Manuel.\n2. Ciao!\n\n</details>",
  "Cuando quieras, contesta aquí.",
].join("\n\n");

describe("TextoRico", () => {
  it("pinta la lección con títulos, listas, énfasis y las soluciones plegadas", async () => {
    const { container } = render(<TextoRico texto={LECCION} />);
    expect(screen.getByRole("heading", { level: 3, name: "Saludos y presentaciones" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 4, name: "Ejercicios" })).toBeTruthy();
    expect(screen.getByText("Objetivo:").tagName).toBe("STRONG");
    expect(screen.getByText("Ciao, mi chiamo Ana.").tagName).toBe("EM");

    const listas = screen.getAllByRole("list");
    expect(listas[0]?.tagName).toBe("UL");
    expect(listas[1]?.tagName).toBe("OL");
    expect(screen.getByText("Completa: «Io ___ Manuel».").closest("ol")).toBe(listas[1]);

    const plegable = container.querySelector("details");
    expect(plegable).toBeTruthy();
    expect(plegable?.open).toBe(false);
    expect(plegable?.querySelector("summary")?.textContent).toBe("Soluciones");
    expect(screen.getByText("Io mi chiamo Manuel.").closest("details")).toBe(plegable);
    await userEvent.setup().click(screen.getByText("Soluciones"));
    expect(plegable?.open).toBe(true);
    expect(screen.getByText("Cuando quieras, contesta aquí.").tagName).toBe("P");
  });

  it("un mensaje normal del tutor se ve igual que antes: un párrafo con sus saltos de línea", () => {
    const { container } = render(<TextoRico texto={"Ciao!\nCome stai? *(Piccola correzione)*"} />);
    const parrafos = container.querySelectorAll("p");
    expect(parrafos).toHaveLength(1);
    expect(parrafos[0]?.textContent).toBe("Ciao!\nCome stai? (Piccola correzione)");
    expect(parrafos[0]?.className).toContain("whitespace-pre-wrap");
  });

  it("no interpreta HTML: cualquier etiqueta es texto", () => {
    const { container } = render(<TextoRico texto={'<script>alert(1)</script>\n<img src=x onerror="alert(2)">\n<b>hola</b>'} />);
    expect(container.querySelector("script, img, b")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
    expect(container.textContent).toContain("<b>hola</b>");
  });
});
