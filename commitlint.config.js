// Conventional commits, with scopes matching the workspace packages: e.g. "feat(orders): extend expiry".

/** @type {import("@commitlint/types").UserConfig} */
export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "scope-enum": [
      2,
      "always",
      [
        // apps
        "gateway",
        "worker",
        // packages (services split into its areas)
        "core",
        "agent",
        "orders",
        "wallets",
        "workers",
        "channels",
        "chain",
        "db",
        "config",
        "contracts",
        "common",
        // channels and integrations
        "telegram",
        "ens",
        "uniswap",
        "turnkey",
        // everything else
        "evals",
        "tests",
        "scripts",
        "docs",
        "deps",
        "ci",
      ],
    ],
    "subject-case": [2, "never", ["upper-case", "pascal-case", "start-case"]],
    "header-max-length": [2, "always", 100],
  },
};
