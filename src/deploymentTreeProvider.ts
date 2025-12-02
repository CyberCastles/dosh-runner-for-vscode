import * as vscode from 'vscode';

interface DeploymentConfig {
    name: string;
    type: string;
    host: string;
    port: number;
    remotePath: string;
}

export class DeploymentTreeProvider implements vscode.TreeDataProvider<DeploymentItem> {
    private _onDidChangeTreeData: vscode.EventEmitter<DeploymentItem | undefined | null | void> = new vscode.EventEmitter<DeploymentItem | undefined | null | void>();
    readonly onDidChangeTreeData: vscode.Event<DeploymentItem | undefined | null | void> = this._onDidChangeTreeData.event;

    constructor() {
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('webDeployer.deployments')) {
                this.refresh();
            }
        });
    }

    refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: DeploymentItem): vscode.TreeItem {
        return element;
    }

    getChildren(element?: DeploymentItem): Thenable<DeploymentItem[]> {
        if (element) {
            return Promise.resolve([]);
        }

        const config = vscode.workspace.getConfiguration('webDeployer');
        const deployments = config.get<DeploymentConfig[]>('deployments', []);

        if (deployments.length === 0) {
            return Promise.resolve([]);
        }

        return Promise.resolve(
            deployments.map(deployment => new DeploymentItem(
                deployment.name,
                deployment,
                vscode.TreeItemCollapsibleState.None
            ))
        );
    }
}

class DeploymentItem extends vscode.TreeItem {
    constructor(
        public readonly label: string,
        public readonly config: DeploymentConfig,
        public readonly collapsibleState: vscode.TreeItemCollapsibleState
    ) {
        super(label, collapsibleState);
        this.tooltip = `${config.type}://${config.host}:${config.port}${config.remotePath}`;
        this.description = `${config.type}://${config.host}`;
        this.contextValue = 'deployment';
        this.iconPath = new vscode.ThemeIcon('cloud-upload');
    }
}
