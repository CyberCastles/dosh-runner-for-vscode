import * as vscode from 'vscode';
import { DeploymentProvider } from './deploymentProvider';
import { DeploymentTreeProvider } from './deploymentTreeProvider';
import { FtpDeployer } from './deployers/ftpDeployer';
import { SftpDeployer } from './deployers/sftpDeployer';
import { HttpDeployer } from './deployers/httpDeployer';
import { activateLocalServer, deactivateLocalServer } from './localServer';

interface DeploymentConfig {
    name: string;
    type: 'ftp' | 'ftps' | 'sftp' | 'http' | 'https';
    host: string;
    port: number;
    username: string;
    remotePath: string;
    localPath: string;
    exclude: string[];
    apiKey?: string;
    bearerToken?: string;
}

let deploymentTreeProvider: DeploymentTreeProvider;

export function activate(context: vscode.ExtensionContext) {
    console.log('Web Deployer extension is now active');

    // Activate local server commands
    activateLocalServer(context);

    deploymentTreeProvider = new DeploymentTreeProvider();
    const treeView = vscode.window.createTreeView('webDeployerView', {
        treeDataProvider: deploymentTreeProvider
    });

    // Register commands
    const deployCommand = vscode.commands.registerCommand('webDeployer.deploy', async () => {
        await deployProject();
    });

    const addDeploymentCommand = vscode.commands.registerCommand('webDeployer.addDeployment', async () => {
        await addDeploymentConfiguration();
    });

    const editDeploymentCommand = vscode.commands.registerCommand('webDeployer.editDeployment', async (item) => {
        await editDeploymentConfiguration(item);
    });

    const deleteDeploymentCommand = vscode.commands.registerCommand('webDeployer.deleteDeployment', async (item) => {
        await deleteDeploymentConfiguration(item);
    });

    const deploySelectedCommand = vscode.commands.registerCommand('webDeployer.deploySelected', async (item) => {
        await deployWithConfiguration(item.config);
    });

    const refreshCommand = vscode.commands.registerCommand('webDeployer.refreshDeployments', () => {
        deploymentTreeProvider.refresh();
    });

    context.subscriptions.push(
        deployCommand,
        addDeploymentCommand,
        editDeploymentCommand,
        deleteDeploymentCommand,
        deploySelectedCommand,
        refreshCommand,
        treeView
    );
}

async function deployProject() {
    const config = vscode.workspace.getConfiguration('webDeployer');
    const deployments = config.get<DeploymentConfig[]>('deployments', []);

    if (deployments.length === 0) {
        const result = await vscode.window.showInformationMessage(
            'No deployment configurations found. Would you like to add one?',
            'Add Configuration'
        );
        if (result === 'Add Configuration') {
            await addDeploymentConfiguration();
        }
        return;
    }

    const selected = await vscode.window.showQuickPick(
        deployments.map(d => ({
            label: d.name,
            description: `${d.type}://${d.host}${d.remotePath || ''}`,
            deployment: d
        })),
        { placeHolder: 'Select a deployment configuration' }
    );

    if (selected) {
        await deployWithConfiguration(selected.deployment);
    }
}

async function deployWithConfiguration(deployment: DeploymentConfig) {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (!workspaceFolder) {
        vscode.window.showErrorMessage('No workspace folder open');
        return;
    }

    // Get password from user (stored securely in keychain)
    const password = await vscode.window.showInputBox({
        prompt: `Enter password for ${deployment.username}@${deployment.host}`,
        password: true
    });

    if (!password) {
        return;
    }

    const config = {
        ...deployment,
        password
    };

    let deployer: DeploymentProvider;
    
    switch (deployment.type) {
        case 'ftp':
        case 'ftps':
            deployer = new FtpDeployer();
            break;
        case 'sftp':
            deployer = new SftpDeployer();
            break;
        case 'http':
        case 'https':
            deployer = new HttpDeployer();
            break;
        default:
            vscode.window.showErrorMessage(`Unsupported deployment type: ${deployment.type}`);
            return;
    }

    await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: `Deploying to ${deployment.name}`,
        cancellable: false
    }, async (progress) => {
        try {
            progress.report({ message: 'Connecting...' });
            await deployer.connect(config);

            progress.report({ message: 'Uploading files...' });
            await deployer.deploy(workspaceFolder.uri.fsPath, config);

            progress.report({ message: 'Disconnecting...' });
            await deployer.disconnect();

            vscode.window.showInformationMessage(`Successfully deployed to ${deployment.name}`);
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage(`Deployment failed: ${errorMessage}`);
            console.error('Deployment error:', error);
        }
    });
}

async function addDeploymentConfiguration() {
    const name = await vscode.window.showInputBox({
        prompt: 'Enter a name for this deployment configuration',
        placeHolder: 'Production Server'
    });

    if (!name) {
        return;
    }

    const type = await vscode.window.showQuickPick(['ftp', 'ftps', 'sftp', 'http', 'https'], {
        placeHolder: 'Select deployment type'
    }) as 'ftp' | 'ftps' | 'sftp' | 'http' | 'https' | undefined;

    if (!type) {
        return;
    }

    const host = await vscode.window.showInputBox({
        prompt: 'Enter server hostname',
        placeHolder: 'ftp.example.com'
    });

    if (!host) {
        return;
    }

    let portDefault = '21';
    if (type === 'sftp') {
        portDefault = '22';
    } else if (type === 'http') {
        portDefault = '80';
    } else if (type === 'https') {
        portDefault = '443';
    }
    
    const portInput = await vscode.window.showInputBox({
        prompt: 'Enter server port',
        value: portDefault,
        validateInput: (value) => {
            const port = parseInt(value);
            if (isNaN(port) || port < 1 || port > 65535) {
                return 'Please enter a valid port number (1-65535)';
            }
            return null;
        }
    });

    if (!portInput) {
        return;
    }

    const port = parseInt(portInput);

    const username = await vscode.window.showInputBox({
        prompt: 'Enter username',
        placeHolder: 'user'
    });

    if (!username) {
        return;
    }

    const remotePath = await vscode.window.showInputBox({
        prompt: 'Enter remote path (optional)',
        placeHolder: '/public_html'
    });

    const localPath = await vscode.window.showInputBox({
        prompt: 'Enter local path relative to workspace (optional, leave empty for root)',
        placeHolder: 'dist'
    });

    const newDeployment: DeploymentConfig = {
        name,
        type,
        host,
        port,
        username,
        remotePath: remotePath || '/',
        localPath: localPath || './',
        exclude: ['node_modules/**', '.git/**', '.vscode/**', '*.log']
    };

    const config = vscode.workspace.getConfiguration('webDeployer');
    const deployments = config.get<DeploymentConfig[]>('deployments', []);
    deployments.push(newDeployment);
    
    await config.update('deployments', deployments, vscode.ConfigurationTarget.Workspace);
    vscode.window.showInformationMessage(`Deployment configuration "${name}" added successfully`);
    
    // Refresh the tree view to show the new deployment
    deploymentTreeProvider.refresh();
}

async function editDeploymentConfiguration(item: { config: DeploymentConfig }) {
    const config = vscode.workspace.getConfiguration('webDeployer');
    const deployments = config.get<DeploymentConfig[]>('deployments', []);
    const index = deployments.findIndex(d => d.name === item.config.name);
    
    if (index === -1) {
        vscode.window.showErrorMessage('Deployment configuration not found');
        return;
    }

    // Open settings UI for the specific deployment
    await vscode.commands.executeCommand('workbench.action.openSettings', 'webDeployer.deployments');
    vscode.window.showInformationMessage(`Edit the "${item.config.name}" configuration in the settings`);
}

async function deleteDeploymentConfiguration(item: { config: DeploymentConfig }) {
    const result = await vscode.window.showWarningMessage(
        `Are you sure you want to delete deployment configuration "${item.config.name}"?`,
        'Delete',
        'Cancel'
    );

    if (result === 'Delete') {
        const config = vscode.workspace.getConfiguration('webDeployer');
        const deployments = config.get<DeploymentConfig[]>('deployments', []);
        const filtered = deployments.filter(d => d.name !== item.config.name);
        
        await config.update('deployments', filtered, vscode.ConfigurationTarget.Workspace);
        vscode.window.showInformationMessage(`Deployment configuration "${item.config.name}" deleted`);
        
        // Refresh the tree view to reflect the deletion
        deploymentTreeProvider.refresh();
    }
}

export function deactivate() {
    deactivateLocalServer();
}
