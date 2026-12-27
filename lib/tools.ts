export type Tool = {
  id: string;
  title: string;
  brief: string;
  description: string;
  installCommand: string;
  installNote: string;
  repoUrl: string;
};

// Live catalog. Add a Tool entry here to list another Fields Intelligence
// command-line tool on /tools in the same format.
export const TOOLS: readonly Tool[] = [
  {
    id: "fi-token",
    title: "fi-token",
    brief: "Standalone OIDC sign-in helper for CLI clients and harnesses.",
    description:
      "fi-token handles browser-based OIDC PKCE sign-in, stores your refresh token in your OS keychain (macOS Keychain, Linux Secret Service, or Windows Credential Manager), and prints short-lived bearer tokens for any harness or CLI that needs one—keeping credentials out of the model and chat.",
    installCommand: "curl -fsSL https://fieldsintelligence.com/install/fi-token.sh | sh",
    installNote: "macOS & Linux · verifies SHA-256 checksums",
    repoUrl: "https://github.com/fieldsintelligence/fi-token",
  },
];
