export type ToolInstallCommand = {
  platform: string;
  command: string;
};

export type Tool = {
  id: string;
  title: string;
  brief: string;
  description: string;
  installCommands: readonly ToolInstallCommand[];
  installNote: string;
  repoUrl: string;
};

// Live catalog. Add a Tool entry here to list another Fields Intelligence
// tool on /tools in the same format. Each entry can list one or more
// platform install commands.
export const TOOLS: readonly Tool[] = [
  {
    id: "fi-token",
    title: "fi-token",
    brief: "Standalone OIDC sign-in helper for CLI clients and harnesses.",
    description:
      "fi-token handles browser-based OIDC PKCE sign-in, stores your refresh token in your OS keychain (macOS Keychain, Linux Secret Service, or Windows Credential Manager), and prints short-lived bearer tokens for any harness or CLI that needs one—keeping credentials out of the model and chat.",
    installCommands: [
      {
        platform: "macOS & Linux",
        command: "curl -fsSL https://fieldsintelligence.com/install/fi-token.sh | sh",
      },
      {
        platform: "Windows (PowerShell)",
        command: "irm https://fieldsintelligence.com/install/fi-token.ps1 | iex",
      },
    ],
    installNote: "macOS, Linux, and Windows · verifies SHA-256 checksums",
    repoUrl: "https://github.com/fieldsintelligence/fi-token",
  },
];
