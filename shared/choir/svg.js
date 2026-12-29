// Any whole-pixel picture, a portrait being 48 by 48. One path per colour; each subpath is a horizontal run of pixels.
export function portraitSvg(rows) {
  const paths = new Map(), width = rows[0].length, height = rows.length;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; ) {
      const color = rows[y][x];
      if (color === null) {
        x++;
        continue;
      }
      if (!/^#[0-9a-f]{6}$/i.test(color))
        throw new Error("Invalid portrait colour");
      let end = x + 1;
      while (end < width && rows[y][end] === color) end++;
      paths.set(
        color,
        (paths.get(color) || "") + `M${x} ${y}h${end - x}v1h-${end - x}z`,
      );
      x = end;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${[...paths].map(([color, d]) => `<path fill="${color}" d="${d}"/>`).join("")}</svg>`;
}
