import * as vscode from 'vscode';
import * as https from 'https';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import { AddressInfo } from 'net';

interface ServerInfo {
    server: https.Server | http.Server;
    port: number;
    protocol: 'http' | 'https';
}

const activeServers: Map<string, ServerInfo> = new Map();

export function activateLocalServer(context: vscode.ExtensionContext) {
    const startServerCommand = vscode.commands.registerCommand('webDeployer.startLocalServer', async () => {
        await startLocalServer(context);
    });

    const stopServerCommand = vscode.commands.registerCommand('webDeployer.stopLocalServer', async () => {
        await stopLocalServer();
    });

    const openBrowserCommand = vscode.commands.registerCommand('webDeployer.openInBrowser', async () => {
        await openInBrowser();
    });

    context.subscriptions.push(startServerCommand, stopServerCommand, openBrowserCommand);
}

async function startLocalServer(context: vscode.ExtensionContext) {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (!workspaceFolder) {
        vscode.window.showErrorMessage('No workspace folder open');
        return;
    }

    // Check if server already running
    if (activeServers.has(workspaceFolder.uri.fsPath)) {
        const info = activeServers.get(workspaceFolder.uri.fsPath)!;
        vscode.window.showInformationMessage(
            `Server already running at ${info.protocol}://localhost:${info.port}`,
            'Open Browser'
        ).then(choice => {
            if (choice === 'Open Browser') {
                vscode.env.openExternal(vscode.Uri.parse(`${info.protocol}://localhost:${info.port}`));
            }
        });
        return;
    }

    // Ask for directory to serve
    const servePath = await vscode.window.showInputBox({
        prompt: 'Enter directory to serve (relative to workspace root)',
        value: './',
        placeHolder: './dist'
    });

    if (servePath === undefined) {
        return;
    }

    const fullPath = path.join(workspaceFolder.uri.fsPath, servePath);
    
    if (!fs.existsSync(fullPath)) {
        vscode.window.showErrorMessage(`Directory does not exist: ${fullPath}`);
        return;
    }

    // Ask for protocol
    const protocol = await vscode.window.showQuickPick(['https', 'http'], {
        placeHolder: 'Select protocol (HTTPS recommended)'
    }) as 'https' | 'http' | undefined;

    if (!protocol) {
        return;
    }

    // Find and suggest available ports
    const suggestedPorts = await findMultipleAvailablePorts([3000, 8080, 5000, 8000, 3001]);
    const portSuggestions = suggestedPorts.map((p: number) => ({
        label: p.toString(),
        description: p === 3000 ? '(Default)' : p === 8080 ? '(Common)' : ''
    }));
    portSuggestions.push({
        label: 'Custom...',
        description: 'Enter a custom port number'
    });

    const portChoice = await vscode.window.showQuickPick(portSuggestions, {
        placeHolder: 'Select an available port or choose custom'
    });

    if (!portChoice) {
        return;
    }

    let port: number;
    if (portChoice.label === 'Custom...') {
        const customPort = await vscode.window.showInputBox({
            prompt: 'Enter custom port number',
            value: '3000',
            validateInput: (value) => {
                const portNum = parseInt(value);
                if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
                    return 'Please enter a valid port number (1-65535)';
                }
                return null;
            }
        });

        if (!customPort) {
            return;
        }
        port = parseInt(customPort);
    } else {
        port = parseInt(portChoice.label);
    }

    try {
        let server: https.Server | http.Server;

        if (protocol === 'https') {
            // Generate self-signed certificate
            const { cert, key } = await generateSelfSignedCert(context);
            
            const options = {
                key: key,
                cert: cert
            };

            server = https.createServer(options, (req, res) => {
                handleRequest(req, res, fullPath);
            });
        } else {
            server = http.createServer((req, res) => {
                handleRequest(req, res, fullPath);
            });
        }

        server.listen(port, () => {
            activeServers.set(workspaceFolder.uri.fsPath, { server, port, protocol });
            
            const url = `${protocol}://localhost:${port}`;
            vscode.window.showInformationMessage(
                `🚀 Server started at ${url}`,
                'Open Browser',
                'Copy URL'
            ).then(choice => {
                if (choice === 'Open Browser') {
                    vscode.env.openExternal(vscode.Uri.parse(url));
                } else if (choice === 'Copy URL') {
                    vscode.env.clipboard.writeText(url);
                    vscode.window.showInformationMessage('URL copied to clipboard');
                }
            });
        });

        server.on('error', (err: NodeJS.ErrnoException) => {
            if (err.code === 'EADDRINUSE') {
                vscode.window.showErrorMessage(`Port ${port} is already in use`);
            } else {
                vscode.window.showErrorMessage(`Server error: ${err.message}`);
            }
            activeServers.delete(workspaceFolder.uri.fsPath);
        });

    } catch (error) {
        vscode.window.showErrorMessage(`Failed to start server: ${error}`);
    }
}

async function stopLocalServer() {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (!workspaceFolder) {
        vscode.window.showErrorMessage('No workspace folder open');
        return;
    }

    const serverInfo = activeServers.get(workspaceFolder.uri.fsPath);
    if (!serverInfo) {
        vscode.window.showInformationMessage('No server is currently running');
        return;
    }

    serverInfo.server.close(() => {
        activeServers.delete(workspaceFolder.uri.fsPath);
        vscode.window.showInformationMessage('Server stopped');
    });
}

async function openInBrowser() {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (!workspaceFolder) {
        vscode.window.showErrorMessage('No workspace folder open');
        return;
    }

    const serverInfo = activeServers.get(workspaceFolder.uri.fsPath);
    if (!serverInfo) {
        vscode.window.showInformationMessage('No server is running. Start one first!');
        return;
    }

    const url = `${serverInfo.protocol}://localhost:${serverInfo.port}`;
    vscode.env.openExternal(vscode.Uri.parse(url));
}

function handleRequest(req: http.IncomingMessage, res: http.ServerResponse, basePath: string) {
    let filePath = req.url === '/' ? '/index.html' : req.url || '/';
    
    // Remove query string
    filePath = filePath.split('?')[0];
    
    const fullPath = path.join(basePath, filePath);
    
    // Security: prevent directory traversal
    if (!fullPath.startsWith(basePath)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }

    fs.stat(fullPath, (err, stats) => {
        if (err) {
            console.error(`File not found: ${fullPath}`);
            res.writeHead(404, { 'contentType': 'text/html' });
            res.end(`
                <html>
                <body style="font-family: Arial; padding: 50px;">
                    <h1>404 - File Not Found</h1>
                    <p>Looking for: <code>${fullPath}</code></p>
                    <p>Base path: <code>${basePath}</code></p>
                    <p>Requested: <code>${req.url}</code></p>
                    <hr>
                    <p>Make sure you have an <strong>index.html</strong> file in the directory you're serving.</p>
                </body>
                </html>
            `);
            return;
        }

        if (stats.isDirectory()) {
            const indexPath = path.join(fullPath, 'index.html');
            if (fs.existsSync(indexPath)) {
                serveFile(indexPath, res);
            } else {
                res.writeHead(404, { 'contentType': 'text/html' });
                res.end(`
                    <html>
                    <body style="font-family: Arial; padding: 50px;">
                        <h1>404 - No index.html Found</h1>
                        <p>Directory: <code>${fullPath}</code></p>
                        <p>Create an <strong>index.html</strong> file in this directory.</p>
                    </body>
                    </html>
                `);
            }
        } else {
            serveFile(fullPath, res);
        }
    });
}

function serveFile(filePath: string, res: http.ServerResponse) {
    const ext = path.extname(filePath).toLowerCase();
    const contentTypes: Record<string, string> = {
        ['.html']: 'text/html',
        ['.css']: 'text/css',
        ['.js']: 'application/javascript',
        ['.json']: 'application/json',
        ['.png']: 'image/png',
        ['.jpg']: 'image/jpeg',
        ['.jpeg']: 'image/jpeg',
        ['.gif']: 'image/gif',
        ['.svg']: 'image/svg+xml',
        ['.ico']: 'image/x-icon',
        ['.txt']: 'text/plain',
        ['.xml']: 'application/xml',
        ['.pdf']: 'application/pdf'
    };

    const contentType = contentTypes[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, content) => {
        if (err) {
            res.writeHead(500);
            res.end('Internal server error');
            return;
        }

        res.writeHead(200, { 'contentType': contentType });
        res.end(content);
    });
}

async function findAvailablePort(startPort: number): Promise<number> {
    return new Promise((resolve) => {
        const server = http.createServer();
        server.listen(startPort, () => {
            const port = (server.address() as AddressInfo).port;
            server.close(() => resolve(port));
        });
        server.on('error', () => {
            resolve(findAvailablePort(startPort + 1));
        });
    });
}

async function findMultipleAvailablePorts(ports: number[]): Promise<number[]> {
    const availablePorts: number[] = [];
    
    for (const port of ports) {
        try {
            const isAvailable = await checkPortAvailable(port);
            if (isAvailable) {
                availablePorts.push(port);
            }
        } catch (e) {
            // Port not available, skip
        }
    }
    
    // If no suggested ports are available, find some starting from 3000
    if (availablePorts.length === 0) {
        for (let i = 0; i < 5; i++) {
            const port = await findAvailablePort(3000 + i);
            availablePorts.push(port);
        }
    }
    
    return availablePorts.slice(0, 5);
}

async function checkPortAvailable(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const server = http.createServer();
        server.listen(port, () => {
            server.close(() => resolve(true));
        });
        server.on('error', () => {
            resolve(false);
        });
    });
}

async function generateSelfSignedCert(context: vscode.ExtensionContext): Promise<{ cert: string, key: string }> {
    const certPath = path.join(context.globalStorageUri.fsPath, 'server-cert.pem');
    const keyPath = path.join(context.globalStorageUri.fsPath, 'server-key.pem');

    // Create storage directory if it doesn't exist
    if (!fs.existsSync(context.globalStorageUri.fsPath)) {
        fs.mkdirSync(context.globalStorageUri.fsPath, { recursive: true });
    }

    // Check if certificate already exists and is valid
    if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
        try {
            const cert = fs.readFileSync(certPath, 'utf8');
            const key = fs.readFileSync(keyPath, 'utf8');
            // Validate that the key is readable and properly formatted
            if (cert.includes('BEGIN CERTIFICATE') && key.includes('BEGIN') && 
                !cert.includes('3v3v3v') && cert.length > 200) {
                return { cert, key };
            }
        } catch (e) {
            // If files are corrupted, delete them
        }
        // Delete corrupted certificate files
        try {
            fs.unlinkSync(certPath);
            fs.unlinkSync(keyPath);
        } catch (e) {
            // Ignore delete errors
        }
    }

    // Generate new self-signed certificate using OpenSSL
    try {
        const certContent = await generateCertWithOpenSSL(certPath, keyPath);
        return certContent;
    } catch (error) {
        // Fallback: Show installation instructions
        const message = 'You must install OpenSSL to use HTTPS mode.\n\n' +
                       'Installation options:\n' +
                       '1. Windows: Run "winget install OpenSSL.OpenSSL" in PowerShell\n' +
                       '2. Or download from: https://slproweb.com/products/Win32OpenSSL.html\n\n' +
                       'Alternatively, use HTTP mode for local development.';
        
        vscode.window.showErrorMessage(message, 'Use HTTP Instead', 'Open Download Page').then(choice => {
            if (choice === 'Open Download Page') {
                vscode.env.openExternal(vscode.Uri.parse('https://slproweb.com/products/Win32OpenSSL.html'));
            }
        });
        
        throw new Error('OpenSSL is required for HTTPS. Please install OpenSSL or use HTTP mode.');
    }
}

function generateCertWithOpenSSL(certPath: string, keyPath: string): Promise<{ cert: string, key: string }> {
    return new Promise((resolve, reject) => {
        const opensslCmd = `openssl req -x509 -newkey rsa:2048 -nodes -sha256 -subj "/CN=localhost" -keyout "${keyPath}" -out "${certPath}" -days 365`;
        
        const proc = spawn(opensslCmd, [], { shell: true });
        
        proc.on('close', (code) => {
            if (code === 0 && fs.existsSync(certPath) && fs.existsSync(keyPath)) {
                resolve({
                    cert: fs.readFileSync(certPath, 'utf8'),
                    key: fs.readFileSync(keyPath, 'utf8')
                });
            } else {
                reject(new Error('OpenSSL failed'));
            }
        });

        proc.on('error', reject);
    });
}

export function deactivateLocalServer() {
    activeServers.forEach((info) => {
        info.server.close();
    });
    activeServers.clear();
}
