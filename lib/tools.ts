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

export type InstallPlatformTab = "macOS & Linux" | "Windows";

const WINDOWS_TOKEN = /windows|win32|win64|wow64/i;

// Detect the install tab from a user agent and platform string. Windows
// matches UA tokens such as Windows / Win32 / Win64 / WOW64, plus
// navigator.platform and userAgentData.platform. Everything else, including
// macOS, Linux, mobile, empty, and unknown values, falls back to macOS & Linux
// so static HTML can render that tab without reading the client.
export function detectInstallPlatform(
  userAgent?: string | null,
  platform?: string | null,
): InstallPlatformTab {
  const haystack = `${userAgent ?? ""} ${platform ?? ""}`;
  return WINDOWS_TOKEN.test(haystack) ? "Windows" : "macOS & Linux";
}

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
        platform: "Windows",
        command: "irm https://fieldsintelligence.com/install/fi-token.ps1 | iex",
      },
    ],
    installNote: "macOS, Linux, and Windows · verifies SHA-256 checksums",
    repoUrl: "https://github.com/fieldsintelligence/fi-token",
  },
];
