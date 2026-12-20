/**
 * Coordenadas (x%, y%) por formationPlace ("1" a "11") da ESPN API.
 * Referência: equipa a atacar para CIMA (GR em y=91, ataque em y=14..22).
 * Margens horizontais entre 12% e 88% para evitar corte de avatares nos limites.
 */
export const FORMATION_COORDS = {
  "4-3-3": {
    "1":  { x: 50, y: 91 }, // GR
    "2":  { x: 85, y: 70 }, // DD
    "3":  { x: 63, y: 74 }, // DCD
    "4":  { x: 37, y: 74 }, // DCE
    "5":  { x: 15, y: 70 }, // DE
    "6":  { x: 73, y: 46 }, // MCD
    "7":  { x: 50, y: 53 }, // MC / Pivot
    "8":  { x: 27, y: 46 }, // MCE
    "9":  { x: 80, y: 22 }, // ED
    "10": { x: 50, y: 14 }, // PL
    "11": { x: 20, y: 22 }  // EE
  },

  "4-4-2": {
    "1":  { x: 50, y: 91 }, // GR
    "2":  { x: 86, y: 70 }, // DD
    "3":  { x: 63, y: 74 }, // DCD
    "4":  { x: 37, y: 74 }, // DCE
    "5":  { x: 14, y: 70 }, // DE
    "6":  { x: 86, y: 44 }, // MD
    "7":  { x: 62, y: 49 }, // MCD
    "8":  { x: 38, y: 49 }, // MCE
    "9":  { x: 14, y: 44 }, // ME
    "10": { x: 64, y: 17 }, // AVD
    "11": { x: 36, y: 17 }  // AVE
  },

  "4-2-3-1": {
    "1":  { x: 50, y: 91 }, // GR
    "2":  { x: 86, y: 71 }, // DD
    "3":  { x: 63, y: 74 }, // DCD
    "4":  { x: 37, y: 74 }, // DCE
    "5":  { x: 14, y: 71 }, // DE
    "6":  { x: 64, y: 55 }, // MDD
    "7":  { x: 36, y: 55 }, // MDE
    "8":  { x: 82, y: 34 }, // ED / MOD
    "9":  { x: 50, y: 35 }, // MO
    "10": { x: 18, y: 34 }, // EE / MOE
    "11": { x: 50, y: 14 }  // PL
  },

  "3-4-3": {
    "1":  { x: 50, y: 91 }, // GR
    "2":  { x: 75, y: 72 }, // DCD
    "3":  { x: 50, y: 74 }, // DC
    "4":  { x: 25, y: 72 }, // DCE
    "5":  { x: 86, y: 46 }, // AD
    "6":  { x: 62, y: 50 }, // MCD
    "7":  { x: 38, y: 50 }, // MCE
    "8":  { x: 14, y: 46 }, // AE
    "9":  { x: 79, y: 22 }, // ED
    "10": { x: 50, y: 14 }, // PL
    "11": { x: 21, y: 22 }  // EE
  },

  "3-5-2": {
    "1":  { x: 50, y: 91 }, // GR
    "2":  { x: 75, y: 72 }, // DCD
    "3":  { x: 50, y: 74 }, // DC
    "4":  { x: 25, y: 72 }, // DCE
    "5":  { x: 88, y: 44 }, // AD
    "6":  { x: 69, y: 47 }, // MCD
    "7":  { x: 50, y: 52 }, // MC
    "8":  { x: 31, y: 47 }, // MCE
    "9":  { x: 12, y: 44 }, // AE
    "10": { x: 64, y: 17 }, // AVD
    "11": { x: 36, y: 17 }  // AVE
  },

  "5-3-2": {
    "1":  { x: 50, y: 91 }, // GR
    "2":  { x: 88, y: 65 }, // AD
    "3":  { x: 70, y: 73 }, // DCD
    "4":  { x: 50, y: 74 }, // DC
    "5":  { x: 30, y: 73 }, // DCE
    "6":  { x: 12, y: 65 }, // AE
    "7":  { x: 73, y: 44 }, // MCD
    "8":  { x: 50, y: 50 }, // MC
    "9":  { x: 27, y: 44 }, // MCE
    "10": { x: 64, y: 17 }, // AVD
    "11": { x: 36, y: 17 }  // AVE
  },

  "4-1-4-1": {
    "1":  { x: 50, y: 91 }, // GR
    "2":  { x: 86, y: 71 }, // DD
    "3":  { x: 63, y: 74 }, // DCD
    "4":  { x: 37, y: 74 }, // DCE
    "5":  { x: 14, y: 71 }, // DE
    "6":  { x: 50, y: 57 }, // MDC
    "7":  { x: 86, y: 36 }, // MD
    "8":  { x: 62, y: 40 }, // MCD
    "9":  { x: 38, y: 40 }, // MCE
    "10": { x: 14, y: 36 }, // ME
    "11": { x: 50, y: 14 }  // PL
  },

  "3-4-2-1": {
    "1":  { x: 50, y: 91 }, // GR
    "2":  { x: 75, y: 72 }, // DCD
    "3":  { x: 50, y: 74 }, // DC
    "4":  { x: 25, y: 72 }, // DCE
    "5":  { x: 87, y: 50 }, // AD
    "6":  { x: 63, y: 54 }, // MCD
    "7":  { x: 37, y: 54 }, // MCE
    "8":  { x: 13, y: 50 }, // AE
    "9":  { x: 68, y: 32 }, // MOD
    "10": { x: 32, y: 32 }, // MOE
    "11": { x: 50, y: 14 }  // PL
  },

  "4-3-1-2": {
    "1":  { x: 50, y: 91 }, // GR
    "2":  { x: 86, y: 71 }, // DD
    "3":  { x: 63, y: 74 }, // DCD
    "4":  { x: 37, y: 74 }, // DCE
    "5":  { x: 14, y: 71 }, // DE
    "6":  { x: 73, y: 52 }, // MCD
    "7":  { x: 50, y: 56 }, // MC
    "8":  { x: 27, y: 52 }, // MCE
    "9":  { x: 50, y: 35 }, // MO
    "10": { x: 64, y: 16 }, // AVD
    "11": { x: 36, y: 16 }  // AVE
  },

  "5-4-1": {
    "1":  { x: 50, y: 91 }, // GR
    "2":  { x: 88, y: 65 }, // AD
    "3":  { x: 70, y: 73 }, // DCD
    "4":  { x: 50, y: 74 }, // DC
    "5":  { x: 30, y: 73 }, // DCE
    "6":  { x: 12, y: 65 }, // AE
    "7":  { x: 86, y: 41 }, // MD
    "8":  { x: 62, y: 45 }, // MCD
    "9":  { x: 38, y: 45 }, // MCE
    "10": { x: 14, y: 41 }, // ME
    "11": { x: 50, y: 14 }  // PL
  }
};

/**
 * Gera coordenadas automaticamente para formações fora das 10 principais
 * (ex.: "4-2-2-2", "3-1-4-2", "4-5-1").
 */
export function generateDynamicFormation(formationStr) {
  const lines = String(formationStr || "4-4-2")
    .split("-")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);

  const totalOutfield = lines.reduce((sum, n) => sum + n, 0);
  if (totalOutfield !== 10) return FORMATION_COORDS["4-4-2"];

  const coords = { "1": { x: 50, y: 91 } };
  const yStart = 73;
  const yEnd = 15;
  const yStep = lines.length > 1 ? (yStart - yEnd) / (lines.length - 1) : 0;

  let place = 2;
  lines.forEach((count, lineIdx) => {
    const baseY = Math.round(yStart - lineIdx * yStep);
    const xMax = count >= 5 ? 88 : 86;
    const xMin = count >= 5 ? 12 : 14;
    for (let i = 0; i < count; i++) {
      const x =
        count === 1
          ? 50
          : Math.round(xMax - (i * (xMax - xMin)) / (count - 1));
      const isOuterFlank = count >= 4 && (i === 0 || i === count - 1);
      const y = isOuterFlank ? Math.max(12, baseY - 3) : baseY;
      coords[String(place++)] = { x, y };
    }
  });

  return coords;
}

/**
 * Devolve { x, y } prontos a aplicar em style="left: ${x}%; top: ${y}%;"
 *
 * @param {string} formation - Ex.: "3-4-2-1"
 * @param {string|number} formationPlace - "1" a "11" da ESPN API
 * @param {object} [options]
 * @param {"single"|"full"} [options.mode="single"] - "single" (1 equipa por campo) ou "full" (2 equipas no mesmo relvado)
 * @param {"home"|"away"} [options.side="home"] - Usado quando mode="full"
 * @param {boolean} [options.invertX=false] - Ativa se quiseres inverter esquerda/direita
 */
export function getPlayerCoords(
  formation,
  formationPlace,
  { mode = "single", side = "home", invertX = false } = {}
) {
  const cleanFormation = String(formation || "").trim();
  const map =
    FORMATION_COORDS[cleanFormation] ||
    generateDynamicFormation(cleanFormation);

  const base = map[String(formationPlace)] || { x: 50, y: 50 };
  let x = invertX ? 100 - base.x : base.x;
  let y = base.y;

  if (mode === "full") {
    const homeY = Math.round(48.5 + (y / 100) * 46.5);
    if (side === "home") {
      y = homeY;
    } else {
      x = 100 - x;
      y = 100 - homeY;
    }
  }

  return { x, y };
}
