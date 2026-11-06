export type ExpressionDot = { name: string; style: string; pct: string; mean: string };
export type ExpressionRow = { condition: string; cells: ExpressionDot[] };

export const EXPRESSION_PROFILE: ExpressionRow[] = [
  {
    "condition": "Normal",
    "cells": [
      {
        "name": "Microglia",
        "style": "width: 17.9px; height: 17.9px; background: rgb(243, 203, 175);",
        "pct": "24.4%",
        "mean": "mean 1.95"
      },
      {
        "name": "Glut. neuron",
        "style": "width: 28.1px; height: 28.1px; background: rgb(180, 36, 27);",
        "pct": "84.6%",
        "mean": "mean 13.36"
      },
      {
        "name": "GABA neuron",
        "style": "width: 27.1px; height: 27.1px; background: rgb(207, 107, 90);",
        "pct": "77.4%",
        "mean": "mean 8.52"
      },
      {
        "name": "Astrocyte",
        "style": "width: 18.6px; height: 18.6px; background: rgb(243, 203, 175);",
        "pct": "27.6%",
        "mean": "mean 1.96"
      },
      {
        "name": "Oligo.",
        "style": "width: 25px; height: 25px; background: rgb(234, 178, 152);",
        "pct": "62.8%",
        "mean": "mean 3.70"
      },
      {
        "name": "OPC",
        "style": "width: 24.6px; height: 24.6px; background: rgb(224, 151, 129);",
        "pct": "59.8%",
        "mean": "mean 5.50"
      },
      {
        "name": "Capillary EC",
        "style": "width: 23.6px; height: 23.6px; background: rgb(235, 183, 157);",
        "pct": "53.7%",
        "mean": "mean 3.35"
      },
      {
        "name": "Artery EC",
        "style": "width: 24.7px; height: 24.7px; background: rgb(237, 186, 159);",
        "pct": "61.0%",
        "mean": "mean 3.16"
      },
      {
        "name": "Vein EC",
        "style": "width: 26.4px; height: 26.4px; background: rgb(232, 173, 148);",
        "pct": "72.1%",
        "mean": "mean 4.05"
      },
      {
        "name": "Pericyte",
        "style": "width: 18.9px; height: 18.9px; background: rgb(244, 206, 177);",
        "pct": "28.8%",
        "mean": "mean 1.75"
      },
      {
        "name": "Fibroblast",
        "style": "width: 22.5px; height: 22.5px; background: rgb(239, 193, 166);",
        "pct": "47.1%",
        "mean": "mean 2.63"
      },
      {
        "name": "Smooth muscle",
        "style": "width: 17.3px; height: 17.3px; background: rgb(245, 209, 180);",
        "pct": "22.2%",
        "mean": "mean 1.54"
      },
      {
        "name": "Perivascular Macrophage",
        "style": "width: 16.5px; height: 16.5px; background: rgb(241, 197, 169);",
        "pct": "19.1%",
        "mean": "mean 2.38"
      },
      {
        "name": "T Cell",
        "style": "width: 12.6px; height: 12.6px; background: rgb(247, 212, 183);",
        "pct": "7.6%",
        "mean": "mean 1.35"
      }
    ]
  },
  {
    "condition": "AD",
    "cells": [
      {
        "name": "Microglia",
        "style": "width: 18.3px; height: 18.3px; background: rgb(243, 202, 173);",
        "pct": "26.2%",
        "mean": "mean 2.07"
      },
      {
        "name": "Glut. neuron",
        "style": "width: 27.4px; height: 27.4px; background: rgb(179, 33, 25);",
        "pct": "79.3%",
        "mean": "mean 13.55"
      },
      {
        "name": "GABA neuron",
        "style": "width: 26.9px; height: 26.9px; background: rgb(199, 85, 71);",
        "pct": "75.8%",
        "mean": "mean 10.02"
      },
      {
        "name": "Astrocyte",
        "style": "width: 19.8px; height: 19.8px; background: rgb(241, 198, 170);",
        "pct": "33.3%",
        "mean": "mean 2.30"
      },
      {
        "name": "Oligo.",
        "style": "width: 26.8px; height: 26.8px; background: rgb(231, 170, 145);",
        "pct": "75.2%",
        "mean": "mean 4.23"
      },
      {
        "name": "OPC",
        "style": "width: 27.2px; height: 27.2px; background: rgb(222, 147, 125);",
        "pct": "78.2%",
        "mean": "mean 5.78"
      },
      {
        "name": "Capillary EC",
        "style": "width: 24.7px; height: 24.7px; background: rgb(234, 178, 153);",
        "pct": "60.6%",
        "mean": "mean 3.65"
      },
      {
        "name": "Artery EC",
        "style": "width: 26.8px; height: 26.8px; background: rgb(229, 166, 142);",
        "pct": "74.8%",
        "mean": "mean 4.49"
      },
      {
        "name": "Vein EC",
        "style": "width: 28px; height: 28px; background: rgb(229, 166, 142);",
        "pct": "83.8%",
        "mean": "mean 4.49"
      },
      {
        "name": "Pericyte",
        "style": "width: 20.9px; height: 20.9px; background: rgb(243, 203, 175);",
        "pct": "38.7%",
        "mean": "mean 1.97"
      },
      {
        "name": "Fibroblast",
        "style": "width: 24.6px; height: 24.6px; background: rgb(238, 190, 163);",
        "pct": "60.0%",
        "mean": "mean 2.83"
      },
      {
        "name": "Smooth muscle",
        "style": "width: 17.3px; height: 17.3px; background: rgb(245, 209, 179);",
        "pct": "22.0%",
        "mean": "mean 1.60"
      },
      {
        "name": "Perivascular Macrophage",
        "style": "width: 17.2px; height: 17.2px; background: rgb(241, 197, 169);",
        "pct": "21.6%",
        "mean": "mean 2.40"
      },
      {
        "name": "T Cell",
        "style": "width: 13px; height: 13px; background: rgb(246, 212, 182);",
        "pct": "8.4%",
        "mean": "mean 1.38"
      }
    ]
  }
];
