export type DetectedFramework =
  | "vite"
  | "nextjs"
  | "cra"
  | "node-express"
  | "static-html"
  | "python"
  | "unknown";

export type PackageManagerType = "npm" | "pnpm" | "yarn" | "bun" | "pip" | "none";

export interface DetectedDependency {
  name: string;
  version: string;
  type: "dependency" | "devDependency";
  installed: boolean;
}

export interface WorkspaceAnalysis {
  workspaceId: string;
  projectName: string;
  rootPath: string;
  mode: "managed" | "local-path";
  framework: DetectedFramework;
  packageManager: PackageManagerType;
  detectedPackageManager?: PackageManagerType;
  availablePackageManagers?: PackageManagerType[];
  hasPackageJson: boolean;
  hasNodeModules: boolean;
  hasCapacitor?: boolean;
  hasAndroidDir?: boolean;
  dependencies: DetectedDependency[];
  missingCount: number;
  scripts: Record<string, string>;
  recommendedDevScript: string | null;
  totalFilesCount: number;
  warnings: string[];
}

export type RuntimeStatus = "idle" | "installing" | "running" | "error";

export interface WorkspaceRuntimeInfo {
  workspace: WorkspaceAnalysis | null;
  status: RuntimeStatus;
  devPort: number | null;
  devUrl: string | null;
}

export interface ManagedWorkspaceSummary {
  workspaceId: string;
  projectName: string;
  rootPath: string;
  framework: DetectedFramework;
  hasCapacitor: boolean;
  hasAndroidDir: boolean;
  updatedAt: number;
  isActive: boolean;
}

export interface AdbDeviceInfo {
  id: string;
  state: string;
  description: string;
}

export interface AndroidEnvironmentInfo {
  platform: string;
  nodeInstalled: boolean;
  npmInstalled: boolean;
  javaInstalled: boolean;
  javaVersion: string | null;
  androidSdkPath: string | null;
  adbInstalled: boolean;
  adbDevices: AdbDeviceInfo[];
  hasCapacitor: boolean;
  hasAndroidDir: boolean;
  apkExists: boolean;
  apkSizeBytes: number | null;
  suggestedAppName: string;
  suggestedAppId: string;
  suggestedWebDir: string;
  existingConfig?: {
    appId?: string;
    appName?: string;
    webDir?: string;
  } | null;
}
