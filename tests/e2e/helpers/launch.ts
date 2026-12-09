import { existsSync } from 'node:fs';
import process from 'node:process';
import { chromium } from 'playwright';

/** Flags para WebGL por software (swiftshader) en headless. Los tests no dependen de fps reales. */
export const CHROMIUM_ARGS = [
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--autoplay-policy=no-user-gesture-required',
];

/** Binario de Chromium a usar: variable de entorno, navegador de Playwright, o instalación del sistema. */
export function chromiumExecutable(): string | undefined {
  if (process.env.PW_CHROMIUM) return process.env.PW_CHROMIUM;
  if (existsSync(chromium.executablePath())) return undefined;
  if (existsSync('/opt/pw-browsers/chromium')) return '/opt/pw-browsers/chromium';
  return '/usr/bin/google-chrome';
}
