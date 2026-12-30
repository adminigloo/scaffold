import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { argv, cwd, exit, stderr, stdout } from "node:process";
import { EJECTABLE, applyEject, buildWithoutPackage, ejectNextSteps, planEject, type EjectBuild } from "./eject.js";
import { collectAnswers, HELP, nextSteps, parseArgs, targetDirFor } from "./cli.js";
import { createPrompter } from "./prompt.js";
import { assertTargetUsable, planEmit, writePlan } from "./emit.js";
import {
  ADDABLE_FEATURES,
  addNextSteps,
  applyAdd,
  planAdd,
  readProjectManifest,
  UnknownFeatureError,
  type FeatureName,
} from "./add.js";
import {
  applyUpgrade,
  fetchPreviousGenerator,
  loadPreviousGenerator,
  parseAnswerOverride,
  planUpgrade,
  PreviousGeneratorError as NeedsPreviousGenerator,
  upgradeNextSteps,
  type AnswerOverrides,
} from "./upgrade.js";

export {
  parseArgs,
  collectAnswers,
  nextSteps,
  targetDirFor,
  HELP,
  UnknownFlagValueError,
} from "./cli.js";
export type { CliFlags } from "./cli.js";
export {
  planEmit,
  writePlan,
  renderTokens,
  renderPackageJson,
  renderEnvExample,
  renderEnvLocal,
  renderClaudeMd,
  versionRangeFor,
  packageVersions,
  UnknownPackageVersionError,
  renderScaffoldRecord,
  renderEnvModule,
  renderAppSchemaModule,
  renderSchemaModule,
  renderPermissionsCatalog,
  PACKAGE_PERMISSION_FRAGMENTS,
  assertPermissionScopes,
  PermissionScopeMismatchError,
  renderAppRouter,
  renderRootLayout,
  renderAuditRegistry,
  renderInvitationMail,
  renderSiteNav,
  renderAdminNav,
  renderAdminDashboard,
  renderHomePage,
  renderPlanCatalog,
  renderSeoModule,
  renderRobots,
  renderSitemap,
  renderLegalRecord,
  targetNameFor,
  assertTargetUsable,
  TargetNotEmptyError,
  OverlayCollisionError,
  OverlayMissingError,
  GeneratorVersionUnreadableError,
} from "./emit.js";
export type {
  EmitPlan,
  PackagePermissionFragment,
  PermissionScope,
} from "./emit.js";
export {
  buildManifest,
  renderManifest,
  MANIFEST_FILENAME,
  MANIFEST_VERSION,
} from "./manifest.js";
export type { ProjectManifest } from "./manifest.js";
export {
  CAPABILITY_EVIDENCE,
  UNDISTINGUISHED_CAPABILITIES,
  assertCapabilitiesAreProvable,
  UnprovableCapabilityError,
} from "./capabilities.js";
export type { CapabilityEvidence } from "./capabilities.js";
export {
  authScopedLayouts,
  assertNoPrerenderedAuthRoutes,
  PrerenderedAuthRouteError,
} from "./prerender.js";
export type { AuthScopedLayout } from "./prerender.js";
export {
  DEFAULT_ANSWERS,
  packagesFor,
  overlayNamesFor,
  capabilitiesFor,
  requiredEnvFor,
  optionalEnvFor,
  tenantLabel,
  tenantLabelPlural,
  isPersonalWorkspaceOnly,
  validateProjectName,
  InvalidProjectNameError,
} from "./answers.js";
export type { Answers, AdminShell, BusinessModel, TenantNoun } from "./answers.js";
export { createPrompter, defaultsOnlyPrompter, interactivePrompter } from "./prompt.js";
export type { Prompter, Choice } from "./prompt.js";
export {
  ADDABLE_FEATURES,
  planAdd,
  applyAdd,
  addNextSteps,
  readProjectManifest,
  UnknownFeatureError,
  ManifestUnreadableError,
  FeatureAlreadyPresentError,
  ProjectBehindError,
  projectIsBehind,
} from "./add.js";
export type { AddPlan, FeatureName, RaisedPin } from "./add.js";
export {
  planUpgrade,
  applyUpgrade,
  upgradeNextSteps,
  loadPreviousGenerator,
  fetchPreviousGenerator,
  extractTarGz,
  PreviousGeneratorError,
  UpgradeVersionMismatchError,
  UpgradeLosesDataError,
  parseAnswerOverride,
  switchedAnswers,
  AnswerSwitchError,
} from "./upgrade.js";
export {
  PACKAGE_TABLES,
  schemaOwnersIn,
  upgradeLosses,
  describeLosses,
} from "./upgrade-losses.js";
export type { UpgradeLosses, DroppedTables } from "./upgrade-losses.js";
export type { UpgradePlan, PreviousGenerator, PackFn, AnswerOverrides } from "./upgrade.js";
export { upgradeNotesFor, switchNotesFor, compareVersions } from "./upgrade-notes.js";
export { EJECTABLE, EjectError, VENDOR_DIR, applyEject, buildWithoutPackage, ejectNextSteps, importsLeft, licenseParties, planEject, renderVendoredRecord, withoutJsExtensions } from "./eject.js";
export type { EjectOptions, LicenseParties, LicenseValueSource } from "./eject.js";
export { DEFAULT_LICENSOR, LICENSE_FILENAME, renderSourceCopyLicense } from "./eject-license.js";
export type { EjectBuild, EjectPlan, Ejectable } from "./eject.js";
export { pointAtCopy, throughEjected, withEjected, withoutPackages } from "./ejected.js";
export type { EjectedRecord } from "./ejected.js";
export { manifestWithEjected } from "./manifest.js";
export type { EjectedPackage } from "./manifest.js";

const ADD_HELP = `
create-adminigloo-app add <feature> — turn a feature on in an existing project.

  pnpm dlx @adminigloo/create-app add <feature> [--dir <path>]

  Run from a generated project's root, or point --dir at one. Reads the
  project's adminigloo.json, wires the feature in exactly as generating with it
  would have — its router, its schema, its admin page, its env — and never
  overwrites a file you have edited (those land as <file>.new to merge).

  A project an earlier create-app made is refused: run \`upgrade\` first (see
  \`upgrade --help\`), then add.

  <feature>     ${ADDABLE_FEATURES.join(" | ")}
  --dir <path>  The project to add to. Defaults to the current directory.
  --help, -h    Show this.
`.trimStart();

/** `add` reads only a feature name and --dir; it shares none of generate's flags. */
async function addMain(rawArgs: readonly string[]): Promise<number> {
  let feature: string | undefined;
  let dir: string | undefined;
  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (arg === undefined) continue;
    if (arg === "--help" || arg === "-h") {
      stdout.write(ADD_HELP);
      return 0;
    }
    if (arg === "--dir" || arg.startsWith("--dir=")) {
      dir = arg === "--dir" ? rawArgs[i + 1] : arg.slice("--dir=".length);
      if (arg === "--dir") i += 1;
    } else if (arg === "--yes" || arg === "-y") {
      // Accepted for symmetry with generate; `add` never prompts.
    } else if (!arg.startsWith("-")) {
      feature ??= arg;
    }
  }

  if (feature === undefined) {
    stderr.write(`\n${new UnknownFeatureError("(none given)").message}\n`);
    return 1;
  }

  try {
    const projectDir = resolve(cwd(), dir ?? ".");
    const plan = await planAdd(templateDir(), projectDir, feature as FeatureName);
    await applyAdd(plan);
    stdout.write(addNextSteps(plan));
    return 0;
  } catch (error) {
    stderr.write(`\n${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

const UPGRADE_HELP = `
create-adminigloo-app upgrade — bring a project an earlier create-app made up
to this version.

  pnpm dlx @adminigloo/create-app upgrade [--dir <path>] [--from <folder>]
                                          [--audience <a>] [--set <answer>=<value>]
                                          [--allow-data-loss]

  Reads the project's adminigloo.json and fetches the create-app version that
  made it (npm pack, through the project's own .npmrc) to see exactly what it
  wrote — so it can tell a file you changed from one you didn't. Then:

    - raises every package in package.json to the version this release needs,
      keeping your own scripts and dependencies;
    - writes this version's new files;
    - rewrites each file you never changed;
    - deletes the files this version no longer uses, if you never changed them;
    - writes <file>.new beside each file you DID change, and lists them, with
      any retired file you had changed: those, and nothing else, are yours to
      merge by hand.

  A package adminigloo.json records as ejected (create-app eject) is left out:
  never put back in package.json, its copy in src/vendor/adminigloo/ left as it
  is, and the files it writes import the copy. It says so when it runs, and
  names any module a newer file imports that the copy doesn't have.

  .env.local is never touched; new variables are listed. Then pnpm install,
  pnpm db:generate — read the migration it writes before pnpm db:migrate —
  pnpm db:seed, and the steps it prints for the versions crossed
  (DEPLOYMENT.md has them too).

  An upgrade that would DROP tables (a feature or a model switched off, or a
  package this version no longer uses), change what an account is (companies
  or one person each) or stop a plan check is refused, with everything it
  would lose listed, until you add --allow-data-loss.

  --dir <path>     The project. Defaults to the current directory.
  --from <folder>  The create-app that made the project, already unpacked (a
                   folder with dist/, template/ and overlays/), instead of
                   fetching it.
  --audience <a>   Switch who signs up (business | consumers) in a project with
                   no companies: consumers makes every account one person's
                   (no team, no invitations, plans per person). Same as
                   --set audience=<a>.
  --set <a>=<v>    Switch a structural answer while upgrading: audience,
                   businessModel (or model), adminShell (or admin), tenantNoun
                   (what a company is called — to or from none ends or starts
                   companies, which needs --allow-data-loss), or a feature on
                   or off (feedback=true; off drops its tables, which needs
                   --allow-data-loss). Repeatable. The project is re-planned with
                   it, by the same rules: files you never changed are
                   rewritten or removed, files you did get a <file>.new, and
                   src/plans.ts (your plans and prices) is never rewritten —
                   the new sample goes beside it. On a project already at this
                   version, only the switch is applied.
  --allow-data-loss
                   Go ahead with an upgrade that drops tables, changes what an
                   account is or stops a plan check. It still lists every loss,
                   the dropped tables by name.
  --help, -h       Show this.
`.trimStart();

/** `upgrade` reads --dir, --from, and the answers to switch (--audience, --set). */
async function upgradeMain(rawArgs: readonly string[]): Promise<number> {
  let dir: string | undefined;
  let from: string | undefined;
  let overrides: AnswerOverrides = {};
  let allowDataLoss = false;
  try {
    for (let i = 0; i < rawArgs.length; i += 1) {
      const arg = rawArgs[i];
      if (arg === undefined) continue;
      if (arg === "--help" || arg === "-h") {
        stdout.write(UPGRADE_HELP);
        return 0;
      }
      if (arg === "--allow-data-loss") {
        allowDataLoss = true;
      } else if (arg === "--dir" || arg.startsWith("--dir=")) {
        dir = arg === "--dir" ? rawArgs[i + 1] : arg.slice("--dir=".length);
        if (arg === "--dir") i += 1;
      } else if (arg === "--from" || arg.startsWith("--from=")) {
        from = arg === "--from" ? rawArgs[i + 1] : arg.slice("--from=".length);
        if (arg === "--from") i += 1;
      } else if (arg === "--audience" || arg.startsWith("--audience=")) {
        const value = arg === "--audience" ? rawArgs[i + 1] : arg.slice("--audience=".length);
        if (arg === "--audience") i += 1;
        overrides = { ...overrides, ...parseAnswerOverride(`audience=${value ?? ""}`) };
      } else if (arg === "--set" || arg.startsWith("--set=")) {
        const value = arg === "--set" ? rawArgs[i + 1] : arg.slice("--set=".length);
        if (arg === "--set") i += 1;
        overrides = { ...overrides, ...parseAnswerOverride(value ?? "") };
      } else {
        throw new Error(`upgrade doesn't take "${arg}". See upgrade --help.`);
      }
    }
  } catch (error) {
    stderr.write(`
${error instanceof Error ? error.message : String(error)}
`);
    return 1;
  }

  let cleanup: (() => Promise<void>) | null = null;
  try {
    const projectDir = resolve(cwd(), dir ?? ".");
    // Up to date already (and nothing to switch), or only an answer to switch
    // on a project this version made: nothing to fetch.
    const first = await planUpgrade(templateDir(), projectDir, { previous: null, overrides, allowDataLoss }).catch((error: unknown) => {
      // Behind: the version that made it is needed to compare with (fetched below).
      if (error instanceof NeedsPreviousGenerator) return null;
      throw error;
    });
    if (first) {
      if (!first.upToDate) await applyUpgrade(first);
      stdout.write(upgradeNextSteps(first));
      return 0;
    }
    let previousDir = from === undefined ? undefined : resolve(cwd(), from);
    if (previousDir === undefined) {
      const manifest = await readProjectManifest(projectDir);
      stdout.write(`\nFetching ${manifest.generator.name}@${manifest.generator.version}, which made this project, to compare with…\n`);
      const fetched = await fetchPreviousGenerator(manifest.generator, projectDir);
      cleanup = fetched.cleanup;
      previousDir = fetched.dir;
    }
    const plan = await planUpgrade(templateDir(), projectDir, { previous: await loadPreviousGenerator(previousDir), overrides, allowDataLoss });
    await applyUpgrade(plan);
    stdout.write(upgradeNextSteps(plan));
    return 0;
  } catch (error) {
    stderr.write(`\n${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  } finally {
    if (cleanup) await cleanup();
  }
}

const EJECT_HELP = `
create-adminigloo-app eject site-assistant — own the public site assistant's code.

  pnpm dlx @adminigloo/create-app eject site-assistant [--dir <path>] [--no-build]
      [--licensee <name>] [--licensor <name>]

  Copies the INSTALLED @adminigloo/site-assistant's source into
  src/vendor/adminigloo/site-assistant/, points every import of it in the
  project at the copy (an import of a path the package doesn't export is
  refused, named), points the generated docs at the copy, records the eject
  in adminigloo.json (so upgrade and add leave the package out), takes the
  package out of package.json, writes src/vendor/adminigloo/VENDORED.md (the
  version, the date, what is lost) and the copy's license, refuses if
  anything outside the copy still names the package, and runs \`next build\`
  with the package moved out of node_modules, to prove the copy builds
  without it (it's put back if the build fails).

  The copy still imports @adminigloo/ai and @adminigloo/provider from the private
  registry: owning the code means the assistant's source, not a registry-free
  app.

  The license is src/vendor/adminigloo/site-assistant/LICENSE.md, the Igloo
  source copy license (a DRAFT a lawyer should review before the first paid
  copy): for the licensee's own business only, changes allowed, no resale,
  sharing or sublicensing, updates billed by the hour. Eject fills in the
  version, the date and both parties: the licensee is the project's name in
  words, and the licensor is "the licensor named in your agreement", unless
  the flags below or package.json's "adminigloo": { "licensee": "...",
  "licensor": "..." } name them.

  --dir <path>        The project. Defaults to the current directory.
  --no-build          Skip \`next build\` (run it yourself before you commit).
  --licensee <name>   The business the copy is licensed to.
  --licensor <name>   Who licenses it.
  --help, -h          Show this.
`.trimStart();

/** `eject` reads one target, --dir, --no-build, --licensee and --licensor. */
async function ejectMain(rawArgs: readonly string[]): Promise<number> {
  let target: string | undefined;
  let dir: string | undefined;
  let build = true;
  const parties: { licensee?: string; licensor?: string } = {};
  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (arg === undefined) continue;
    if (arg === "--help" || arg === "-h") {
      stdout.write(EJECT_HELP);
      return 0;
    }
    const valued = (["--dir", "--licensee", "--licensor"] as const).find((flag) => arg === flag || arg.startsWith(`${flag}=`));
    if (arg === "--no-build") build = false;
    else if (valued !== undefined) {
      const value = arg === valued ? rawArgs[i + 1] : arg.slice(valued.length + 1);
      if (arg === valued) i += 1;
      if (value === undefined) {
        stderr.write(`\n${valued} needs a value. See eject --help.\n`);
        return 1;
      }
      if (valued === "--dir") dir = value;
      else parties[valued === "--licensee" ? "licensee" : "licensor"] = value;
    } else if (!arg.startsWith("-")) target ??= arg;
    else {
      stderr.write(`\neject doesn't take "${arg}". See eject --help.\n`);
      return 1;
    }
  }
  if (target === undefined) {
    stderr.write(`\nName what to eject: ${EJECTABLE.join(" | ")}. See eject --help.\n`);
    return 1;
  }
  try {
    const projectDir = resolve(cwd(), dir ?? ".");
    const plan = await planEject(projectDir, target, parties);
    await applyEject(plan);
    let built: EjectBuild | null = null;
    if (build) {
      stdout.write(`\nnext build, with the copy and with ${plan.packageName} moved out of node_modules:\n`);
      // One command string: pnpm is a .cmd on Windows, which only a shell runs, and a shell given an argument list warns.
      built = await buildWithoutPackage(projectDir, plan.packageName, () => spawnSync("pnpm exec next build", { cwd: projectDir, stdio: "inherit", shell: true }).status === 0);
    }
    stdout.write(ejectNextSteps(plan, built));
    return built === null || built.ok ? 0 : 1;
  } catch (error) {
    stderr.write(`\n${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

/** `template/` sits beside `dist/` in the published tarball. */
function templateDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "template");
}

export async function main(rawArgs: readonly string[] = argv.slice(2)): Promise<number> {
  // `add` is a subcommand, not a project name. Dispatched before parseArgs so
  // its own small flag surface (a feature and --dir) never collides with
  // generate's.
  if (rawArgs[0] === "add") {
    return addMain(rawArgs.slice(1));
  }
  if (rawArgs[0] === "upgrade") {
    return upgradeMain(rawArgs.slice(1));
  }
  if (rawArgs[0] === "eject") {
    return ejectMain(rawArgs.slice(1));
  }

  const flags = parseArgs(rawArgs);

  if (flags.help) {
    stdout.write(HELP);
    return 0;
  }

  const prompter = createPrompter(!flags.yes);
  try {
    const answers = await collectAnswers(flags, prompter);
    const targetDir = targetDirFor(flags, answers, cwd());

    // Check before planning, and plan fully before writing anything. A failure
    // halfway through leaves an empty directory rather than a half-generated
    // project that looks complete enough to start editing.
    await assertTargetUsable(targetDir);
    const plan = await planEmit(templateDir(), targetDir, answers);
    await writePlan(plan);

    stdout.write(nextSteps(answers, targetDir));
    return 0;
  } catch (error) {
    stderr.write(`\n${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  } finally {
    prompter.close();
  }
}

// Run only when invoked as the binary, so the module stays importable by tests.
if (process.env["ADMINIGLOO_CREATE_APP_NO_AUTORUN"] !== "1") {
  const invokedPath = argv[1];
  const selfPath = fileURLToPath(import.meta.url);
  if (invokedPath && (invokedPath === selfPath || invokedPath.endsWith("index.js"))) {
    void main().then((code) => {
      if (code !== 0) exit(code);
    });
  }
}
