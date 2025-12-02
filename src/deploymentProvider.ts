export interface DeploymentConfig {
    name: string;
    type: 'ftp' | 'ftps' | 'sftp' | 'http' | 'https';
    host: string;
    port: number;
    username: string;
    password?: string;
    remotePath: string;
    localPath: string;
    exclude?: string[];
    apiKey?: string;
    bearerToken?: string;
}

export interface DeploymentProvider {
    connect(config: DeploymentConfig): Promise<void>;
    deploy(localPath: string, config: DeploymentConfig): Promise<void>;
    disconnect(): Promise<void>;
}
