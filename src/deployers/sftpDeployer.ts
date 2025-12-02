import SftpClient from 'ssh2-sftp-client';
import * as path from 'path';
import * as fs from 'fs';
import { DeploymentProvider, DeploymentConfig } from '../deploymentProvider';

export class SftpDeployer implements DeploymentProvider {
    private client: SftpClient;

    constructor() {
        this.client = new SftpClient();
    }

    async connect(config: DeploymentConfig): Promise<void> {
        try {
            await this.client.connect({
                host: config.host,
                port: config.port,
                username: config.username,
                password: config.password
            });
        } catch (error) {
            throw new Error(`Failed to connect to SFTP server: ${error}`);
        }
    }

    async deploy(localPath: string, config: DeploymentConfig): Promise<void> {
        const fullLocalPath = path.join(localPath, config.localPath);
        
        if (!fs.existsSync(fullLocalPath)) {
            throw new Error(`Local path does not exist: ${fullLocalPath}`);
        }

        try {
            // Ensure remote directory exists
            await this.ensureRemoteDir(config.remotePath);
            
            // Upload directory
            await this.uploadDirectory(fullLocalPath, config.remotePath, config.exclude || []);
        } catch (error) {
            throw new Error(`Failed to deploy files: ${error}`);
        }
    }

    async disconnect(): Promise<void> {
        await this.client.end();
    }

    private async ensureRemoteDir(remotePath: string): Promise<void> {
        try {
            const exists = await this.client.exists(remotePath);
            if (!exists) {
                await this.client.mkdir(remotePath, true);
            }
        } catch (error) {
            console.error('Failed to ensure remote directory:', error);
        }
    }

    private async uploadDirectory(localDir: string, remoteDir: string, exclude: string[]): Promise<void> {
        const items = fs.readdirSync(localDir);

        for (const item of items) {
            const localItemPath = path.join(localDir, item);
            const remoteItemPath = path.posix.join(remoteDir, item);

            // Check if item should be excluded
            if (this.shouldExclude(localItemPath, exclude)) {
                continue;
            }

            const stat = fs.statSync(localItemPath);

            if (stat.isDirectory()) {
                await this.ensureRemoteDir(remoteItemPath);
                await this.uploadDirectory(localItemPath, remoteItemPath, exclude);
            } else {
                await this.client.put(localItemPath, remoteItemPath);
            }
        }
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
