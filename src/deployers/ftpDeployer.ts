import * as ftp from 'basic-ftp';
import * as path from 'path';
import * as fs from 'fs';
import { DeploymentProvider, DeploymentConfig } from '../deploymentProvider';

export class FtpDeployer implements DeploymentProvider {
    private client: ftp.Client;

    constructor() {
        this.client = new ftp.Client();
        this.client.ftp.verbose = false;
    }

    async connect(config: DeploymentConfig): Promise<void> {
        try {
            await this.client.access({
                host: config.host,
                port: config.port,
                user: config.username,
                password: config.password,
                secure: config.type === 'ftps'
            });
        } catch (error) {
            throw new Error(`Failed to connect to FTP server: ${error}`);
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
        this.client.close();
    }

    private async ensureRemoteDir(remotePath: string): Promise<void> {
        try {
            await this.client.ensureDir(remotePath);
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
                await this.client.uploadFrom(localItemPath, remoteItemPath);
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
