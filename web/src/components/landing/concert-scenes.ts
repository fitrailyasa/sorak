import QRCode from "qrcode";

import type { WarpCard } from "@/components/ui/warp-carousel";

/** Hero carousel cards. Each one is painted in card units (256 by 320) onto a canvas, then wrapped round the warp ring. */

type Ctx = CanvasRenderingContext2D;
type Fonts = { sans: string; mono: string };

const INK = "#090D16";
const VOLT = "#0055FF";

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function round(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

function cover(ctx: Ctx, img: HTMLImageElement, w: number, h: number) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

function glow(ctx: Ctx, x: number, y: number, r: number, color: string, alpha: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, hex(color, alpha));
  g.addColorStop(1, hex(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function hex(color: string, alpha: number) {
  const n = parseInt(color.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function text(ctx: Ctx, value: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = "left", spacing = 0) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  if ("letterSpacing" in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${spacing}px`;
  ctx.fillText(value, x, y);
  if ("letterSpacing" in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = "0px";
}

/** A crowd of heads, raised hands and phone screens along the bottom edge. */
function crowd(ctx: Ctx, seed: number, top: number, color: string, phones: number) {
  const rand = seeded(seed);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  for (let row = 0; row < 3; row += 1) {
    const y = top + row * 16;
    for (let x = -8; x < 270; x += 9 + rand() * 7) {
      const r = 6 + rand() * 3 + row * 1.2;
      const hy = y + rand() * 6;
      ctx.beginPath();
      ctx.arc(x, hy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(x, hy + r * 2.4, r * 1.9, r * 1.8, 0, 0, Math.PI * 2);
      ctx.fill();
      if (rand() < 0.28) {
        const side = rand() < 0.5 ? -1 : 1;
        const hx = x + side * (6 + rand() * 8);
        const hyTop = hy - 18 - rand() * 14;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(x + side * r * 0.9, hy + r);
        ctx.lineTo(hx, hyTop);
        ctx.stroke();
        if (rand() < phones) {
          ctx.save();
          glow(ctx, hx, hyTop - 4, 12, "#cfe6ff", 0.45);
          ctx.fillStyle = "#e8f2ff";
          round(ctx, hx - 3, hyTop - 9, 6, 10, 1.5);
          ctx.fill();
          ctx.restore();
          ctx.fillStyle = color;
        }
      }
    }
  }
}

function paintStage(fonts: Fonts) {
  return (ctx: Ctx, img: HTMLImageElement | null) => {
    if (img) {
      cover(ctx, img, 256, 320);
    } else {
      const sky = ctx.createLinearGradient(0, 0, 0, 320);
      sky.addColorStop(0, "#02040a");
      sky.addColorStop(0.5, "#06113a");
      sky.addColorStop(1, INK);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, 256, 320);
      glow(ctx, 128, 176, 150, VOLT, 0.55);

      // LED wall behind the stage
      const wall = ctx.createLinearGradient(54, 112, 202, 206);
      wall.addColorStop(0, "#0a2a8a");
      wall.addColorStop(0.5, "#1675fd");
      wall.addColorStop(1, "#0a2a8a");
      ctx.fillStyle = wall;
      ctx.fillRect(54, 112, 148, 98);
      ctx.fillStyle = "rgba(2, 6, 20, 0.35)";
      for (let y = 114; y < 210; y += 4) ctx.fillRect(54, y, 148, 1.4);
      glow(ctx, 128, 160, 60, "#9ee7ff", 0.5);

      // beams from the truss
      ctx.globalCompositeOperation = "lighter";
      const beams: [number, number, string][] = [[24, 150, "#9ee7ff"], [70, 210, VOLT], [128, 128, "#ffffff"], [186, 46, VOLT], [232, 106, "#9ee7ff"]];
      beams.forEach(([sx, tx, color], index) => {
        const g = ctx.createLinearGradient(sx, 20, tx, 300);
        g.addColorStop(0, hex(color, index === 2 ? 0.55 : 0.42));
        g.addColorStop(1, hex(color, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(sx - 2, 20);
        ctx.lineTo(tx - 34, 300);
        ctx.lineTo(tx + 34, 300);
        ctx.lineTo(sx + 2, 20);
        ctx.closePath();
        ctx.fill();
        glow(ctx, sx, 20, 14, color, 0.9);
      });
      ctx.globalCompositeOperation = "source-over";

      // truss
      ctx.fillStyle = "#0b0f1a";
      ctx.fillRect(0, 14, 256, 5);
      for (let x = 4; x < 256; x += 12) ctx.fillRect(x, 12, 2, 9);

      // stage deck and performer
      ctx.fillStyle = "#04060d";
      ctx.fillRect(0, 226, 256, 20);
      ctx.fillStyle = "rgba(158, 231, 255, 0.55)";
      ctx.fillRect(0, 226, 256, 1.2);
      ctx.fillStyle = "#03050b";
      ctx.beginPath();
      ctx.arc(128, 190, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(119, 226);
      ctx.lineTo(121, 200);
      ctx.quadraticCurveTo(128, 196, 135, 200);
      ctx.lineTo(137, 226);
      ctx.fill();
      ctx.strokeStyle = "#03050b";
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(134, 203);
      ctx.lineTo(146, 180);
      ctx.stroke();
      glow(ctx, 128, 196, 26, "#ffffff", 0.18);

      crowd(ctx, 7, 262, "#020309", 0.6);
    }
    const scrim = ctx.createLinearGradient(0, 190, 0, 320);
    scrim.addColorStop(0, "rgba(9, 13, 22, 0)");
    scrim.addColorStop(1, "rgba(9, 13, 22, 0.9)");
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 190, 256, 130);

    ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
    round(ctx, 16, 32, 70, 17, 8.5);
    ctx.fill();
    ctx.fillStyle = "#ff3b5c";
    ctx.beginPath();
    ctx.arc(26, 40.5, 3, 0, Math.PI * 2);
    ctx.fill();
    text(ctx, "LIVE NOW", 33, 43.5, `500 7.5px ${fonts.mono}`, "#ffffff", "left", 0.6);
    text(ctx, "Jakarta Soundfest", 17, 286, `800 17px ${fonts.sans}`, "#ffffff", "left", -0.4);
    text(ctx, "SAT 19:00 · GBK MADYA STADIUM", 17, 300, `400 7px ${fonts.mono}`, "rgba(255,255,255,0.7)", "left", 0.4);
  };
}

function paintPlayer(fonts: Fonts) {
  return (ctx: Ctx) => {
    const bg = ctx.createLinearGradient(0, 0, 256, 320);
    bg.addColorStop(0, "#0b1d5c");
    bg.addColorStop(0.6, "#070c1c");
    bg.addColorStop(1, INK);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 256, 320);
    glow(ctx, 128, 150, 140, VOLT, 0.5);

    // phone
    const px = 62;
    const py = 18;
    const pw = 132;
    const ph = 286;
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = "#1b1f29";
    round(ctx, px, py, pw, ph, 26);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = "#3a4050";
    ctx.lineWidth = 1;
    round(ctx, px + 0.5, py + 0.5, pw - 1, ph - 1, 26);
    ctx.stroke();
    const sx = px + 5;
    const sy = py + 5;
    const sw = pw - 10;
    const sh = ph - 10;
    const screen = ctx.createLinearGradient(0, sy, 0, sy + sh);
    screen.addColorStop(0, "#1d3a8f");
    screen.addColorStop(0.45, "#121826");
    screen.addColorStop(1, "#0c0f16");
    ctx.fillStyle = screen;
    round(ctx, sx, sy, sw, sh, 21);
    ctx.fill();
    ctx.fillStyle = "#000";
    round(ctx, px + pw / 2 - 18, sy + 6, 36, 10, 5);
    ctx.fill();
    text(ctx, "9:41", sx + 14, sy + 14, `500 6.5px ${fonts.mono}`, "#fff");
    ctx.fillStyle = "#fff";
    ctx.fillRect(sx + sw - 24, sy + 9, 11, 5);

    text(ctx, "PLAYING FROM", px + pw / 2, sy + 30, `500 5px ${fonts.mono}`, "rgba(255,255,255,0.6)", "center", 0.6);
    text(ctx, "Soundfest Live Set", px + pw / 2, sy + 38, `700 6.5px ${fonts.sans}`, "#fff", "center");

    // album art
    const ax = sx + 12;
    const ay = sy + 48;
    const as = sw - 24;
    ctx.save();
    round(ctx, ax, ay, as, as, 6);
    ctx.clip();
    const art = ctx.createLinearGradient(ax, ay, ax + as, ay + as);
    art.addColorStop(0, VOLT);
    art.addColorStop(1, "#071a4d");
    ctx.fillStyle = art;
    ctx.fillRect(ax, ay, as, as);
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 4; i += 1) {
      const g = ctx.createLinearGradient(ax + as / 2, ay, ax + 10 + i * 30, ay + as);
      g.addColorStop(0, "rgba(158, 231, 255, 0.5)");
      g.addColorStop(1, "rgba(158, 231, 255, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(ax + as / 2 - 2, ay);
      ctx.lineTo(ax + i * 32, ay + as);
      ctx.lineTo(ax + i * 32 + 16, ay + as);
      ctx.lineTo(ax + as / 2 + 2, ay);
      ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
    crowd(ctx, 21, ay + as - 22, "#030817", 0.5);
    text(ctx, "SOUNDFEST", ax + 9, ay + 18, `800 11px ${fonts.sans}`, "#fff", "left", -0.2);
    text(ctx, "LIVE · JAKARTA", ax + 9, ay + 27, `400 5.5px ${fonts.mono}`, "rgba(255,255,255,0.8)", "left", 0.5);
    ctx.restore();

    const ty = ay + as + 18;
    text(ctx, "Midnight Encore", ax, ty, `800 10px ${fonts.sans}`, "#fff", "left", -0.1);
    text(ctx, "Live at Jakarta Soundfest", ax, ty + 10, `500 6.5px ${fonts.sans}`, "rgba(255,255,255,0.6)");
    ctx.fillStyle = VOLT;
    ctx.beginPath();
    ctx.arc(ax + as - 5, ty - 3, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(ax + as - 7.5, ty - 3);
    ctx.lineTo(ax + as - 5.5, ty - 1);
    ctx.lineTo(ax + as - 2.5, ty - 5);
    ctx.stroke();

    // progress
    const by = ty + 22;
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    round(ctx, ax, by, as, 2.5, 1.25);
    ctx.fill();
    ctx.fillStyle = "#fff";
    round(ctx, ax, by, as * 0.42, 2.5, 1.25);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ax + as * 0.42, by + 1.25, 3.2, 0, Math.PI * 2);
    ctx.fill();
    text(ctx, "1:42", ax, by + 11, `400 5.5px ${fonts.mono}`, "rgba(255,255,255,0.6)");
    text(ctx, "-2:16", ax + as, by + 11, `400 5.5px ${fonts.mono}`, "rgba(255,255,255,0.6)", "right");

    // controls
    const cy = by + 32;
    const cx = px + pw / 2;
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#0c0f16";
    ctx.fillRect(cx - 4, cy - 5, 2.6, 10);
    ctx.fillRect(cx + 1.4, cy - 5, 2.6, 10);
    ctx.fillStyle = "#fff";
    [-1, 1].forEach((dir) => {
      const x = cx + dir * 30;
      ctx.beginPath();
      ctx.moveTo(x - dir * 4, cy - 5);
      ctx.lineTo(x + dir * 4, cy);
      ctx.lineTo(x - dir * 4, cy + 5);
      ctx.fill();
      ctx.fillRect(x + dir * 4 - (dir > 0 ? 0 : 1.6), cy - 5, 1.6, 10);
    });
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.fillRect(ax, cy - 1, 8, 1.4);
    ctx.fillRect(ax + as - 8, cy - 1, 8, 1.4);

    // the ticket chip under the player
    const chipY = cy + 24;
    ctx.fillStyle = "rgba(0, 85, 255, 0.9)";
    round(ctx, ax, chipY, as, 16, 8);
    ctx.fill();
    text(ctx, "SRK-1001 · GATE A", px + pw / 2, chipY + 10.5, `500 5.5px ${fonts.mono}`, "#fff", "center", 0.3);
  };
}

function paintTicket(fonts: Fonts) {
  const qr = QRCode.create("SRK.SRK-1001.DEMO", { errorCorrectionLevel: "M" }).modules;
  return (ctx: Ctx) => {
    const bg = ctx.createLinearGradient(0, 0, 256, 320);
    bg.addColorStop(0, "#1a6bff");
    bg.addColorStop(1, "#0036b3");
    const fillBg = () => {
      ctx.fillStyle = bg;
    };
    fillBg();
    ctx.fillRect(0, 0, 256, 320);
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 10;
    for (let x = -320; x < 320; x += 26) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 320, 320);
      ctx.stroke();
    }

    const tx = 22;
    const ty = 24;
    const tw = 212;
    const th = 272;
    const cut = 182;
    ctx.save();
    ctx.shadowColor = "rgba(2, 10, 40, 0.45)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = "#ffffff";
    round(ctx, tx, ty, tw, th, 12);
    ctx.fill();
    ctx.restore();
    fillBg();
    [tx, tx + tw].forEach((x) => {
      ctx.beginPath();
      ctx.arc(x, cut, 9, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(tx + 14, cut);
    ctx.lineTo(tx + tw - 14, cut);
    ctx.stroke();
    ctx.setLineDash([]);

    const l = tx + 16;
    const r = tx + tw - 16;
    text(ctx, "sorak", l, ty + 24, `800 11px ${fonts.sans}`, VOLT, "left", -0.3);
    text(ctx, "ADMIT ONE", r, ty + 23, `500 6.5px ${fonts.mono}`, "#64748b", "right", 0.8);
    text(ctx, "Jakarta Soundfest", l, ty + 52, `800 17px ${fonts.sans}`, "#0f172a", "left", -0.5);
    text(ctx, "VIP Festival · Gate A · Sat 19:00", l, ty + 65, `500 7.5px ${fonts.sans}`, "#64748b");
    ctx.fillStyle = "#e2e8f0";
    ctx.fillRect(l, ty + 78, r - l, 1);
    text(ctx, "TICKET NO.", l, ty + 96, `500 5.5px ${fonts.mono}`, "#94a3b8", "left", 0.6);
    text(ctx, "FACE PRICE", r, ty + 96, `500 5.5px ${fonts.mono}`, "#94a3b8", "right", 0.6);
    text(ctx, "SRK-1001", l, ty + 113, `500 15px ${fonts.mono}`, VOLT);
    text(ctx, "Rp850,000", r, ty + 113, `500 15px ${fonts.mono}`, "#0f172a", "right");
    text(ctx, "HOLDER", l, ty + 132, `500 5.5px ${fonts.mono}`, "#94a3b8", "left", 0.6);
    text(ctx, "RESALE CAP", r, ty + 132, `500 5.5px ${fonts.mono}`, "#94a3b8", "right", 0.6);
    text(ctx, "Registered fan", l, ty + 144, `700 8px ${fonts.sans}`, "#0f172a");
    text(ctx, "Rp935,000", r, ty + 144, `500 8px ${fonts.mono}`, "#0f172a", "right");

    // live QR
    const size = 82;
    const qx = l;
    const qy = cut + 14;
    const n = qr.size;
    const cell = size / n;
    ctx.fillStyle = "#0f172a";
    for (let row = 0; row < n; row += 1) {
      for (let col = 0; col < n; col += 1) {
        if (qr.data[row * n + col]) ctx.fillRect(qx + col * cell, qy + row * cell, cell + 0.15, cell + 0.15);
      }
    }
    // countdown ring
    const rx = r - 30;
    const ry = qy + 30;
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#e2e8f0";
    ctx.beginPath();
    ctx.arc(rx, ry, 22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = VOLT;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(rx, ry, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * 0.73);
    ctx.stroke();
    text(ctx, "22", rx - 1, ry + 4, `500 13px ${fonts.mono}`, "#0f172a", "center");
    text(ctx, "s", rx + 11, ry + 4, `500 6px ${fonts.mono}`, "#64748b", "left");
    text(ctx, "New code", rx, ry + 37, `700 7px ${fonts.sans}`, "#0f172a", "center");
    text(ctx, "every 30 seconds", rx, ry + 46, `500 6.5px ${fonts.sans}`, "#64748b", "center");
  };
}

function paintFestival(fonts: Fonts) {
  return (ctx: Ctx, img: HTMLImageElement | null) => {
    if (img) {
      cover(ctx, img, 256, 320);
    } else {
      const sky = ctx.createLinearGradient(0, 0, 0, 230);
      sky.addColorStop(0, "#050a1f");
      sky.addColorStop(0.45, "#0b2a8f");
      sky.addColorStop(0.8, "#3b82f6");
      sky.addColorStop(1, "#cfe6ff");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, 256, 320);
      const rand = seeded(42);
      for (let i = 0; i < 40; i += 1) {
        ctx.fillStyle = `rgba(255,255,255,${0.3 + rand() * 0.6})`;
        ctx.fillRect(rand() * 256, rand() * 110, 1.2, 1.2);
      }
      glow(ctx, 176, 200, 90, "#ffffff", 0.6);
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(176, 204, 22, 0, Math.PI * 2);
      ctx.fill();

      // ferris wheel
      const wx = 62;
      const wy = 168;
      ctx.strokeStyle = "#0a1230";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(wx, wy, 44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 1;
      for (let i = 0; i < 12; i += 1) {
        const a = (i / 12) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + Math.cos(a) * 44, wy + Math.sin(a) * 44);
        ctx.stroke();
        ctx.fillStyle = i % 3 === 0 ? "#9ee7ff" : "#0a1230";
        ctx.fillRect(wx + Math.cos(a) * 44 - 3, wy + Math.sin(a) * 44 - 2, 6, 6);
      }
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(wx - 26, 236);
      ctx.lineTo(wx, wy);
      ctx.lineTo(wx + 26, 236);
      ctx.stroke();

      // tents and flags
      ctx.fillStyle = "#081030";
      ctx.beginPath();
      ctx.moveTo(120, 236);
      ctx.lineTo(150, 198);
      ctx.lineTo(180, 236);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(196, 236);
      ctx.lineTo(222, 206);
      ctx.lineTo(256, 236);
      ctx.fill();
      ctx.fillRect(0, 232, 256, 90);
      [104, 236].forEach((x, i) => {
        ctx.fillRect(x, 150, 1.6, 86);
        ctx.fillStyle = i ? "#9ee7ff" : "#ffffff";
        ctx.beginPath();
        ctx.moveTo(x + 1.6, 150);
        ctx.lineTo(x + 18, 156);
        ctx.lineTo(x + 1.6, 162);
        ctx.fill();
        ctx.fillStyle = "#081030";
      });
      // confetti
      for (let i = 0; i < 26; i += 1) {
        ctx.save();
        ctx.translate(rand() * 256, 110 + rand() * 120);
        ctx.rotate(rand() * Math.PI);
        ctx.fillStyle = [VOLT, "#ffffff", "#9ee7ff"][i % 3];
        ctx.fillRect(-2, -1, 4, 2);
        ctx.restore();
      }
      crowd(ctx, 99, 248, "#040818", 0.35);
    }
    const scrim = ctx.createLinearGradient(0, 0, 0, 120);
    scrim.addColorStop(0, "rgba(9, 13, 22, 0.75)");
    scrim.addColorStop(1, "rgba(9, 13, 22, 0)");
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, 256, 120);
    text(ctx, "FESTIVAL PASS", 17, 38, `500 7px ${fonts.mono}`, "rgba(255,255,255,0.75)", "left", 1);
    text(ctx, "Fair for", 17, 60, `800 19px ${fonts.sans}`, "#fff", "left", -0.6);
    text(ctx, "every fan.", 17, 80, `800 19px ${fonts.sans}`, "#fff", "left", -0.6);

    ctx.fillStyle = "#ffffff";
    round(ctx, 16, 262, 100, 20, 10);
    ctx.fill();
    text(ctx, "2 TICKETS MAX", 66, 275.5, `500 7.5px ${fonts.mono}`, INK, "center", 0.6);
    ctx.fillStyle = VOLT;
    round(ctx, 16, 286, 120, 20, 10);
    ctx.fill();
    text(ctx, "110% RESALE CAP", 76, 299.5, `500 7.5px ${fonts.mono}`, "#ffffff", "center", 0.6);
  };
}

export function concertCards(fonts: Fonts): WarpCard[] {
  return [
    { title: "Live stage", value: "", alt: "Live concert stage at Jakarta Soundfest, Saturday 19:00.", glow: "#0055ff", paint: paintStage(fonts), /* drop a real photo at public/landing/stage.jpg and add: image: "/landing/stage.jpg" */ },
    { title: "Now playing", value: "", alt: "A phone music player showing the live set, with ticket SRK-1001 for Gate A.", glow: "#30afff", paint: paintPlayer(fonts) },
    { title: "Ticket", value: "", alt: "Ticket stub SRK-1001, face price Rp850,000, with a QR code that refreshes every 30 seconds.", glow: "#1675fd", paint: paintTicket(fonts) },
    { title: "Festival", value: "", alt: "Festival crowd at sunset. Two tickets max per fan and a 110% resale cap.", glow: "#9ee7ff", paint: paintFestival(fonts), /* image: "/landing/festival.jpg" */ },
  ];
}
