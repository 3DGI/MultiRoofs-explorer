export const rooftopColorMapColors = new Map([
  [
    "Yellows",
    [
      "#fffde7",
      "#fff6bf",
      "#ffed96",
      "#fce16b",
      "#edd142",
      "#d2b928",
      "#b39b16",
      "#907b0c",
      "#6a5905",
    ],
  ],
]);

export const rooftopColorMapGroup = {
  label: "Rooftop functions",
  options: Array.from(rooftopColorMapColors.keys()),
};

export const rooftopColorMapByColour = new Map([
  ["light green", "Greens"],
  ["mid green", "Greens"],
  ["dark green", "Greens"],
  ["blue", "Blues"],
  ["yellow", "Yellows"],
  ["red", "Reds"],
  ["orange", "Oranges"],
  ["purple", "Purples"],
  ["grey", "Greys"],
]);
