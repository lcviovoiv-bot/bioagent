/**
 * Periodic table data for ICP-OES/MS element picker.
 * Non-selectable set aligns with instrument knowledge (gray / red 不可测)
 * and the intake mock: H, noble gases, Be, C/N/O/F, S/Cl/Br/I, Tc/Pm,
 * Fr/Ra, most actinides, and synthetic superheavies.
 */

export type PeriodicElement = {
  Z: number;
  symbol: string;
  nameZh: string;
  /** Abbreviated electron configuration (display only). */
  config: string;
  /** 1-based period (1–7). Lanthanides/actinides use 8/9 for layout rows. */
  period: number;
  /** 1-based group column in 18-col layout (lanthanide/actinide use 4–17). */
  group: number;
  selectable: boolean;
};

/** Symbols explicitly not offered in the ICP picker (instrument + mock). */
export const ICP_NON_SELECTABLE = new Set([
  "H",
  "He",
  "Be",
  "C",
  "N",
  "O",
  "F",
  "Ne",
  "S",
  "Cl",
  "Ar",
  "Br",
  "Kr",
  "Tc",
  "I",
  "Xe",
  "Pm",
  "Rn",
  "Fr",
  "Ra",
  "Pa",
  "Np",
  "Pu",
  "Am",
  "Cm",
  "Bk",
  "Cf",
  "Es",
  "Fm",
  "Md",
  "No",
  "Lr",
  "Rf",
  "Db",
  "Sg",
  "Bh",
  "Hs",
  "Mt",
  "Ds",
  "Rg",
  "Cn",
  "Nh",
  "Fl",
  "Mc",
  "Lv",
  "Ts",
  "Og",
]);

type Seed = [number, string, string, string];

/** Main-body seeds: Z, symbol, Chinese, config. Layout derived from Z. */
const SEEDS: Seed[] = [
  [1, "H", "氢", "1s¹"],
  [2, "He", "氦", "1s²"],
  [3, "Li", "锂", "2s¹"],
  [4, "Be", "铍", "2s²"],
  [5, "B", "硼", "2s²2p¹"],
  [6, "C", "碳", "2s²2p²"],
  [7, "N", "氮", "2s²2p³"],
  [8, "O", "氧", "2s²2p⁴"],
  [9, "F", "氟", "2s²2p⁵"],
  [10, "Ne", "氖", "2s²2p⁶"],
  [11, "Na", "钠", "3s¹"],
  [12, "Mg", "镁", "3s²"],
  [13, "Al", "铝", "3s²3p¹"],
  [14, "Si", "硅", "3s²3p²"],
  [15, "P", "磷", "3s²3p³"],
  [16, "S", "硫", "3s²3p⁴"],
  [17, "Cl", "氯", "3s²3p⁵"],
  [18, "Ar", "氩", "3s²3p⁶"],
  [19, "K", "钾", "4s¹"],
  [20, "Ca", "钙", "4s²"],
  [21, "Sc", "钪", "3d¹4s²"],
  [22, "Ti", "钛", "3d²4s²"],
  [23, "V", "钒", "3d³4s²"],
  [24, "Cr", "铬", "3d⁵4s¹"],
  [25, "Mn", "锰", "3d⁵4s²"],
  [26, "Fe", "铁", "3d⁶4s²"],
  [27, "Co", "钴", "3d⁷4s²"],
  [28, "Ni", "镍", "3d⁸4s²"],
  [29, "Cu", "铜", "3d¹⁰4s¹"],
  [30, "Zn", "锌", "3d¹⁰4s²"],
  [31, "Ga", "镓", "4s²4p¹"],
  [32, "Ge", "锗", "4s²4p²"],
  [33, "As", "砷", "4s²4p³"],
  [34, "Se", "硒", "4s²4p⁴"],
  [35, "Br", "溴", "4s²4p⁵"],
  [36, "Kr", "氪", "4s²4p⁶"],
  [37, "Rb", "铷", "5s¹"],
  [38, "Sr", "锶", "5s²"],
  [39, "Y", "钇", "4d¹5s²"],
  [40, "Zr", "锆", "4d²5s²"],
  [41, "Nb", "铌", "4d⁴5s¹"],
  [42, "Mo", "钼", "4d⁵5s¹"],
  [43, "Tc", "锝", "4d⁵5s²"],
  [44, "Ru", "钌", "4d⁷5s¹"],
  [45, "Rh", "铑", "4d⁸5s¹"],
  [45, "Rh", "铑", "4d⁸5s¹"],
  [46, "Pd", "钯", "4d¹⁰"],
  [47, "Ag", "银", "4d¹⁰5s¹"],
  [48, "Cd", "镉", "4d¹⁰5s²"],
  [49, "In", "铟", "5s²5p¹"],
  [50, "Sn", "锡", "5s²5p²"],
  [51, "Sb", "锑", "5s²5p³"],
  [52, "Te", "碲", "5s²5p⁴"],
  [53, "I", "碘", "5s²5p⁵"],
  [54, "Xe", "氙", "5s²5p⁶"],
  [55, "Cs", "铯", "6s¹"],
  [56, "Ba", "钡", "6s²"],
  [57, "La", "镧", "5d¹6s²"],
  [58, "Ce", "铈", "4f¹5d¹6s²"],
  [59, "Pr", "镨", "4f³6s²"],
  [60, "Nd", "钕", "4f⁴6s²"],
  [61, "Pm", "钷", "4f⁵6s²"],
  [62, "Sm", "钐", "4f⁶6s²"],
  [63, "Eu", "铕", "4f⁷6s²"],
  [64, "Gd", "钆", "4f⁷5d¹6s²"],
  [65, "Tb", "铽", "4f⁹6s²"],
  [66, "Dy", "镝", "4f¹⁰6s²"],
  [67, "Ho", "钬", "4f¹¹6s²"],
  [68, "Er", "铒", "4f¹²6s²"],
  [69, "Tm", "铥", "4f¹³6s²"],
  [70, "Yb", "镱", "4f¹⁴6s²"],
  [71, "Lu", "镥", "4f¹⁴5d¹6s²"],
  [72, "Hf", "铪", "5d²6s²"],
  [73, "Ta", "钽", "5d³6s²"],
  [74, "W", "钨", "5d⁴6s²"],
  [75, "Re", "铼", "5d⁵6s²"],
  [76, "Os", "锇", "5d⁶6s²"],
  [77, "Ir", "铱", "5d⁷6s²"],
  [78, "Pt", "铂", "5d⁹6s¹"],
  [79, "Au", "金", "5d¹⁰6s¹"],
  [80, "Hg", "汞", "5d¹⁰6s²"],
  [81, "Tl", "铊", "6s²6p¹"],
  [82, "Pb", "铅", "6s²6p²"],
  [83, "Bi", "铋", "6s²6p³"],
  [84, "Po", "钋", "6s²6p⁴"],
  [85, "At", "砹", "6s²6p⁵"],
  [86, "Rn", "氡", "6s²6p⁶"],
  [87, "Fr", "钫", "7s¹"],
  [88, "Ra", "镭", "7s²"],
  [89, "Ac", "锕", "6d¹7s²"],
  [90, "Th", "钍", "6d²7s²"],
  [91, "Pa", "镤", "5f²6d¹7s²"],
  [92, "U", "铀", "5f³6d¹7s²"],
  [93, "Np", "镎", "5f⁴6d¹7s²"],
  [94, "Pu", "钚", "5f⁶7s²"],
  [95, "Am", "镅", "5f⁷7s²"],
  [96, "Cm", "锔", "5f⁷6d¹7s²"],
  [97, "Bk", "锫", "5f⁹7s²"],
  [98, "Cf", "锎", "5f¹⁰7s²"],
  [99, "Es", "锿", "5f¹¹7s²"],
  [100, "Fm", "镄", "5f¹²7s²"],
  [101, "Md", "钔", "5f¹³7s²"],
  [102, "No", "锘", "5f¹⁴7s²"],
  [103, "Lr", "铹", "5f¹⁴7s²7p¹"],
  [104, "Rf", "𬬻", "6d²7s²"],
  [105, "Db", "𬭊", "6d³7s²"],
  [106, "Sg", "𬭳", "6d⁴7s²"],
  [107, "Bh", "鿏", "6d⁵7s²"],
  [108, "Hs", "𬭶", "6d⁶7s²"],
  [109, "Mt", "鿏", "6d⁷7s²"],
  [110, "Ds", "𫟼", "6d⁸7s²"],
  [111, "Rg", "𬬭", "6d⁹7s²"],
  [112, "Cn", "鎶", "6d¹⁰7s²"],
  [113, "Nh", "铌", "7s²7p¹"],
  [114, "Fl", "鈇", "7s²7p²"],
  [115, "Mc", "镆", "7s²7p³"],
  [116, "Lv", "鉝", "7s²7p⁴"],
  [117, "Ts", "鿬", "7s²7p⁵"],
  [118, "Og", "鿫", "7s²7p⁶"],
];

/** Fix duplicate Rh entry and wrong Nh name from seed drafting. */
const UNIQUE_SEEDS: Seed[] = (() => {
  const map = new Map<number, Seed>();
  for (const s of SEEDS) map.set(s[0], s);
  map.set(113, [113, "Nh", "鉨", "7s²7p¹"]);
  map.set(107, [107, "Bh", "𨧀", "6d⁵7s²"]);
  map.set(109, [109, "Mt", "鿏", "6d⁷7s²"]);
  return [...map.values()].sort((a, b) => a[0] - b[0]);
})();

function layoutForZ(Z: number): { period: number; group: number } {
  if (Z === 1) return { period: 1, group: 1 };
  if (Z === 2) return { period: 1, group: 18 };
  if (Z >= 3 && Z <= 4) return { period: 2, group: Z - 2 };
  if (Z >= 5 && Z <= 10) return { period: 2, group: Z + 8 };
  if (Z >= 11 && Z <= 12) return { period: 3, group: Z - 10 };
  if (Z >= 13 && Z <= 18) return { period: 3, group: Z };
  if (Z >= 19 && Z <= 36) return { period: 4, group: Z - 18 };
  if (Z >= 37 && Z <= 54) return { period: 5, group: Z - 36 };
  if (Z === 55) return { period: 6, group: 1 };
  if (Z === 56) return { period: 6, group: 2 };
  // Lanthanides row (display period 8), La–Lu in columns 4–17
  if (Z >= 57 && Z <= 71) return { period: 8, group: Z - 53 };
  if (Z >= 72 && Z <= 86) return { period: 6, group: Z - 68 };
  if (Z === 87) return { period: 7, group: 1 };
  if (Z === 88) return { period: 7, group: 2 };
  // Actinides row (display period 9)
  if (Z >= 89 && Z <= 103) return { period: 9, group: Z - 85 };
  if (Z >= 104 && Z <= 118) return { period: 7, group: Z - 100 };
  return { period: 7, group: 18 };
}

export const PERIODIC_ELEMENTS: PeriodicElement[] = UNIQUE_SEEDS.map(([Z, symbol, nameZh, config]) => {
  const { period, group } = layoutForZ(Z);
  return {
    Z,
    symbol,
    nameZh,
    config,
    period,
    group,
    selectable: !ICP_NON_SELECTABLE.has(symbol),
  };
});

export const PERIODIC_BY_SYMBOL = Object.fromEntries(
  PERIODIC_ELEMENTS.map((el) => [el.symbol, el]),
) as Record<string, PeriodicElement>;

/** Group header labels (18 columns), matching common Chinese table IA…0. */
export const PERIODIC_GROUP_LABELS = [
  "IA",
  "IIA",
  "IIIB",
  "IVB",
  "VB",
  "VIB",
  "VIIB",
  "Ⅷ",
  "Ⅷ",
  "Ⅷ",
  "IB",
  "IIB",
  "IIIA",
  "IVA",
  "VA",
  "VIA",
  "VIIA",
  "0",
] as const;

export function isIcpSelectableSymbol(symbol: string): boolean {
  const el = PERIODIC_BY_SYMBOL[symbol];
  return Boolean(el?.selectable);
}
