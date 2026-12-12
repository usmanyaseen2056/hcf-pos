import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const appDir = path.resolve(process.argv[2]);
const apiDir = path.join(appDir, 'apps', 'api');
const nodeWindowsPath = path.join(apiDir, 'node_modules', 'node-windows');
const { Service } = require(nodeWindowsPath);
const service = new Service({
  name: 'HCF-POS',
  description: 'Home Comfort Furniture POS API and web app',
  script: path.join(apiDir, 'dist', 'main.js'),
  execPath: process.execPath,
  workingDirectory: apiDir,
  // The wrapper's logs go to C:\HCF-POS\logs (the service may write there; it rotates them itself).
  logpath: path.join(appDir, 'logs'),
  logmode: 'roll-by-size',
  wait: 2,
  grow: 0.5,
  maxRestarts: 5,
});
const timeout = setTimeout(() => {
  console.error('Timed out while registering the HCF-POS Windows service.');
  process.exit(1);
}, 90_000);

service.on('install', () => {
  clearTimeout(timeout);
  console.log('HCF-POS Windows service registered.');
  process.exit(0);
});
service.on('error', (error) => {
  clearTimeout(timeout);
  console.error('Could not register the HCF-POS Windows service:', error);
  process.exit(1);
});
service.install();
