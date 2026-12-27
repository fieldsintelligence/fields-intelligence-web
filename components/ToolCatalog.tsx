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
          <div className="mt-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
              <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-chalk px-4 py-3 font-mono text-sm leading-relaxed text-navy">
                <code>{tool.installCommand}</code>
              </pre>
              <CopyInstallCommand command={tool.installCommand} toolTitle={tool.title} />
            </div>
            <p className="mt-2 text-sm text-slate">{tool.installNote}</p>
            <p className="mt-3 text-sm">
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
