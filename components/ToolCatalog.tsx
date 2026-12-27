import { CopyInstallCommand } from "@/components/CopyInstallCommand";
import { TOOLS, type Tool } from "@/lib/tools";

export function ToolCatalog({ tools = TOOLS }: { tools?: readonly Tool[] }) {
  return (
    <div className="mt-12 space-y-8">
      {tools.map((tool) => (
        <article
          key={tool.id}
          className="rounded-xl border border-line bg-cream p-6 sm:p-8"
        >
          <h2 className="font-serif text-3xl font-normal tracking-tight text-navy">
            {tool.title}
          </h2>
          <p className="mt-2 text-lg text-navy">{tool.brief}</p>
          <p className="mt-4 max-w-3xl leading-relaxed text-slate">{tool.description}</p>
          <div className="mt-6 space-y-4">
            {tool.installCommands.map((install) => (
              <div key={`${tool.id}-${install.platform}`}>
                <p className="mb-2 text-sm font-medium text-navy">{install.platform}</p>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-chalk px-4 py-2">
                  <pre className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-sm leading-relaxed text-navy">
                    <code>{install.command}</code>
                  </pre>
                  <CopyInstallCommand command={install.command} platform={install.platform} />
                </div>
              </div>
            ))}
            <p className="text-sm text-slate">{tool.installNote}</p>
            <p className="text-sm">
              <a
                href={tool.repoUrl}
                rel="noreferrer"
                className="font-medium text-navy underline decoration-brass/50 underline-offset-4 hover:decoration-brass"
              >
                Source on GitHub
              </a>
            </p>
          </div>
        </article>
      ))}
    </div>
  );
}
