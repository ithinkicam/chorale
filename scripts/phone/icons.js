import { deflateSync, crc32 } from "node:zlib";

const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function iconPng(rows, size, background) {
  const scale = Math.max(1, Math.floor((size * 0.84) / rows.length));
  const offset = Math.floor((size - rows.length * scale) / 2);
  const fill = rgb(background);
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    const line = y * (size * 3 + 1);
    for (let x = 0; x < size; x++) {
      const px = Math.floor((x - offset) / scale),
        py = Math.floor((y - offset) / scale);
      const color = rows[py]?.[px];
      raw.set(color ? rgb(color) : fill, line + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
