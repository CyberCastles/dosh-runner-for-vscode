import * as https from 'https';
import * as http from 'http';
import * as path from 'path';
import * as fs from 'fs';
import { DeploymentProvider, DeploymentConfig } from '../deploymentProvider';

export class HttpDeployer implements DeploymentProvider {
    private config: DeploymentConfig | null = null;

    async connect(config: DeploymentConfig): Promise<void> {
        this.config = config;
        // Test connection with a simple HEAD request
        return new Promise((resolve, reject) => {
            const protocol = config.type === 'https' ? https : http;
            const url = `${config.type}://${config.host}:${config.port}${config.remotePath}`;
            
            const req = protocol.request(url, {
                method: 'HEAD',
                headers: this.getHeaders(config)
            }, (res) => {
                if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) {
                    resolve();
                } else {
                    reject(new Error(`HTTP connection failed with status: ${res.statusCode}`));
                }
            });

            req.on('error', (error) => {
                reject(new Error(`Failed to connect: ${error.message}`));
            });

            req.end();
        });
    }

    async deploy(localPath: string, config: DeploymentConfig): Promise<void> {
        const fullLocalPath = path.join(localPath, config.localPath);
        
        if (!fs.existsSync(fullLocalPath)) {
            throw new Error(`Local path does not exist: ${fullLocalPath}`);
        }

        await this.uploadDirectory(fullLocalPath, config.remotePath, config.exclude || [], config);
    }

    async disconnect(): Promise<void> {
        this.config = null;
    }

    private async uploadDirectory(localDir: string, remoteDir: string, exclude: string[], config: DeploymentConfig): Promise<void> {
        const items = fs.readdirSync(localDir);

        for (const item of items) {
            const localItemPath = path.join(localDir, item);
            const remoteItemPath = path.posix.join(remoteDir, item);

            if (this.shouldExclude(localItemPath, exclude)) {
                continue;
            }

            const stat = fs.statSync(localItemPath);

            if (stat.isDirectory()) {
                await this.uploadDirectory(localItemPath, remoteItemPath, exclude, config);
            } else {
                await this.uploadFile(localItemPath, remoteItemPath, config);
            }
        }
    }

    private async uploadFile(localFile: string, remotePath: string, config: DeploymentConfig): Promise<void> {
        return new Promise((resolve, reject) => {
            const fileContent = fs.readFileSync(localFile);
            const protocol = config.type === 'https' ? https : http;
            const url = `${config.type}://${config.host}:${config.port}${remotePath}`;

            const options = {
                method: 'PUT',
                headers: {
                    ...this.getHeaders(config),
                    /* eslint-disable @typescript-eslint/naming-convention */
                    'Content-Length': fileContent.length,
                    'Content-Type': this.getContentType(localFile)
                    /* eslint-enable @typescript-eslint/naming-convention */
                }
            };

            const req = protocol.request(url, options, (res) => {
                let data = '';
                res.on('data', (chunk) => {
                    data += chunk;
                });
                res.on('end', () => {
                    if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                        resolve();
                    } else {
                        reject(new Error(`Upload failed with status ${res.statusCode}: ${data}`));
                    }
                });
            });

            req.on('error', (error) => {
                reject(new Error(`Failed to upload ${localFile}: ${error.message}`));
            });

            req.write(fileContent);
            req.end();
        });
    }

    private getHeaders(config: DeploymentConfig): Record<string, string> {
        const headers: Record<string, string> = {};

        if (config.apiKey) {
            headers['X-API-Key'] = config.apiKey;
        }

        if (config.bearerToken) {
            headers['Authorization'] = `Bearer ${config.bearerToken}`;
        }

        if (config.username && config.password) {
            const auth = Buffer.from(`${config.username}:${config.password}`).toString('base64');
            headers['Authorization'] = `Basic ${auth}`;
        }

        return headers;
    }

    private getContentType(filePath: string): string {
        const ext = path.extname(filePath).toLowerCase();
        /* eslint-disable @typescript-eslint/naming-convention */
        const contentTypes: Record<string, string> = {
            '.html': 'text/html',
            '.css': 'text/css',
            '.js': 'application/javascript',
            '.json': 'application/json',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.gif': 'image/gif',
            '.svg': 'image/svg+xml',
            '.txt': 'text/plain',
            '.xml': 'application/xml',
        };
        /* eslint-enable @typescript-eslint/naming-convention */
        return contentTypes[ext] || 'application/octet-stream';
    }

    private shouldExclude(filePath: string, patterns: string[]): boolean {
        const normalizedPath = filePath.replace(/\\/g, '/');
        
        for (const pattern of patterns) {
            const regex = this.globToRegex(pattern);
            if (regex.test(normalizedPath)) {
                return true;
            }
        }
        
        return false;
    }

    private globToRegex(glob: string): RegExp {
        const regexString = glob
            .replace(/\./g, '\\.')
            .replace(/\*\*/g, '.*')
            .replace(/\*/g, '[^/]*')
            .replace(/\?/g, '.');
        
        return new RegExp(regexString);
    }
}
