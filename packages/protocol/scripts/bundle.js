import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');
if (!fs.existsSync(distDir)) {
  fs.mkdirSync(distDir, { recursive: true });
}

// Copy source to dist
fs.copyFileSync(
  path.resolve(__dirname, '../src/index.js'),
  path.resolve(distDir, 'index.js')
);

const types = `export declare const ProtocolVersions: { CURRENT: string };
export declare const MessageTypes: Record<string, string>;
export declare const CommandRiskLevel: Record<string, string>;
export declare const DiagnosticStatus: Record<string, string>;
export declare function validateEnvelope(envelope: any): { valid: boolean; error?: string };
export declare function createEnvelope(type: string, payload?: any, correlationId?: string | null): any;
`;

fs.writeFileSync(path.resolve(distDir, 'index.d.ts'), types, 'utf-8');
console.log('Built @your-pc/protocol');
