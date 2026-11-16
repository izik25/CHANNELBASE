import sharp from "sharp";

export const LOGO_SIZE = 1024;

const GRADIENTS: [string, string][] = [
  ["#6366f1", "#a855f7"],
  ["#f97316", "#ec4899"],
  ["#0ea5e9", "#6366f1"],
  ["#10b981", "#0ea5e9"],
  ["#f59e0b", "#ef4444"],
  ["#8b5cf6", "#ec4899"],
];

function initialsOf(name: string): string {
  const words = name.replace(/^the\s+/i, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters = words.length > 1 ? words.slice(0, 2).map((w) => [...w][0]) : [...(words[0] ?? "C")].slice(0, 2);
  return letters.join("").toUpperCase();
}

/**
 * A clean initials-on-gradient logo, used when no real image provider is configured: unlike the
 * generic mock placeholder ("MOCK ASSET" + prompt text) it is something a channel can actually
 * wear as its avatar. The gradient is picked from the name so regenerating is stable.
 */
export async function generateMonogramLogoPng(name: string, variant = 0): Promise<Buffer> {
  const hash = [...name].reduce((h, ch) => (h * 31 + ch.codePointAt(0)!) >>> 0, 7);
  const [from, to] = GRADIENTS[(hash + variant) % GRADIENTS.length]!;
  const initials = initialsOf(name).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const fontSize = initials.length > 1 ? 400 : 520;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${LOGO_SIZE}" height="${LOGO_SIZE}" viewBox="0 0 ${LOGO_SIZE} ${LOGO_SIZE}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${from}"/>
      <stop offset="100%" stop-color="${to}"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#g)"/>
  <circle cx="512" cy="512" r="400" fill="white" fill-opacity="0.12"/>
  <text x="50%" y="50%" dy="0.35em" font-family="DejaVu Sans, sans-serif" font-weight="bold" font-size="${fontSize}" fill="white" text-anchor="middle">${initials}</text>
</svg>`;
  return sharp(Buffer.from(svg, "utf-8")).png().toBuffer();
}

/** Crops and scales any image to exactly width x height as PNG; throws if the bytes are not an image sharp can read. */
export async function coverResizePng(input: Buffer, width: number, height: number): Promise<Buffer> {
  return sharp(input).rotate().resize(width, height, { fit: "cover" }).png().toBuffer();
}

/** Re-encodes a user-uploaded logo as a square PNG. */
export async function normalizeLogoImage(input: Buffer): Promise<Buffer> {
  return coverResizePng(input, LOGO_SIZE, LOGO_SIZE);
}
