import { createRequire, isBuiltin } from "node:module";
import { relative, resolve, sep } from "node:path";
import ts from "typescript";
import { expect, test } from "vitest";

// Use the test project because it knows all three application aliases.
const root = resolve("src");
const { config } = ts.readConfigFile(resolve("tsconfig.tests.json"), ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent(config, ts.sys, process.cwd());
const area = (file: string) => relative(root, file).split(sep)[0];

function typeOnly(node: ts.ImportDeclaration | ts.ExportDeclaration) {
  const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
  if (ts.isImportDeclaration(node)) {
    if (node.importClause?.isTypeOnly) return true;
    if (node.importClause?.name) return false;
  } else if (node.isTypeOnly) return true;
  return (
    bindings &&
    (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((item) => item.isTypeOnly)
  );
}

function runtimeGraph() {
  const graph = new Map<string, string[]>();
  const errors: string[] = [];
  for (const path of ts.sys.readDirectory(root, [".ts", ".tsx"])) {
    const file = resolve(path);
    const source = ts.createSourceFile(file, ts.sys.readFile(file)!, ts.ScriptTarget.Latest);
    const edges: string[] = [];
    graph.set(file, edges);
    const from = area(file);
    function check(specifier: ts.Expression | undefined, runtime: boolean) {
      if (!specifier || !ts.isStringLiteralLike(specifier)) return;
      const name = specifier.text;
      if (runtime && (from === "renderer" || from === "shared") && (isBuiltin(name) || name === "electron"))
        errors.push(`${relative(root, file)} imports privileged module ${name}`);
      if (!name.startsWith(".") && !name.startsWith("@")) return;
      const resolved = ts.resolveModuleName(name, file, options, ts.sys).resolvedModule;
      if (!resolved) return;
      const target = resolve(resolved.resolvedFileName);
      if (!target.startsWith(root + sep)) return;
      if (area(target) !== from && area(target) !== "shared")
        errors.push(`${relative(root, file)} imports ${relative(root, target)}`);
      if (runtime && !source.isDeclarationFile) edges.push(target);
    }
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) check(node.moduleSpecifier, !typeOnly(node));
      else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
        check(node.arguments[0], true);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }

  return { graph, errors };
}

function runtimePathsMatching(graph: Map<string, string[]>, start: string, matches: (file: string) => boolean) {
  const visited = new Set<string>();
  const violations: string[] = [];
  const visit = (path: string[]) => {
    const current = path.at(-1)!;
    if (matches(current)) violations.push(path.map((file) => relative(root, file)).join(" → "));
    if (visited.has(current)) return;
    visited.add(current);
    graph.get(current)?.forEach((target) => visit([...path, target]));
  };
  visit([start]);
  return violations;
}

const scanned = runtimeGraph();

test("the editor, React wrapper and completions share CodeMirror state and view with the host", () => {
  const host = createRequire(import.meta.url);
  const editor = createRequire(host.resolve("@obim/editor"));
  const wrapper = createRequire(host.resolve("@uiw/react-codemirror"));
  const completions = createRequire(editor.resolve("@codemirror/autocomplete"));
  for (const peer of ["@codemirror/state", "@codemirror/view"]) {
    const expected = host.resolve(peer);
    for (const consumer of [editor, wrapper, completions]) expect(consumer.resolve(peer)).toBe(expected);
  }
});

test("processes communicate through shared contracts and runtime imports stay acyclic", () => {
  const { graph, errors } = scanned;
  const complete = new Set<string>();
  const stack: string[] = [];
  function walk(file: string) {
    if (complete.has(file)) return;
    const cycle = stack.indexOf(file);
    if (cycle !== -1) {
      errors.push(
        stack
          .slice(cycle)
          .concat(file)
          .map((path) => relative(root, path))
          .join(" → "),
      );
      return;
    }
    stack.push(file);
    graph.get(file)?.forEach(walk);
    stack.pop();
    complete.add(file);
  }
  for (const file of graph.keys()) walk(file);
  expect([...graph.values()].some((edges) => edges.length > 0)).toBe(true);
  expect(errors).toEqual([]);
}, 20_000);

test("file navigation and mutation entrypoints keep their separate runtime owners", () => {
  const { graph } = scanned;
  const fileModule = (name: string) => resolve(root, "renderer/src/features/files", `${name}.ts`);
  const rules = [
    {
      entries: ["useFileOpen", "linkedFileNavigation"],
      forbidden: ["fileActions", "fileMoveActions", "bookmarkPersistence", "optimisticFileMove"]
        .map(fileModule)
        .concat(resolve(root, "renderer/src/features/workspace/taskBoardConfig.ts")),
    },
    {
      entries: ["fileActions", "fileMoveActions"],
      forbidden: ["useFileOpen", "linkedFileNavigation", "useFileCreate"].map(fileModule),
    },
  ];
  for (const { forbidden } of rules)
    for (const target of forbidden)
      expect(graph.has(target), `missing forbidden owner ${relative(root, target)}`).toBe(true);
  const violations: string[] = [];
  for (const { entries, forbidden } of rules)
    for (const entry of entries) {
      const start = fileModule(entry);
      expect(graph.has(start), `missing entrypoint ${entry}`).toBe(true);
      expect(graph.get(start)?.length, `empty entrypoint ${entry}`).toBeGreaterThan(0);
      violations.push(...runtimePathsMatching(graph, start, (file) => forbidden.includes(file)));
    }
  expect(violations).toEqual([]);
});

test("Git palette commands own Git behavior without loading the command feature", () => {
  const { graph } = scanned;
  const runner = resolve(root, "renderer/src/features/actions/ActionRunner.tsx");
  const hook = resolve(root, "renderer/src/features/git/useGitActionCommands.ts");
  expect(graph.has(hook)).toBe(true);
  const git = resolve(root, "renderer/src/features/git") + sep;
  expect(graph.get(runner)?.filter((file) => file.startsWith(git))).toEqual([hook]);
  const actions = resolve(root, "renderer/src/features/actions") + sep;
  expect(runtimePathsMatching(graph, hook, (file) => file.startsWith(actions))).toEqual([]);
});

test("PDF rendering, document loading and search keep their runtime owners", () => {
  const { graph } = scanned;
  const pdf = resolve(root, "renderer/src/features/files");
  const viewer = resolve(pdf, "PDFViewer.tsx");
  const workspace = resolve(root, "renderer/src/features/workspace") + sep;
  const position = resolve(root, "renderer/src/store/workspaceViewStateStore.ts");
  const navigation = resolve(root, "renderer/src/shared/pdfDeepLink.ts");
  const navigationOwner = resolve(pdf, "usePdfNavigation.ts");
  const violations: string[] = [];
  for (const owner of [
    "PDFPage.tsx",
    "usePdfDocument.ts",
    "usePdfSearch.ts",
    "usePdfNavigation.ts",
    "usePdfAnnotations.ts",
    "usePdfReferenceInteractions.ts",
    "usePdfViewport.ts",
    "usePdfReadingPosition.ts",
  ]) {
    const start = resolve(pdf, owner);
    expect(graph.has(start), `missing PDF owner ${owner}`).toBe(true);
    expect(graph.get(start)?.length, `empty PDF owner ${owner}`).toBeGreaterThan(0);
    violations.push(...runtimePathsMatching(graph, start, (file) => file === viewer));
    if (owner !== "usePdfNavigation.ts")
      violations.push(...runtimePathsMatching(graph, start, (file) => file === navigationOwner));
    if (owner === "usePdfReadingPosition.ts")
      violations.push(
        ...runtimePathsMatching(graph, start, (file) => file === navigation || file === resolve(pdf, "PDFPage.tsx")),
      );
    if (owner !== "PDFPage.tsx" && owner !== "usePdfReadingPosition.ts")
      violations.push(
        ...runtimePathsMatching(
          graph,
          start,
          (file) =>
            file.startsWith(workspace) ||
            file === position ||
            (file === navigation && owner !== "usePdfNavigation.ts") ||
            file === resolve(pdf, "PDFPage.tsx"),
        ),
      );
  }
  expect(violations).toEqual([]);
});

test("PDF citation projection stays pure and independent of runtime feature owners", () => {
  const { graph } = scanned;
  const pdf = resolve(root, "renderer/src/features/files");
  const start = resolve(pdf, "pdfCitationProjection.ts");
  const workspace = resolve(root, "renderer/src/features/workspace") + sep;
  const stores = resolve(root, "renderer/src/store") + sep;
  const forbidden = ["PDFViewer.tsx", "PDFPage.tsx", "usePdfNavigation.ts", "usePdfReferences.ts"].map((file) =>
    resolve(pdf, file),
  );
  for (const owner of [start, ...forbidden]) expect(graph.has(owner)).toBe(true);
  expect(graph.get(start)?.length).toBeGreaterThan(0);
  expect(
    runtimePathsMatching(
      graph,
      start,
      (file) =>
        forbidden.includes(file) ||
        file.startsWith(workspace) ||
        file.startsWith(stores) ||
        file === resolve(root, "renderer/src/shared/pdfDeepLink.ts") ||
        (file.startsWith(pdf + sep) && /[/\\]use[^/\\]+\.tsx?$/.test(file)),
    ),
  ).toEqual([]);
});
