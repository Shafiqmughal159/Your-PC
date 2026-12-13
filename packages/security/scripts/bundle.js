import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');
if (!fs.existsSync(distDir)) {
  fs.mkdirSync(distDir, { recursive: true });
}

fs.copyFileSync(
  path.resolve(__dirname, '../src/index.js'),
  path.resolve(distDir, 'index.js')
);

const types = `export declare function hashPassword(plainPassword: string, salt?: string | null): Promise<{ hash: string; salt: string }>;
export declare function verifyPassword(plainPassword: string, storedHash: string, storedSalt: string): Promise<boolean>;
export declare function generateSecureToken(byteLength?: number): string;
export declare function generatePairingCode(): string;
export declare function signPayload(payload: any, secret: string): string;
export declare function verifySignedPayload(token: string, secret: string): any;
export declare function classifyCommandRisk(command: string): { level: string; reason: string };
export declare function sanitizePath(targetPath: string, allowedRoots?: string[]): { valid: boolean; resolvedPath?: string; error?: string };
`;

fs.writeFileSync(path.resolve(distDir, 'index.d.ts'), types, 'utf-8');
console.log('Built @your-pc/security');
