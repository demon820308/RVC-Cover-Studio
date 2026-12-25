import type { DualTheme } from '../types';
import { BASE_DUAL_THEME } from '../services/baseThemes';

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lit = Math.max(0, Math.min(100, l)) / 100;
  const a = sat * Math.min(lit, 1 - lit);
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    const color = lit - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s * 100, l * 100];
}

export async function extractDualThemeFromCover(coverUrl: string): Promise<DualTheme> {
  if (!coverUrl) return BASE_DUAL_THEME;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const cv = document.createElement('canvas');
        cv.width = 24;
        cv.height = 24;
        const ctx = cv.getContext('2d');
        if (!ctx) {
          resolve(BASE_DUAL_THEME);
          return;
        }
        ctx.drawImage(img, 0, 0, 24, 24);
        const { data } = ctx.getImageData(0, 0, 24, 24);
        let bestH = 220;
        let bestS = 45;
        let bestScore = -1;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          if (data[i + 3] < 128) continue;
          sumR += r;
          sumG += g;
          sumB += b;
          count++;
          const [h, s, l] = rgbToHsl(r, g, b);
          const lumPenalty = 1 - Math.abs(l - 50) / 55;
          const score = s * Math.max(0.15, lumPenalty);
          if (score > bestScore) {
            bestScore = score;
            bestH = h;
            bestS = s;
          }
        }
        if (!count) {
          resolve(BASE_DUAL_THEME);
          return;
        }
        if (bestScore < 12) {
          const [avgH, avgS] = rgbToHsl(sumR / count, sumG / count, sumB / count);
          bestH = avgH;
          bestS = avgS;
        }
        const sat = Math.max(24, Math.min(72, bestS));
        resolve({
          dark: {
            name: 'Cover Dark',
            backgroundColor: hslToHex(bestH, Math.min(36, sat * 0.6), 9),
            primaryColor: hslToHex(bestH, Math.min(20, sat * 0.3), 94),
            accentColor: hslToHex(bestH, Math.max(55, sat), 68),
            secondaryColor: hslToHex(bestH, Math.min(28, sat * 0.4), 60),
            fontStyle: 'sans',
            animationIntensity: 'normal',
          },
          light: {
            name: 'Cover Daylight',
            backgroundColor: hslToHex(bestH, Math.min(24, sat * 0.35), 95),
            primaryColor: hslToHex(bestH, Math.min(22, sat * 0.35), 14),
            accentColor: hslToHex(bestH, Math.max(58, sat), 44),
            secondaryColor: hslToHex(bestH, Math.min(24, sat * 0.4), 38),
            fontStyle: 'sans',
            animationIntensity: 'normal',
          },
        });
      } catch {
        resolve(BASE_DUAL_THEME);
      }
    };
    img.onerror = () => resolve(BASE_DUAL_THEME);
    img.src = coverUrl;
  });
}
