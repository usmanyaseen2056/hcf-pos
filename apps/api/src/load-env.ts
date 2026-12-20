/**
 * Read the .env file before anything else loads (main.ts imports this first).
 *
 * Some libraries read their settings once, when they load: Playwright takes the Chromium folder
 * from PLAYWRIGHT_BROWSERS_PATH at that moment. On the shop PC that setting is only in
 * C:\HCF-POS\.env (the installer put Chromium in C:\HCF-POS\browsers), so reading .env later,
 * in bootstrap(), was too late: invoice PDFs failed on Windows (install test, 2026-12-17).
 */
import { loadEnvFile } from './config.js';

loadEnvFile();
