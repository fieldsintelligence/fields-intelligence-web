import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseAllDocuments } from "yaml";

// #32 / #83 / #84 / #38 deploy-path guards, checked with a real YAML parser.
// Production stays on a vX.Y.Z tag push plus workflow_dispatch (v* refs only).
// One automatic event: a GitHub Release must not add a second deploy trigger.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORKFLOWS = join(ROOT, ".github", "workflows");
const RELEASE = "deploy-release.yml";
const PREVIEW = "pr-preview.yml";
const AUDIT = "pr-audit.yml";
const NODE_VERSION = "24.22.1";
const VERCEL_CLI_LINE = "npm install --global vercel@62.4.0";
const GATE = "npm ci --no-audit && npm run build && npm test";
const CHECKOUT_SHA = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1";
const SETUP_NODE_SHA = "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce";

const MAIN_TESTS = [
  "src/next-lockfile.test.ts",
  "src/react-lockfile.test.ts",
  "src/site-claims.test.ts",
  "src/how-it-works.test.ts",
  "src/fig3-v3-nav.test.ts",
  "src/home-how-it-works-teaser.test.ts",
  "src/how-it-works-nav.test.ts",
  "src/site-copy-r5.test.ts",
  "src/site-copy-npi-case.test.ts",
  "src/home-blog-section.test.ts",
  "src/blog-renderer.test.ts",
  "src/blog-zdr-figures.test.ts",
  "src/blog-backdoor-post.test.ts",
  "src/blog-index-label.test.ts",
  "src/blog-open-weight.test.ts",
  "src/blog-caption-inline.test.ts",
  "src/blog-body-link-hosts.test.ts",
  "src/blog-content-links.test.ts",
  "src/proxy-blog-redirect.test.ts",
  "src/home-order-nav.test.ts",
  "src/absolute-anchors.test.ts",
  "src/company-name-copy.test.ts",
  "src/node24-ci.test.ts",
  "src/deploy-path.test.ts",
];

type Role = "release" | "preview" | "other";
type Rec = Record<string, unknown>;

type Step = {
  name?: string;
  if?: unknown;
  uses?: unknown;
  run?: unknown;
  env?: unknown;
  with?: unknown;
  id?: unknown;
};

type Job = {
  if?: unknown;
  needs?: unknown;
  env?: unknown;
  permissions?: unknown;
  "runs-on"?: unknown;
  steps?: unknown;
};

type Workflow = {
  name?: unknown;
  on?: unknown;
  permissions?: unknown;
  env?: unknown;
  concurrency?: unknown;
  jobs?: unknown;
};

function isRec(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function expr(value: unknown): string {
  return asString(value)
    .replace(/^\$\{\{\s*/, "")
    .replace(/\s*\}\}$/, "")
    .trim();
}

function parseWorkflow(text: string): { workflow: Workflow | null; problems: string[] } {
  const problems: string[] = [];
  let docs;
  try {
    docs = parseAllDocuments(text);
  } catch (error) {
    return { workflow: null, problems: [`YAML parse failed: ${String(error)}`] };
  }
  if (docs.length !== 1) problems.push(`workflow must be a single YAML document, found ${docs.length}`);
  const doc = docs[0];
  if (!doc) return { workflow: null, problems: ["YAML document is missing"] };
  if (doc.errors.length > 0) {
    problems.push(...doc.errors.map((error) => `YAML parse failed: ${error.message}`));
  }
  const data = doc.toJS();
  if (!isRec(data)) return { workflow: null, problems: [...problems, "workflow root must be a mapping"] };
  return { workflow: data as Workflow, problems };
}

function jobsOf(workflow: Workflow): [string, Job][] {
  if (!isRec(workflow.jobs)) return [];
  return Object.entries(workflow.jobs).flatMap(([name, job]) => (isRec(job) ? [[name, job as Job]] : []));
}

function stepsOf(job: Job): Step[] {
  if (!Array.isArray(job.steps)) return [];
  return job.steps.filter(isRec) as Step[];
}

function envOf(value: unknown): Rec {
  return isRec(value) ? value : {};
}

function runOf(step: Step): string {
  return asString(step.run);
}

function usesOf(step: Step): string {
  return asString(step.uses);
}

function isCheckout(step: Step): boolean {
  return usesOf(step).startsWith("actions/checkout@");
}

function isSetupNode(step: Step): boolean {
  return usesOf(step).startsWith("actions/setup-node@");
}

function tokensOf(script: string): string[] {
  return script
    .replace(/\$\(/g, " ")
    .replace(/[`()]/g, " ")
    .split(/\s+/)
    .map((token) => token.replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

type Invocation = { bin: "vercel" | "vc"; args: string[]; raw: string };

function vercelInvocations(script: string): Invocation[] {
  const tokens = tokensOf(script);
  const found: Invocation[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] ?? "";
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) continue;
    let bin: "vercel" | "vc" | null = null;
    let start = i + 1;
    if (token === "vercel" || token === "vc") {
      bin = token;
    } else if (
      (token === "npx" || token === "bunx" || token === "pnpm" || token === "yarn") &&
      /^(vercel|vc)(@|$)/.test(tokens[i + 1] ?? "")
    ) {
      bin = (tokens[i + 1] ?? "").startsWith("vc") && !(tokens[i + 1] ?? "").startsWith("vercel") ? "vc" : "vercel";
      start = i + 2;
    } else if (token === "npm" && ((tokens[i + 1] ?? "") === "exec" || (tokens[i + 1] ?? "") === "x")) {
      const next = tokens[i + 2] ?? "";
      if (/^(vercel|vc)(@|$)/.test(next)) {
        bin = next.startsWith("vc") && !next.startsWith("vercel") ? "vc" : "vercel";
        start = i + 3;
      }
    }
    if (!bin) continue;
    const args: string[] = [];
    for (let j = start; j < tokens.length; j += 1) {
      const next = tokens[j] ?? "";
      if (next === "&&" || next === "||" || next === ";" || next === "|") break;
      args.push(next);
    }
    found.push({ bin, args, raw: [token, ...args].join(" ") });
  }
  return found;
}

function isDeployInvocation(invocation: Invocation): boolean {
  const sub = invocation.args[0] ?? "";
  if (!sub || sub.startsWith("-")) return true;
  return sub === "deploy";
}

function isCliInstall(script: string): boolean {
  return script.includes(VERCEL_CLI_LINE);
}

function secretExpr(name: string): RegExp {
  return new RegExp(`^\\$\\{\\{\\s*secrets\\.${name}\\s*\\}\\}$`);
}

function hasForkGuard(value: unknown): boolean {
  return /github\.event\.pull_request\.head\.repo\.full_name\s*==\s*github\.repository/.test(expr(value));
}

function hasDependabotSkip(value: unknown): boolean {
  const text = expr(value);
  return (
    /github\.actor\s*!=\s*['"]dependabot\[bot\]['"]/.test(text) ||
    /!\s*\(\s*github\.actor\s*==\s*['"]dependabot\[bot\]['"]\s*\)/.test(text)
  );
}

function permissionProblems(workflow: Workflow): string[] {
  const problems: string[] = [];
  const check = (value: unknown, where: string) => {
    if (value === undefined) return;
    if (value === "write-all" || value === "read-all") {
      problems.push(`${where} permissions use write-all or read-all`);
      return;
    }
    if (!isRec(value) || Object.keys(value).length !== 1 || value.contents !== "read") {
      problems.push(`${where} permissions must be exactly contents: read`);
    }
  };
  if (workflow.permissions === undefined) problems.push("missing top-level permissions: contents: read");
  check(workflow.permissions, "top-level");
  for (const [name, job] of jobsOf(workflow)) check(job.permissions, `job ${name}`);
  return problems;
}

function triggerProblems(workflow: Workflow, role: Role): string[] {
  const problems: string[] = [];
  const on = workflow.on;
  if (role === "release") {
    if (!isRec(on)) return ["production triggers must be a mapping of push tags then workflow_dispatch"];
    const keys = Object.keys(on);
    if (keys.includes("release")) problems.push("release: trigger would deploy again when a tag is published");
    if (keys.length !== 2 || keys[0] !== "push" || keys[1] !== "workflow_dispatch") {
      problems.push(`production triggers must be push tags then workflow_dispatch, found ${keys.join(", ") || "(none)"}`);
    }
    const push = on.push;
    if (!isRec(push) || Object.keys(push).some((key) => key !== "tags")) {
      problems.push("push trigger must list tags only");
    } else {
      const tags = push.tags;
      const list = Array.isArray(tags) ? tags : [];
      if (!list.includes("v*.*.*")) problems.push('push tags must include "v*.*.*"');
    }
  }
  if (role === "preview") {
    if (!isRec(on) || Object.keys(on).length !== 1 || !("pull_request" in on)) {
      problems.push("preview trigger must be pull_request only");
    } else {
      const pr = on.pull_request;
      const branches = isRec(pr) ? pr.branches : undefined;
      if (!Array.isArray(branches) || branches.length !== 1 || branches[0] !== "main") {
        problems.push("preview must run on pull_request branches: [main]");
      }
    }
  }
  const dumped = JSON.stringify(on ?? {});
  if (dumped.includes("pull_request_target")) problems.push("pull_request_target is not allowed");
  return problems;
}

function envProblems(workflow: Workflow): string[] {
  const problems: string[] = [];
  const top = envOf(workflow.env);
  for (const key of ["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID"]) {
    if (key in top) problems.push(`workflow-level env must not set ${key}`);
  }
  for (const [name, job] of jobsOf(workflow)) {
    const jobEnv = envOf(job.env);
    for (const key of ["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID"]) {
      if (key in jobEnv) problems.push(`job ${name} env must not set ${key}; use the deploy step env`);
    }
  }
  return problems;
}

function checkoutProblems(workflow: Workflow): string[] {
  const problems: string[] = [];
  for (const [name, job] of jobsOf(workflow)) {
    for (const step of stepsOf(job)) {
      if (!isCheckout(step)) continue;
      const withBlock = envOf(step.with);
      if (withBlock["persist-credentials"] !== false) {
        problems.push(`job ${name} checkout must set persist-credentials: false`);
      }
    }
  }
  return problems;
}

function actionPinProblems(workflow: Workflow): string[] {
  const problems: string[] = [];
  for (const [, job] of jobsOf(workflow)) {
    for (const step of stepsOf(job)) {
      const uses = usesOf(step);
      if (!uses) continue;
      if (!/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(uses)) problems.push(`unpinned action ${uses}`);
    }
  }
  return problems;
}

function nodeProblems(workflow: Workflow): string[] {
  const problems: string[] = [];
  for (const [, job] of jobsOf(workflow)) {
    for (const step of stepsOf(job)) {
      if (!isSetupNode(step)) continue;
      const version = envOf(step.with)["node-version"];
      if (String(version) !== NODE_VERSION) problems.push(`node-version must be ${NODE_VERSION}`);
    }
  }
  return problems;
}

function runProblems(script: string, role: Role): string[] {
  const problems: string[] = [];
  if (/\$\{\{\s*secrets\./.test(script)) problems.push("run scripts must not interpolate ${{ secrets.* }}");
  if (/--token(?:=|\s+)/.test(script)) problems.push("run scripts must not pass --token; set VERCEL_TOKEN in step env");
  if (/\bpull_request_target\b/.test(script)) problems.push("pull_request_target is not allowed");
  if (/--prebuilt\b/.test(script)) problems.push("--prebuilt is not allowed");
  if (/\bvercel@(?!62\.4\.0(?:\s|$))/.test(script)) problems.push(`Vercel CLI must be pinned with ${VERCEL_CLI_LINE}`);
  for (const invocation of vercelInvocations(script)) {
    const sub = invocation.args[0] ?? "";
    if (sub === "link" || sub === "pull" || sub === "build" || sub === "env") {
      problems.push("vercel link, vercel pull, and vercel build are not allowed");
    }
    if (sub === "promote" || sub === "alias" || sub === "rollback") {
      problems.push(
        role === "release"
          ? "production deploy is vercel deploy, not promote, alias, or rollback"
          : "vercel promote, alias, and rollback are production paths",
      );
    }
    if (isDeployInvocation(invocation) && role === "other") {
      problems.push("vercel deploy is only allowed in deploy-release.yml and pr-preview.yml");
    }
  }
  if (role !== "release") {
    if (/--prod\b/.test(script)) problems.push("--prod is only allowed in deploy-release.yml");
    if (/(^|\s)--(yes|confirm)(\s|=|$)/.test(script)) problems.push("--yes / --confirm is only allowed in deploy-release.yml");
    if (/(^|\s)-y(\s|=|$)/.test(script) && /\b(vercel|vc)\b/.test(script)) {
      problems.push("-y is only allowed in deploy-release.yml");
    }
  }
  return problems;
}

function deployStepProblems(step: Step, role: Role): string[] {
  const problems: string[] = [];
  const script = runOf(step);
  const deploys = vercelInvocations(script).filter(isDeployInvocation);
  if (deploys.length === 0) return problems;
  const env = envOf(step.env);
  if (!secretExpr("VERCEL_TOKEN").test(asString(env.VERCEL_TOKEN))) {
    problems.push("deploy step env must set VERCEL_TOKEN from secrets.VERCEL_TOKEN");
  }
  if (!secretExpr("VERCEL_ORG_ID").test(asString(env.VERCEL_ORG_ID))) {
    problems.push("deploy step env must set VERCEL_ORG_ID from secrets.VERCEL_ORG_ID");
  }
  if (!secretExpr("VERCEL_PROJECT_ID").test(asString(env.VERCEL_PROJECT_ID))) {
    problems.push("deploy step env must set VERCEL_PROJECT_ID from secrets.VERCEL_PROJECT_ID");
  }
  if (!/--scope(?:=|\s+)fieldsintelligence(?:\s|$|["')])/.test(script)) {
    problems.push("vercel deploy must pass --scope fieldsintelligence");
  }
  if (/--scope(?:=|\s+)(?!fieldsintelligence(?:\s|$|["')]))/.test(script)) {
    problems.push("vercel deploy passes a scope other than fieldsintelligence");
  }
  const prod = /--prod\b/.test(script);
  const yes = /(^|\s)--yes(\s|=|$)/.test(script);
  if (role === "release") {
    if (!prod) problems.push("production vercel deploy must pass --prod");
    if (!yes) problems.push("production vercel deploy must pass --yes");
  } else if (prod || yes) {
    problems.push("--prod and --yes are only allowed on the production deploy");
  }
  if (/--prebuilt\b/.test(script)) problems.push("vercel deploy must run remotely, without --prebuilt");
  return problems;
}

function jobHasSecrets(job: Job): boolean {
  if (JSON.stringify(job.env ?? {}).includes("secrets.")) return true;
  return stepsOf(job).some(
    (step) => JSON.stringify(step.env ?? {}).includes("secrets.") || /\$\{\{\s*secrets\./.test(runOf(step)),
  );
}

function jobRunsNpmCi(job: Job): boolean {
  return stepsOf(job).some((step) => /\bnpm\s+ci\b/.test(runOf(step)));
}

function jobRunsGate(job: Job): boolean {
  return stepsOf(job).some((step) => runOf(step).includes(GATE));
}

function jobDeploys(job: Job): boolean {
  return stepsOf(job).some((step) => vercelInvocations(runOf(step)).some(isDeployInvocation));
}

function jobInstallsCli(job: Job): boolean {
  return stepsOf(job).some((step) => isCliInstall(runOf(step)));
}

function sharedProblems(workflow: Workflow, role: Role): string[] {
  const problems = [
    ...permissionProblems(workflow),
    ...envProblems(workflow),
    ...checkoutProblems(workflow),
    ...actionPinProblems(workflow),
    ...nodeProblems(workflow),
  ];
  let deployCount = 0;
  for (const [, job] of jobsOf(workflow)) {
    for (const step of stepsOf(job)) {
      const script = runOf(step);
      if (script) problems.push(...runProblems(script, role), ...deployStepProblems(step, role));
      deployCount += vercelInvocations(script).filter(isDeployInvocation).length;
    }
  }
  if ((role === "release" || role === "preview") && deployCount !== 1) {
    problems.push(`expected one vercel deploy, found ${deployCount}`);
  }
  return problems;
}

function splitJobProblems(workflow: Workflow, role: Role): string[] {
  const problems: string[] = [];
  const jobs = jobsOf(workflow);
  const verify = jobs.filter(([, job]) => jobRunsGate(job));
  const deploy = jobs.filter(([, job]) => jobDeploys(job) || jobInstallsCli(job));
  if (verify.length !== 1) problems.push(`expected one no-secrets verify job, found ${verify.length}`);
  if (deploy.length !== 1) problems.push(`expected one deploy job, found ${deploy.length}`);
  const verifyJob = verify[0]?.[1];
  const deployJob = deploy[0]?.[1];
  if (verifyJob) {
    if (jobHasSecrets(verifyJob)) problems.push("verify job must not receive secrets");
    if (jobDeploys(verifyJob) || jobInstallsCli(verifyJob)) {
      problems.push("verify job must not install the Vercel CLI or deploy");
    }
    if (!stepsOf(verifyJob).some(isCheckout)) problems.push("verify job must check out the repository");
    if (!stepsOf(verifyJob).some((step) => envOf(step.with)["node-version"] === NODE_VERSION)) {
      problems.push(`verify job must pin node-version ${NODE_VERSION}`);
    }
  }
  if (deployJob) {
    if (jobRunsNpmCi(deployJob)) problems.push("deploy job must not run npm ci");
    if (jobRunsGate(deployJob)) problems.push("deploy job must not rerun the verify gate");
    if (!jobInstallsCli(deployJob)) problems.push(`missing ${VERCEL_CLI_LINE}`);
    if (!jobDeploys(deployJob)) problems.push("deploy job is missing vercel deploy");
    const needs = deployJob.needs;
    const needed = Array.isArray(needs) ? needs : typeof needs === "string" ? [needs] : [];
    if (verify[0] && !needed.includes(verify[0][0])) problems.push("deploy job must need the verify job");
  }
  if (role === "release") {
    const concurrency = workflow.concurrency;
    if (!isRec(concurrency) || concurrency.group !== "vercel-production" || concurrency["cancel-in-progress"] !== false) {
      problems.push("production concurrency group must be vercel-production with cancel-in-progress: false");
    }
    const dispatchGuard = jobs.some(([, job]) => /startsWith\(\s*github\.ref\s*,\s*['"]refs\/tags\/v['"]\s*\)/.test(expr(job.if)));
    if (!dispatchGuard) problems.push("workflow_dispatch must skip unless the ref is a v* tag");
    const scripts = jobs.flatMap(([, job]) => stepsOf(job).map(runOf)).join("\n");
    if (!scripts.includes("^v[0-9]+\\.[0-9]+\\.[0-9]+$")) {
      problems.push("semver tag check must require vX.Y.Z and reject pre-releases");
    }
    if (scripts.includes("([-+]") || scripts.includes("[-+]")) {
      problems.push("semver tag check must not allow pre-release suffixes");
    }
  }
  if (role === "preview") {
    if (deployJob) {
      const guardedSteps = stepsOf(deployJob).filter(
        (step) => isCliInstall(runOf(step)) || vercelInvocations(runOf(step)).some(isDeployInvocation),
      );
      for (const step of guardedSteps) {
        const fork = hasForkGuard(deployJob.if) || hasForkGuard(step.if);
        const dependabot = hasDependabotSkip(deployJob.if) || hasDependabotSkip(step.if);
        if (!fork) problems.push("fork PRs must skip Vercel CLI install and preview deploy");
        if (!dependabot) problems.push("Dependabot PRs must skip Vercel CLI install and preview deploy");
      }
    }
    const checkouts = jobs.flatMap(([, job]) => stepsOf(job).filter(isCheckout));
    const previewCheckout = checkouts.find((step) => envOf(step.with).ref === "${{ github.event.pull_request.head.sha }}");
    if (!previewCheckout) problems.push("preview checkout must use ref: ${{ github.event.pull_request.head.sha }}");
    const dumped = JSON.stringify(workflow);
    if (dumped.includes("github.sha") || dumped.includes("GITHUB_SHA")) {
      problems.push("preview must not use the merge SHA");
    }
    const summary = jobs.some(([, job]) =>
      stepsOf(job).some((step) => runOf(step).includes("GITHUB_STEP_SUMMARY") && runOf(step).includes("${url}")),
    );
    if (!summary) problems.push("preview URL must be written to the job summary");
  }
  return problems;
}

function problemsFor(name: string, text: string): string[] {
  const role: Role = name === RELEASE ? "release" : name === PREVIEW ? "preview" : "other";
  const parsed = parseWorkflow(text);
  if (!parsed.workflow) return parsed.problems;
  const problems = [...parsed.problems, ...sharedProblems(parsed.workflow, role), ...triggerProblems(parsed.workflow, role)];
  if (role === "release" || role === "preview") problems.push(...splitJobProblems(parsed.workflow, role));
  if (name === AUDIT) {
    const jobs = jobsOf(parsed.workflow);
    if (!jobs.some(([, job]) => stepsOf(job).some(isCheckout))) problems.push("pr-audit.yml must check out the repository");
  }
  return problems;
}

function workflowNames(): string[] {
  return readdirSync(WORKFLOWS)
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .sort();
}

function readWorkflow(name: string): string {
  return readFileSync(join(WORKFLOWS, name), "utf8");
}

const GOOD_RELEASE = `
name: Deploy production release
on:
  push:
    tags:
      - "v*.*.*"
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: vercel-production
  cancel-in-progress: false
jobs:
  Verify:
    if: \${{ startsWith(github.ref, 'refs/tags/v') }}
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
          ref: \${{ github.ref }}
      - run: |
          tag="\${GITHUB_REF_NAME}"
          if [[ ! "$tag" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]]; then exit 1; fi
      - uses: ${SETUP_NODE_SHA}
        with:
          node-version: 24.22.1
      - run: ${GATE}
  Deploy-Production:
    needs: Verify
    if: \${{ startsWith(github.ref, 'refs/tags/v') }}
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
          ref: \${{ github.ref }}
      - uses: ${SETUP_NODE_SHA}
        with:
          node-version: 24.22.1
      - run: ${VERCEL_CLI_LINE}
      - env:
          VERCEL_TOKEN: \${{ secrets.VERCEL_TOKEN }}
          VERCEL_ORG_ID: \${{ secrets.VERCEL_ORG_ID }}
          VERCEL_PROJECT_ID: \${{ secrets.VERCEL_PROJECT_ID }}
        run: url="$(vercel deploy --prod --yes --scope fieldsintelligence)"
`;

const GOOD_PREVIEW = `
name: Preview deploy
on:
  pull_request:
    branches:
      - main
permissions:
  contents: read
jobs:
  Verify:
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
          ref: \${{ github.event.pull_request.head.sha }}
      - uses: ${SETUP_NODE_SHA}
        with:
          node-version: 24.22.1
      - run: ${GATE}
  Deploy-Preview:
    needs: Verify
    if: github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
          ref: \${{ github.event.pull_request.head.sha }}
      - uses: ${SETUP_NODE_SHA}
        with:
          node-version: 24.22.1
      - run: ${VERCEL_CLI_LINE}
      - id: deploy
        env:
          VERCEL_TOKEN: \${{ secrets.VERCEL_TOKEN }}
          VERCEL_ORG_ID: \${{ secrets.VERCEL_ORG_ID }}
          VERCEL_PROJECT_ID: \${{ secrets.VERCEL_PROJECT_ID }}
        run: |
          url="$(vercel deploy --scope fieldsintelligence)"
          echo "Preview deployment URL: \${url}" >> "$GITHUB_STEP_SUMMARY"
`;

test("YAML parser reads anchors, flow-style on:, and quoted hashes", () => {
  const text = `
name: sample
on: { pull_request: { branches: [main] } }
permissions: { contents: read }
jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - run: echo "a#b"
`;
  assert.deepEqual(problemsFor("sample.yml", text), []);
  const anchored = `
name: sample
permissions: &perms
  contents: read
jobs:
  audit:
    permissions: *perms
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
`;
  const parsed = parseWorkflow(anchored);
  assert.equal(parsed.problems.length, 0);
  assert.deepEqual(parsed.workflow?.permissions, { contents: "read" });
});

test("checker rejects a second production trigger, shared IDs, and pull/build/prebuilt", () => {
  const sample = `
name: Deploy production release
on:
  release:
    types: [published]
  push:
    tags:
      - "v*.*.*"
permissions:
  contents: read
env:
  VERCEL_ORG_ID: \${{ secrets.VERCEL_ORG_ID }}
  VERCEL_PROJECT_ID: \${{ secrets.VERCEL_PROJECT_ID }}
  VERCEL_TOKEN: \${{ secrets.VERCEL_TOKEN }}
jobs:
  Deploy-Production:
    if: \${{ startsWith(github.ref, 'refs/tags/v') }}
    steps:
      - uses: ${CHECKOUT_SHA}
      - uses: ${SETUP_NODE_SHA}
        with:
          node-version: 24.22.1
      - run: ${GATE}
      - run: ${VERCEL_CLI_LINE}
      - run: vercel pull --yes --environment=production --token=\${{ secrets.VERCEL_TOKEN }}
      - run: vercel build --prod --token=\${{ secrets.VERCEL_TOKEN }}
      - run: url="$(vercel deploy --prebuilt --prod --token=\${{ secrets.VERCEL_TOKEN }})"
`;
  const found = problemsFor(RELEASE, sample);
  for (const needle of [
    "release:",
    "workflow-level env must not set VERCEL_ORG_ID",
    "workflow-level env must not set VERCEL_TOKEN",
    "vercel link, vercel pull",
    "--prebuilt",
    "--token",
    "persist-credentials: false",
    "--scope fieldsintelligence",
    "--yes",
  ]) {
    assert.ok(
      found.some((problem) => problem.includes(needle)),
      `expected a problem containing ${JSON.stringify(needle)}\n${found.join("\n")}`,
    );
  }
});

test("checker treats implicit vercel, npx vercel, and the vc alias as deploys", () => {
  for (const run of ["vercel --scope fieldsintelligence", "npx vercel --scope fieldsintelligence", "vc deploy --scope fieldsintelligence"]) {
    const sample = `
name: rogue
on: push
permissions:
  contents: read
jobs:
  ship:
    runs-on: ubuntu-latest
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - run: ${run}
`;
    const found = problemsFor("other.yml", sample);
    assert.ok(
      found.some((problem) => problem.includes("only allowed in deploy-release.yml")),
      `implicit deploy was not detected for ${run}\n${found.join("\n")}`,
    );
  }
});

test("checker accepts one remote production deploy and one guarded preview", () => {
  assert.deepEqual(problemsFor(RELEASE, GOOD_RELEASE), []);
  assert.deepEqual(problemsFor(PREVIEW, GOOD_PREVIEW), []);
});

test("checker accepts a step-level fork and Dependabot skip", () => {
  const preview = GOOD_PREVIEW.replace(
    "    if: github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'\n",
    "",
  )
    .replace("      - run: npm install --global vercel@62.4.0\n", "      - if: github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'\n        run: npm install --global vercel@62.4.0\n")
    .replace(
      "      - id: deploy\n",
      "      - id: deploy\n        if: github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'\n",
    );
  assert.deepEqual(problemsFor(PREVIEW, preview), []);
});

test("package.json test script keeps the current suite and deploy-path", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts?: { test?: string } };
  const script = pkg.scripts?.test ?? "";
  for (const file of MAIN_TESTS) assert.ok(script.includes(file), `test script dropped ${file}`);
  const onDisk = readdirSync(join(ROOT, "src"))
    .filter((name) => name.endsWith(".test.ts"))
    .map((name) => `src/${name}`);
  for (const file of onDisk) assert.ok(script.includes(file), `test script does not run ${file}`);
});

test(".vercelignore excludes .env*, .vercel, node_modules, and .next", () => {
  const path = join(ROOT, ".vercelignore");
  assert.ok(existsSync(path), ".vercelignore is missing");
  const entries = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.replace(/(^|\s)#.*$/, "").trim())
    .filter(Boolean);
  for (const entry of [".env*", ".vercel", "node_modules", ".next"]) {
    assert.ok(entries.includes(entry), `.vercelignore does not exclude ${entry}`);
  }
});

test("deploy-release.yml keeps the tag-push gate and the #32 deploy guards", () => {
  const found = problemsFor(RELEASE, readWorkflow(RELEASE));
  assert.deepEqual(found, []);
});

test("pr-preview.yml deploys pull requests to main without production flags", () => {
  const path = join(WORKFLOWS, PREVIEW);
  assert.ok(existsSync(path), "pr-preview.yml is missing");
  const text = readFileSync(path, "utf8");
  assert.deepEqual(problemsFor(PREVIEW, text), []);
  const release = parseWorkflow(readWorkflow(RELEASE)).workflow;
  const preview = parseWorkflow(text).workflow;
  assert.ok(release && preview);
  const sha = (workflow: Workflow, action: string): string | null => {
    for (const [, job] of jobsOf(workflow)) {
      for (const step of stepsOf(job)) {
        const uses = usesOf(step);
        if (uses.startsWith(`${action}@`)) return uses.slice(action.length + 1);
      }
    }
    return null;
  };
  for (const action of ["actions/checkout", "actions/setup-node"]) {
    assert.equal(sha(preview, action), sha(release, action), `${action} pin`);
  }
});

test("other workflows do not gain a deploy path", () => {
  const failures = workflowNames()
    .filter((name) => name !== RELEASE && name !== PREVIEW)
    .flatMap((name) => problemsFor(name, readWorkflow(name)).map((problem) => `${name}: ${problem}`));
  assert.deepEqual(failures, []);
});

test("package scripts do not call vercel", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts?: Record<string, string> };
  for (const [name, script] of Object.entries(pkg.scripts ?? {})) {
    assert.ok(!/\bvercel\b/.test(script), `${name} calls vercel`);
    assert.ok(!/--prod\b/.test(script) && !/--yes\b/.test(script), `${name} passes production flags`);
  }
});

test("AGENTS.md states deploy rules outside the Next.js block", () => {
  const agents = readFileSync(join(ROOT, "AGENTS.md"), "utf8");
  const begin = agents.indexOf("<!-- BEGIN:nextjs-agent-rules -->");
  const end = agents.indexOf("<!-- END:nextjs-agent-rules -->");
  assert.ok(begin >= 0 && end > begin, "Next.js agent block is missing");
  const rulesAt = agents.indexOf("## Deploy rules");
  assert.ok(rulesAt > end, "## Deploy rules must sit after the Next.js block");
  const rules = agents.slice(end);
  for (const phrase of [
    "## Deploy rules",
    "deploy-release.yml",
    "pr-preview.yml",
    "--prod",
    "--yes",
    "vercel link",
    "vercel pull",
    "vercel env pull",
    "VERCEL_ORG_ID",
    "VERCEL_PROJECT_ID",
    "VERCEL_TOKEN",
    "secrets.VERCEL_ORG_ID",
    "secrets.VERCEL_PROJECT_ID",
    "secrets.VERCEL_TOKEN",
    "--scope fieldsintelligence",
    "fresh clone",
    "delete",
    ".vercelignore",
    "`.env*`, `.vercel`, `node_modules`, and `.next`",
    "v*.*.*",
    "job summary",
    "step `env:`",
    "rollback",
  ]) {
    assert.ok(rules.includes(phrase), `AGENTS.md deploy rules are missing ${JSON.stringify(phrase)}`);
  }
  assert.equal(rules.includes("--token"), false, "AGENTS.md must not tell agents to pass --token");
});

test("yaml is a direct devDependency for the workflow parser", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(pkg.dependencies?.yaml, undefined);
  assert.ok(pkg.devDependencies?.yaml, "yaml must be a devDependency");
});
