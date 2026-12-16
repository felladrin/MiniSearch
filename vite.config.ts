import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import viteBasicSSLPlugin from "@vitejs/plugin-basic-ssl";
import viteReactPlugin from "@vitejs/plugin-react";
import dotenv from "dotenv";
import getGitCommitHash from "helper-git-hash";
import { visualizer } from "rollup-plugin-visualizer";
import { defineConfig, type UserConfig } from "vite";
import { lazyPlugins } from "vite-plus";

import { biEncoderServiceHook } from "./server/biEncoderServiceHook.ts";
import { cacheServerHook } from "./server/cacheServerHook.ts";
import { compressionServerHook } from "./server/compressionServerHook.ts";
import { configEndpointServerHook } from "./server/configEndpointServerHook.ts";
import { crossOriginServerHook } from "./server/crossOriginServerHook.ts";
import { faviconEndpointServerHook } from "./server/faviconEndpointServerHook.ts";
import { internalApiEndpointServerHook } from "./server/internalApiEndpointServerHook.ts";
import { pageContentEndpointServerHook } from "./server/pageContentEndpointServerHook.ts";
import { parseCommaSeparatedList } from "./server/parseCommaSeparatedList.ts";
import { rerankerServiceHook } from "./server/rerankerServiceHook.ts";
import { searchEndpointServerHook } from "./server/searchEndpointServerHook.ts";
import { statusEndpointServerHook } from "./server/statusEndpointServerHook.ts";
import { thumbnailEndpointServerHook } from "./server/thumbnailEndpointServerHook.ts";
import { validateAccessKeyServerHook } from "./server/validateAccessKeyServerHook.ts";
import {
  resolveSourceCommitHash,
  SOURCE_COMMIT_FILE,
} from "./shared/buildSourceCommit.ts";

dotenv.config({ path: [".env", ".env.example"], quiet: true });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * The source commit the deploy workflow left beside this copy of the
 * repository, or null in a build made straight from the source repository,
 * where there is nothing to record because the git hash is already the answer.
 */
function syncedSourceCommit(): string | null {
  try {
    return readFileSync(path.resolve(__dirname, SOURCE_COMMIT_FILE), "utf8");
  } catch (error) {
    // Only "it is not there" means a build made from the source repository.
    // Anything else is a file the build was told to read and could not, and
    // falling back would report the wrong commit as if it were the right one.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export default defineConfig((): UserConfig => {
  return {
    fmt: { sortImports: true },
    lint: {
      jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
      rules: {
        "vite-plus/prefer-vite-plus-imports": "error",
        /**
         * Catch clauses type their error as `unknown`, and the codebase logs
         * it through template literals. `allow` replaces the defaults, so the
         * built-in Error, URL and URLSearchParams are listed back alongside
         * `unknown`; the rule still catches objects, arrays and functions
         * interpolated into a string.
         */
        "typescript/restrict-template-expressions": [
          "warn",
          {
            allow: [
              {
                from: "lib",
                name: ["unknown", "Error", "URL", "URLSearchParams"],
              },
            ],
          },
        ],
      },
      /**
       * typeAware stays on (the type-aware rules are the value here), but
       * typeCheck is off: tsrs checks a file subset, and a subset that holds
       * vite.config.ts without server/helper-git-hash.d.ts reports TS7016
       * for the ambient declaration, which breaks the pre-commit hook on a
       * file set that is type-clean under `tsc -p tsconfig.node.json`. The
       * three `tsc` runs in `npm run lint` are the typecheck gate.
       */
      options: { typeAware: true, typeCheck: false },
    },
    /**
     * What the pre-commit hook checks on staged JS/TS files
     * (`.vite-hooks/pre-commit` runs `vp staged`). The old Husky hook ran
     * `biome check --write --staged`; `vp check --fix` is the Vite+
     * equivalent, and lint-staged re-stages the formatted files itself.
     */
    staged: {
      "*.{ts,tsx,js,jsx,mjs,cjs}": "vp check --fix",
    },
    /**
     * The workers are created with `type: "module"`. Module workers need
     * Chrome 80, Safari 15 or Firefox 114.
     */
    worker: { format: "es" as const },
    root: "./client",
    define: {
      VITE_BUILD_DATE_TIME: Date.now(),
      VITE_COMMIT_SHORT_HASH: JSON.stringify(
        resolveSourceCommitHash({
          syncedCommit: syncedSourceCommit(),
          gitHash: getGitCommitHash({ short: true }),
        }),
      ),
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "client"),
        "@/modules": path.resolve(__dirname, "client/modules"),
        "@/components": path.resolve(__dirname, "client/components"),
        "@/hooks": path.resolve(__dirname, "client/hooks"),
        "@shared": path.resolve(__dirname, "shared"),
        "@root": path.resolve(__dirname),
      },
    },
    server: {
      host: process.env.HOST,
      port: process.env.PORT ? Number(process.env.PORT) : undefined,
      hmr: {
        port: process.env.HMR_PORT ? Number(process.env.HMR_PORT) : undefined,
      },
      fs: {
        allow: [
          path.resolve(__dirname, "shared"),
          path.resolve(__dirname, "client"),
          path.resolve(__dirname),
        ],
      },
    },
    preview: {
      host: process.env.HOST,
      port: process.env.PORT ? Number(process.env.PORT) : undefined,
      allowedHosts: process.env.ALLOWED_HOSTS
        ? parseCommaSeparatedList(process.env.ALLOWED_HOSTS)
        : true,
    },
    build: {
      target: "esnext",
      chunkSizeWarningLimit: 5000,
    },
    plugins: lazyPlugins(() => [
      process.env.BASIC_SSL === "true" ? viteBasicSSLPlugin() : undefined,
      viteReactPlugin(),
      {
        name: "configure-server-compression",
        configureServer: compressionServerHook,
        configurePreviewServer: compressionServerHook,
      },
      {
        name: "configure-server-cross-origin-isolation",
        configureServer: crossOriginServerHook,
        configurePreviewServer: crossOriginServerHook,
      },
      {
        name: "configure-server-config-endpoint",
        configureServer: configEndpointServerHook,
        configurePreviewServer: configEndpointServerHook,
      },
      {
        name: "configure-server-search-endpoint",
        configureServer: searchEndpointServerHook,
        configurePreviewServer: searchEndpointServerHook,
      },
      {
        name: "configure-server-page-content-endpoint",
        configureServer: pageContentEndpointServerHook,
        configurePreviewServer: pageContentEndpointServerHook,
      },
      {
        name: "configure-server-thumbnail-endpoint",
        configureServer: thumbnailEndpointServerHook,
        configurePreviewServer: thumbnailEndpointServerHook,
      },
      {
        name: "configure-server-favicon-endpoint",
        configureServer: faviconEndpointServerHook,
        configurePreviewServer: faviconEndpointServerHook,
      },
      {
        name: "configure-server-status-endpoint",
        configureServer: statusEndpointServerHook,
        configurePreviewServer: statusEndpointServerHook,
      },
      {
        name: "configure-server-cache",
        configurePreviewServer: cacheServerHook,
      },
      {
        name: "configure-server-validate-access-key",
        configureServer: validateAccessKeyServerHook,
        configurePreviewServer: validateAccessKeyServerHook,
      },
      {
        name: "configure-server-internal-api-endpoint",
        configureServer: internalApiEndpointServerHook,
        configurePreviewServer: internalApiEndpointServerHook,
      },
      {
        name: "configure-server-bi-encoder-service",
        configureServer: biEncoderServiceHook,
        configurePreviewServer: biEncoderServiceHook,
      },
      {
        name: "configure-server-reranker-service",
        configureServer: rerankerServiceHook,
        configurePreviewServer: rerankerServiceHook,
      },
      visualizer({
        filename: "vite-build-stats.html",
      }),
    ]),
  };
});
