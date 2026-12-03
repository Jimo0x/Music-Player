import type { Palette, Rgb } from "./palette";
import { formatListening, minutesLabel, type Recap } from "./recap";

/** Carte récapitulative à partager (format story 1080 × 1920), dessinée sur un canevas. */
export const CARD_W = 1080;
export const CARD_H = 1920;

export const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';

export function rgb([r, g, b]: Rgb, a = 1) {
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function loadImage(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Texte tronqué avec « … » pour tenir dans `max` pixels. */
export function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

export async function drawRecapCard(recap: Recap, palette: Palette | null, coverUrl: string | null): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d")!;
  const c1: Rgb = palette?.glow ?? [120, 90, 255];
  const c2: Rgb = palette?.secondary ?? [255, 80, 160];
  const base: Rgb = palette?.base ?? [16, 12, 30];

  // Fond : la teinte de la pochette n°1, en grands halos sur un fond sombre.
  ctx.fillStyle = rgb(base);
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  for (const [x, y, r, c, a] of [
    [150, 220, 900, c1, 0.75],
    [980, 1250, 950, c2, 0.55],
    [300, 1800, 700, c1, 0.35],
  ] as Array<[number, number, number, Rgb, number]>) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgb(c, a));
    g.addColorStop(1, rgb(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
  }

  ctx.fillStyle = "#fff";
  ctx.textBaseline = "alphabetic";
  ctx.font = `700 40px ${FONT}`;
  ctx.globalAlpha = 0.8;
  ctx.fillText(recap.period.kind === "all" ? "TOUTE MON HISTOIRE EN MUSIQUE" : recap.period.kind === "year" ? "MON ANNÉE EN MUSIQUE" : "MON MOIS EN MUSIQUE", 90, 150);
  ctx.globalAlpha = 1;
  ctx.font = `900 120px ${FONT}`;
  ctx.fillText(recap.period.kind === "all" ? "Depuis le début" : recap.period.kind === "year" ? String(recap.period.year) : fit(ctx, recap.label.replace(/^./, (c) => c.toUpperCase()), 900), 86, 280);

  // Pochette du morceau phare, légèrement inclinée.
  const cover = await loadImage(coverUrl);
  const size = 560;
  ctx.save();
  ctx.translate(CARD_W / 2, 650);
  ctx.rotate(-0.04);
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 60;
  ctx.shadowOffsetY = 24;
  roundRect(ctx, -size / 2, -size / 2, size, size, 36);
  ctx.fillStyle = rgb(c1, 0.9);
  ctx.fill();
  ctx.shadowColor = "transparent";
  if (cover) {
    ctx.clip();
    ctx.drawImage(cover, -size / 2, -size / 2, size, size);
  } else {
    ctx.fillStyle = "#fff";
    ctx.font = `900 220px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillText("♪", 0, 80);
    ctx.textAlign = "left";
  }
  ctx.restore();

  // Deux colonnes : artistes et morceaux.
  const colY = 1040;
  const colW = 430;
  const columns: Array<[string, string[]]> = [
    ["Top artistes", recap.topArtists.slice(0, 5).map((a) => a.label)],
    ["Top morceaux", recap.topTracks.slice(0, 5).map((t) => t.label)],
  ];
  columns.forEach(([title, items], col) => {
    const x = 90 + col * (colW + 70);
    ctx.font = `700 34px ${FONT}`;
    ctx.globalAlpha = 0.75;
    ctx.fillText(title, x, colY);
    ctx.globalAlpha = 1;
    items.forEach((item, i) => {
      const y = colY + 70 + i * 66;
      ctx.font = `800 40px ${FONT}`;
      ctx.globalAlpha = 0.55;
      ctx.fillText(String(i + 1), x, y);
      ctx.globalAlpha = 1;
      ctx.font = `700 40px ${FONT}`;
      ctx.fillText(fit(ctx, item, colW - 50), x + 44, y);
    });
  });

  // Chiffres clés.
  const statsY = 1530;
  const stats: Array<[string, string]> = [
    ["Minutes d'écoute", minutesLabel(recap.totalSecs)],
    ["Profil", recap.personality.title],
  ];
  stats.forEach(([label, value], col) => {
    const x = 90 + col * (colW + 70);
    ctx.font = `700 34px ${FONT}`;
    ctx.globalAlpha = 0.75;
    ctx.fillText(label, x, statsY);
    ctx.globalAlpha = 1;
    // Texte long (« Fan inconditionnel ») : la taille diminue avant de couper.
    let size = 72;
    ctx.font = `900 ${size}px ${FONT}`;
    while (size > 40 && ctx.measureText(value).width > colW) {
      size -= 4;
      ctx.font = `900 ${size}px ${FONT}`;
    }
    ctx.fillText(fit(ctx, value, colW), x, statsY + 84);
  });
  ctx.font = `600 30px ${FONT}`;
  ctx.globalAlpha = 0.7;
  ctx.fillText(`${formatListening(recap.totalSecs)} · ${recap.plays.toLocaleString("fr-FR")} écoutes · ${recap.artistCount} artistes`, 90, 1760);
  ctx.globalAlpha = 0.9;
  ctx.font = `800 34px ${FONT}`;
  ctx.fillText("Music Player", 90, 1840);
  ctx.globalAlpha = 1;
  return canvas;
}

const MONO = '"JetBrains Mono", "Cascadia Mono", Consolas, ui-monospace, monospace';

/**
 * Ticket de caisse de l'écoute (format story 1080 × 1920) : le même ticket que dans la story,
 * papier crème au bord déchiré sur le fond aux couleurs de la pochette n°1, à enregistrer ou à
 * partager.
 */
export async function drawReceiptCard(recap: Recap, palette: Palette | null, printedOn: string): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d")!;
  const c1: Rgb = palette?.glow ?? [120, 90, 255];
  const c2: Rgb = palette?.secondary ?? [255, 80, 160];
  const base: Rgb = palette?.base ?? [16, 12, 30];
  ctx.fillStyle = rgb(base);
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  for (const [x, y, r, c, a] of [
    [120, 200, 900, c1, 0.7],
    [1000, 1700, 900, c2, 0.55],
  ] as Array<[number, number, number, Rgb, number]>) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgb(c, a));
    g.addColorStop(1, rgb(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
  }

  const tracks = recap.topTracks.slice(0, 10);
  const lineH = 58;
  const paperW = 860;
  const x0 = (CARD_W - paperW) / 2;
  const pad = 56;
  const inner = paperW - pad * 2;
  // Hauteur : en-tête, lignes des morceaux, totaux, pied.
  const paperH = 330 + tracks.length * lineH + 300;
  const y0 = Math.max(120, (CARD_H - paperH) / 2 - 40);

  // Papier, légèrement incliné, avec une ombre ; bord bas déchiré (dents en demi-cercles).
  ctx.save();
  ctx.translate(CARD_W / 2, y0 + paperH / 2);
  ctx.rotate(-0.015);
  ctx.translate(-CARD_W / 2, -(y0 + paperH / 2));
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 60;
  ctx.shadowOffsetY = 26;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x0 + paperW, y0);
  ctx.lineTo(x0 + paperW, y0 + paperH);
  const tooth = 20;
  for (let x = x0 + paperW; x > x0; x -= tooth * 2) {
    ctx.arc(x - tooth, y0 + paperH, tooth, 0, Math.PI, true);
  }
  ctx.lineTo(x0, y0);
  ctx.closePath();
  ctx.fillStyle = "#f6f3ea";
  ctx.fill();
  ctx.shadowColor = "transparent";

  const ink = "#1c1c1c";
  ctx.fillStyle = ink;
  ctx.textBaseline = "alphabetic";
  const center = (text: string, y: number) => {
    ctx.textAlign = "center";
    ctx.fillText(text, CARD_W / 2, y);
    ctx.textAlign = "left";
  };
  const rule = (y: number) => {
    ctx.save();
    ctx.strokeStyle = "rgba(0,0,0,0.4)";
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.moveTo(x0 + pad, y);
    ctx.lineTo(x0 + paperW - pad, y);
    ctx.stroke();
    ctx.restore();
  };
  const row = (left: string, right: string, y: number, font: string) => {
    ctx.font = font;
    const rightW = ctx.measureText(right).width;
    ctx.fillText(fit(ctx, left, inner - rightW - 30), x0 + pad, y);
    ctx.textAlign = "right";
    ctx.fillText(right, x0 + paperW - pad, y);
    ctx.textAlign = "left";
  };

  let y = y0 + 110;
  ctx.font = `800 52px ${MONO}`;
  center("M U S I C   P L A Y E R", y);
  y += 56;
  ctx.globalAlpha = 0.7;
  ctx.font = `500 30px ${MONO}`;
  center(`${recap.label.toUpperCase()} · ${printedOn}`, y);
  ctx.globalAlpha = 1;
  y += 50;
  rule(y);
  y += 70;
  tracks.forEach((t) => {
    row(t.label, `${t.plays}× · ${formatListening(t.secs)}`, y, `500 34px ${MONO}`);
    y += lineH;
  });
  y += 6;
  rule(y);
  y += 66;
  row("Morceaux différents", recap.trackCount.toLocaleString("fr-FR"), y, `500 32px ${MONO}`);
  y += 52;
  row("Artistes", recap.artistCount.toLocaleString("fr-FR"), y, `500 32px ${MONO}`);
  y += 74;
  row("TOTAL", formatListening(recap.totalSecs), y, `800 46px ${MONO}`);
  y += 78;
  ctx.globalAlpha = 0.65;
  ctx.font = `500 28px ${MONO}`;
  center("Merci d'avoir écouté ♪", y);
  ctx.globalAlpha = 1;
  ctx.restore();

  // Signature en bas, sur le fond.
  ctx.fillStyle = "#fff";
  ctx.globalAlpha = 0.85;
  ctx.font = `800 34px ${FONT}`;
  ctx.fillText("Music Player", 90, CARD_H - 80);
  ctx.globalAlpha = 1;
  return canvas;
}

export function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error("Image impossible à produire."));
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, "image/png");
  });
}
