// @ts-check
// Lint rules: typescript-eslint strict + type-checked, sorted imports, Prettier owns formatting
// (120 columns; max-len only catches the comments Prettier cannot wrap), and import boundaries
// that keep the layers in docs/ARCHITECTURE.md honest.

import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import globals from "globals";
import tseslint from "typescript-eslint";

// Architecture: each workspace package may import only the @perch packages its package.json
// lists, and never another package by relative path. Generated from the package.json files, so
// adding a dependency is a deliberate edit there. (pnpm links every package at the root for the
// tooling, so an undeclared import would otherwise still resolve.)
const PACKAGE_DIRS = globSync(["db/package.json", "{apps,packages,channels,integrations}/*/package.json"]).map((file) =>
  dirname(file),
);
/** @type {Map<string, { name: string; deps: string[] }>} */
const PACKAGES = new Map(
  PACKAGE_DIRS.map((dir) => {
    /** @type {{ name: string; dependencies?: Record<string, string> }} */
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    return [dir, { name: manifest.name, deps: Object.keys(manifest.dependencies ?? {}) }];
  }),
);
const PERCH_NAMES = [...PACKAGES.values()].map((pkg) => pkg.name);
// Inside a package every import is relative to its own src/, so a path naming src/ reaches into another package.
const OTHER_PACKAGE_PATHS = ["**/src/**"];
/** Extra limits inside a package, on top of its dependency list. */
const EXTRA = {
  "packages/agent/src/tools/**": {
    group: ["@perch/chain", "@perch/chain/**", "@perch/db", "@perch/db/**", "@perch/channels", "@perch/channels/**"],
    message: "Tools reach chain and database only through AgentServices.",
  },
};

/**
 * @param {string[]} files
 * @param {{ group: string[]; message: string }[]} patterns
 * @param {string[]} [ignores]
 * @returns {import("typescript-eslint").ConfigWithExtends}
 */
const restrict = (files, patterns, ignores = []) => ({
  files,
  ignores,
  rules: {
    "no-restricted-imports": "off",
    "@typescript-eslint/no-restricted-imports": ["error", { patterns }],
  },
});

const architecture = [...PACKAGES].flatMap(([dir, pkg]) => {
  const undeclared = PERCH_NAMES.filter((name) => name !== pkg.name && !pkg.deps.includes(name));
  const base = [
    {
      group: undeclared.flatMap((name) => [name, `${name}/**`]),
      message: `${pkg.name} may import only the @perch packages in its package.json.`,
    },
    { group: OTHER_PACKAGE_PATHS, message: "Import another package by its @perch name, not a relative path." },
  ].filter((pattern) => pattern.group.length > 0);
  const extras = Object.entries(EXTRA).filter(([glob]) => glob.startsWith(`${dir}/`));
  return [
    restrict(
      [`${dir}/src/**`],
      base,
      extras.map(([glob]) => glob),
    ),
    ...extras.map(([glob, extra]) => restrict([glob], [...base, extra])),
  ];
});

export default tseslint.config(
  {
    ignores: [
      "node_modules/",
      ".state/",
      "coverage/",
      "apps/miniapp/dist/",
      "apps/landing/dist/",
      "apps/landing/.astro/",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
      globals: { ...globals.node },
    },
    plugins: { "simple-import-sort": simpleImportSort },
    rules: {
      // Blocks, each separated by a blank line: node built-ins, libraries, @perch packages, relative.
      "simple-import-sort/imports": [
        "error",
        { groups: [["^\\u0000"], ["^node:"], ["^@?(?!perch/)\\w"], ["^@perch/"], ["^\\."]] },
      ],
      "simple-import-sort/exports": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-import-type-side-effects": "error",
      "no-duplicate-imports": ["error", { includeExports: true }],
      "max-len": [
        "error",
        {
          code: 120,
          ignoreUrls: true,
          ignoreStrings: true,
          ignoreTemplateLiterals: true,
          ignoreRegExpLiterals: true,
        },
      ],
      "@typescript-eslint/consistent-type-definitions": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true, allowBoolean: true, allowNullish: true },
      ],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
      "@typescript-eslint/no-empty-function": ["error", { allow: ["arrowFunctions"] }],
      eqeqeq: ["error", "always"],
      "no-console": "off",
    },
  },
  ...architecture,
  // Tests and tooling.
  {
    files: ["tests/**", "evals/**", "scripts/**"],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/no-floating-promises": [
        "error",
        { allowForKnownSafeCalls: [{ from: "package", package: "node:test", name: ["test", "describe", "it"] }] },
      ],
    },
  },
  // The mini app runs in the browser (inside Telegram).
  { files: ["apps/miniapp/**"], languageOptions: { globals: { ...globals.browser } } },
  { files: ["**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
  prettier,
);
