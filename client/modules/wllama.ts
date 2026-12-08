import {
  type DownloadOptions,
  type LoadModelParams,
  ModelManager,
  ModelValidationStatus,
  type SamplingParams,
  Wllama,
  type WllamaConfig,
} from "@wllama/wllama";
import wllamaWasmUrl from "@wllama/wllama/esm/wasm/wllama.wasm?url";

import { addLogEntry } from "./logEntries";
import { defaultContextSize } from "./textGenerationUtilities";

interface WllamaInitConfig {
  wllama?: WllamaConfig;
  model?: LoadModelParams & DownloadOptions;
  chatTemplateKwargs?: Record<string, unknown>;
}

export async function createWllamaInstance(
  config?: WllamaConfig,
): Promise<Wllama> {
  try {
    return new Wllama(
      {
        default: wllamaWasmUrl,
      },
      config,
    );
  } catch (error) {
    addLogEntry(
      `Failed to create Wllama instance: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
    );
    throw error;
  }
}

export async function initializeWllama(
  hfRepoId: string,
  hfFilePath: string,
  config?: WllamaInitConfig,
): Promise<Wllama> {
  addLogEntry("Initializing Wllama");

  let wllama: Wllama | undefined;

  try {
    wllama = await createWllamaInstance(config?.wllama);

    await wllama.loadModelFromUrl(
      { url: huggingFaceModelFileUrl(hfRepoId, hfFilePath) },
      {
        ...config?.model,
        n_threads: 1,
      },
    );

    const randomDigitOrLetter = Math.random().toString(36).charAt(2);

    const warmupResponse = await wllama.createChatCompletion({
      messages: [
        {
          role: "user",
          content: randomDigitOrLetter,
        },
      ],
      max_tokens: 1,
      ...(config?.chatTemplateKwargs
        ? { chat_template_kwargs: config.chatTemplateKwargs }
        : {}),
    });

    const warmupMessage = warmupResponse.choices[0]?.message as
      | { content?: string; reasoning_content?: string }
      | undefined;

    // A thinking model spends its single warmup token on the reasoning
    // channel, so either channel counts as a working model.
    const hasWarmupSucceeded = !!(
      warmupMessage?.content || warmupMessage?.reasoning_content
    );

    addLogEntry(
      `Wllama warmup ${hasWarmupSucceeded ? "succeeded" : "failed"}.`,
    );

    await wllama.exit();

    await wllama.loadModelFromUrl(
      { url: huggingFaceModelFileUrl(hfRepoId, hfFilePath) },
      config?.model,
    );

    addLogEntry("Wllama initialized successfully");

    return wllama;
  } catch (error) {
    addLogEntry(
      `Failed to initialize Wllama: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
    );

    // The caller never receives the instance when this throws, so release the
    // worker and the model memory here. A failed cleanup must not hide the
    // original error.
    await wllama?.exit().catch((exitError: unknown) => {
      addLogEntry(
        `Failed to release Wllama after initialization failed: ${
          exitError instanceof Error ? exitError.message : "Unknown error"
        }`,
      );
    });

    throw error;
  }
}

export async function clearWllamaCache(): Promise<void> {
  addLogEntry("Clearing Wllama cache");

  let wllama: Wllama | undefined;

  try {
    wllama = await createWllamaInstance();
    await wllama.cacheManager.clear();
    addLogEntry("Wllama cache cleared successfully");
  } catch (error) {
    addLogEntry(
      `Failed to clear Wllama cache: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
    );
    throw error;
  } finally {
    await wllama?.exit().catch((exitError: unknown) => {
      addLogEntry(
        `Failed to release Wllama after clearing cache: ${
          exitError instanceof Error ? exitError.message : "Unknown error"
        }`,
      );
    });
  }
}

/**
 * The URL wllama downloads a Hugging Face model file from. Loading by this
 * URL instead of by repo id skips the Hugging Face API entirely (wllama's
 * `getHFModelSource` queries the tree API first), so a fully cached model
 * loads even when the API is unreachable, and the file cache keeps matching
 * because this is the same URL the cache keys files by.
 */
function huggingFaceModelFileUrl(hfRepoId: string, hfFilePath: string): string {
  return `https://huggingface.co/${hfRepoId}/resolve/main/${hfFilePath}`;
}

/**
 * Ids of the catalog models whose files are all in wllama's cache.
 *
 * A model counts as downloaded only when wllama itself calls it valid: every
 * shard present at the size recorded when it was downloaded. A download that
 * stopped halfway is reported as invalid by `validate()` and gets no id.
 *
 * Returns no ids, and logs, when the cache cannot be read (a browser without
 * OPFS, for example), so the caller still gets a usable list.
 */
export async function getDownloadedWllamaModelIds(): Promise<Set<string>> {
  try {
    // ModelManager reads the cache on its own: no Wllama instance and no worker.
    const cachedModels = await new ModelManager().getModels({
      includeInvalid: true,
    });
    const validUrls = new Set(
      cachedModels
        .filter((model) => model.validate() === ModelValidationStatus.VALID)
        .map((model) => model.url),
    );

    return new Set(
      Object.entries(wllamaModels)
        .filter(([, model]) =>
          validUrls.has(
            huggingFaceModelFileUrl(model.hfRepoId, model.hfFilePath),
          ),
        )
        .map(([id]) => id),
    );
  } catch (error) {
    addLogEntry(
      `Failed to read the Wllama model cache: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
    );
    return new Set();
  }
}

export interface WllamaModel {
  readonly label: string;
  readonly hfRepoId: string;
  readonly hfFilePath: string;
  readonly cacheTypeK: LoadModelParams["cache_type_k"];
  readonly cacheTypeV: LoadModelParams["cache_type_v"];
  readonly contextSize: number;
  readonly fileSizeInMegabytes: number;
  readonly shouldIncludeUrlsOnPrompt: boolean;
  readonly stopStrings?: string[];
  readonly flash_attn?: boolean;
  /**
   * Extra variables handed to the model's chat template on every completion
   * (wllama's `chat_template_kwargs`). Thinking stays on: the reasoning
   * channel is streamed into the thinking UI, so nothing here should turn
   * it off.
   */
  readonly chatTemplateKwargs?: Record<string, unknown>;
  /**
   * Hard cap on the chain of thought, in tokens (wllama's
   * `reasoning_budget_tokens`). When the model has thought this long
   * without answering, the engine closes the reasoning channel and forces
   * the final answer, so a long-winded model cannot spend the whole
   * context window thinking and deliver nothing.
   */
  readonly reasoningBudgetTokens?: number;
  getSampling: () => Omit<SamplingParams, "logit_bias">;
}

const createDefaultModelConfig = (): Omit<
  WllamaModel,
  "label" | "fileSizeInMegabytes" | "hfRepoId" | "hfFilePath"
> => ({
  cacheTypeK: "f16",
  cacheTypeV: "f16",
  flash_attn: true,
  contextSize: defaultContextSize,
  shouldIncludeUrlsOnPrompt: true,
  // Templates that read it (Granite 4.2, Spark X2.6) think less, so they
  // reach the answer before `reasoningBudgetTokens` cuts them off; the others
  // ignore it.
  chatTemplateKwargs: { reasoning_effort: "low" },
  getSampling: () => ({}),
});

export const wllamaModels: Readonly<Record<string, WllamaModel>> = {
  "lfm2.5-230m": {
    ...createDefaultModelConfig(),
    label: "LFM2.5 230M",
    hfRepoId: "Felladrin/gguf-sharded-UD-Q4_K_XL-LFM2.5-230M",
    hfFilePath: "LFM2.5-230M-Q4_K_XL-00001-of-00003.gguf",
    fileSizeInMegabytes: 160,
  },
  "littlelamb-290m": {
    ...createDefaultModelConfig(),
    label: "LittleLamb 290M",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-LittleLamb",
    hfFilePath: "LittleLamb-i1-Q4_K_S-00001-of-00003.gguf",
    fileSizeInMegabytes: 231,
    reasoningBudgetTokens: 1024,
  },
  "gemma-3-270m": {
    ...createDefaultModelConfig(),
    label: "Gemma 3 270M",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-gemma-3-270m-it",
    hfFilePath: "model.shard-00001-of-00002.gguf",
    fileSizeInMegabytes: 250,
  },
  "smollm2-360m": {
    ...createDefaultModelConfig(),
    label: "SmolLM 2 360M",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-SmolLM2-360M-Instruct",
    hfFilePath: "model.shard-00001-of-00005.gguf",
    fileSizeInMegabytes: 260,
  },
  "minicpm4-0.5b": {
    ...createDefaultModelConfig(),
    label: "MiniCPM4 0.5B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-MiniCPM4-0.5B-QAT",
    hfFilePath: "model.shard-00001-of-00005.gguf",
    fileSizeInMegabytes: 267,
  },
  "qwen-3-0.6b": {
    ...createDefaultModelConfig(),
    label: "Qwen 3 0.6B",
    hfRepoId: "Felladrin/gguf-sharded-UD-Q4_K_XL-Qwen3-0.6B",
    hfFilePath: "model.shard-00001-of-00004.gguf",
    fileSizeInMegabytes: 406,
    reasoningBudgetTokens: 1024,
  },
  "qwen-3.5-0.8b": {
    ...createDefaultModelConfig(),
    label: "Qwen 3.5 0.8B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_M-Qwen3.5-0.8B",
    hfFilePath: "Qwen3.5-0.8B-Q4_K_M-00001-of-00003.gguf",
    fileSizeInMegabytes: 533,
    reasoningBudgetTokens: 1024,
  },
  "lfm2.5-1.2b-instruct": {
    ...createDefaultModelConfig(),
    label: "LFM2.5 1.2B Instruct",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-LFM2.5-1.2B-Instruct",
    hfFilePath: "LFM2.5-1.2B-Instruct-i1-Q4_K_S-00001-of-00007.gguf",
    fileSizeInMegabytes: 700,
  },
  "granite-3.1-1b": {
    ...createDefaultModelConfig(),
    label: "Granite 3.1 1B [400M]",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-granite-3.1-1b-a400m-instruct",
    hfFilePath: "model.shard-00001-of-00020.gguf",
    fileSizeInMegabytes: 775,
  },
  "llama-3.2-1b": {
    ...createDefaultModelConfig(),
    label: "Llama 3.2 1B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-Llama-3.2-1B-Instruct",
    hfFilePath: "model.shard-00001-of-00004.gguf",
    fileSizeInMegabytes: 776,
  },
  "gemma-3-1b": {
    ...createDefaultModelConfig(),
    label: "Gemma 3 1B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-gemma-3-1b-it",
    hfFilePath: "model.shard-00001-of-00003.gguf",
    fileSizeInMegabytes: 781,
  },
  "olmo-2-0425-1b": {
    ...createDefaultModelConfig(),
    label: "OLMo 2 1B",
    hfRepoId: "Felladrin/gguf-sharded-UD-Q4_K_XL-OLMo-2-0425-1B-Instruct",
    hfFilePath: "model.shard-00001-of-00006.gguf",
    fileSizeInMegabytes: 967,
  },
  "smollm2-1.7b": {
    ...createDefaultModelConfig(),
    label: "SmolLM 2 1.7B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-SmolLM2-1.7B-Instruct",
    hfFilePath: "model.shard-00001-of-00012.gguf",
    fileSizeInMegabytes: 999,
  },
  "falcon-3-1b": {
    ...createDefaultModelConfig(),
    label: "Falcon 3 1B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-Falcon3-1B-Instruct",
    hfFilePath: "model.shard-00001-of-00005.gguf",
    fileSizeInMegabytes: 1020,
  },
  "aceinstruct-1.5b": {
    ...createDefaultModelConfig(),
    label: "AceInstruct 1.5B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-AceInstruct-1.5B",
    hfFilePath: "model.shard-00001-of-00006.gguf",
    fileSizeInMegabytes: 1070,
  },
  "deepseek-r1-distill-qwen-1.5b": {
    ...createDefaultModelConfig(),
    label: "DeepSeek R1 Distill Qwen 1.5B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-DeepSeek-R1-Distill-Qwen-1.5B",
    hfFilePath: "model.shard-00001-of-00006.gguf",
    fileSizeInMegabytes: 1070,
    reasoningBudgetTokens: 1024,
  },
  "internlm-2.5-1.8b": {
    ...createDefaultModelConfig(),
    label: "InternLM 2.5 1.8B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-internlm2_5-1_8b-chat",
    hfFilePath: "model.shard-00001-of-00008.gguf",
    fileSizeInMegabytes: 1120,
  },
  "qwen-3-1.7b": {
    ...createDefaultModelConfig(),
    label: "Qwen 3 1.7B",
    hfRepoId: "Felladrin/gguf-sharded-UD-Q4_K_XL-Qwen3-1.7B",
    hfFilePath: "model.shard-00001-of-00005.gguf",
    fileSizeInMegabytes: 1140,
    reasoningBudgetTokens: 1024,
  },
  "granite-3.3-2b": {
    ...createDefaultModelConfig(),
    label: "Granite 3.3 2B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-granite-3.3-2b-instruct",
    hfFilePath: "model.shard-00001-of-00019.gguf",
    fileSizeInMegabytes: 1460,
  },
  "exaone-3.5-2.4b": {
    ...createDefaultModelConfig(),
    label: "EXAONE 3.5 2.4B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-EXAONE-3.5-2.4B-Instruct",
    hfFilePath: "model.shard-00001-of-00008.gguf",
    fileSizeInMegabytes: 1580,
  },
  "gemma-2-2b": {
    ...createDefaultModelConfig(),
    label: "Gemma 2 2B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-gemma-2-2b-it",
    hfFilePath: "model.shard-00001-of-00004.gguf",
    fileSizeInMegabytes: 1640,
  },
  "megrez-3b": {
    ...createDefaultModelConfig(),
    label: "Megrez 3B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-Megrez-3B-Instruct",
    hfFilePath: "model.shard-00001-of-00007.gguf",
    fileSizeInMegabytes: 1740,
  },
  "spark-x2.6-1.7b": {
    ...createDefaultModelConfig(),
    label: "Spark X2.6 1.7B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_M-Spark-X2.6-1.7B",
    hfFilePath: "Spark-X2.6-1.7B-Q4_K_M-00001-of-00004.gguf",
    fileSizeInMegabytes: 1769,
    reasoningBudgetTokens: 1024,
  },
  "smollm3-3b": {
    ...createDefaultModelConfig(),
    label: "SmolLM 3 3B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-SmolLM3-3B",
    hfFilePath: "model.shard-00001-of-00009.gguf",
    fileSizeInMegabytes: 1820,
  },
  "granite-3.1-3b": {
    ...createDefaultModelConfig(),
    label: "Granite 3.1 3B [800M]",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-granite-3.1-3b-a800m-instruct",
    hfFilePath: "model.shard-00001-of-00033.gguf",
    fileSizeInMegabytes: 1900,
  },
  "falcon-3-3b": {
    ...createDefaultModelConfig(),
    label: "Falcon 3 3B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-Falcon3-3B-Instruct",
    hfFilePath: "model.shard-00001-of-00006.gguf",
    fileSizeInMegabytes: 1930,
  },
  "llama-3.2-3b": {
    ...createDefaultModelConfig(),
    label: "Llama 3.2 3B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-Llama-3.2-3B-Instruct",
    hfFilePath: "model.shard-00001-of-00007.gguf",
    fileSizeInMegabytes: 1930,
  },
  // Loads only once wllama ships a llama.cpp build with the raon1nano
  // architecture (upstream ggml-org/llama.cpp#32200 is open); the sharded
  // repo is published so the entry starts working the moment the wasm does.
  "raon-1-nano-3b": {
    ...createDefaultModelConfig(),
    label: "Raon-1 nano 3B (wllama support pending)",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_M-raon-1-nano",
    hfFilePath: "raon-1-nano-Q4_K_M-00001-of-00005.gguf",
    fileSizeInMegabytes: 2083,
    reasoningBudgetTokens: 1024,
  },
  "granite-4.2-3b": {
    ...createDefaultModelConfig(),
    label: "Granite 4.2 3B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-granite-4.2-3b",
    hfFilePath: "granite-4.2-3b-Q4_K_S-00001-of-00005.gguf",
    fileSizeInMegabytes: 2143,
    reasoningBudgetTokens: 1024,
  },
  "phi-3.5-mini-3.8b": {
    ...createDefaultModelConfig(),
    label: "Phi 3.5 Mini 3.8B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-Phi-3.5-mini-instruct",
    hfFilePath: "model.shard-00001-of-00034.gguf",
    fileSizeInMegabytes: 2190,
  },
  "gemma-3-4b": {
    ...createDefaultModelConfig(),
    label: "Gemma 3 4B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-gemma-3-4b-it",
    hfFilePath: "model.shard-00001-of-00005.gguf",
    fileSizeInMegabytes: 2380,
  },
  "polaris-4b-preview": {
    ...createDefaultModelConfig(),
    label: "Polaris 4B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_S-Polaris-4B-Preview",
    hfFilePath: "model.shard-00001-of-00008.gguf",
    fileSizeInMegabytes: 2380,
    reasoningBudgetTokens: 1024,
  },
  "qwen-3.5-4b": {
    ...createDefaultModelConfig(),
    label: "Qwen 3.5 4B",
    hfRepoId: "Felladrin/gguf-sharded-UD-Q3_K_XL-Qwen3.5-4B",
    hfFilePath: "Qwen3.5-4B-UD-Q3_K_XL-00001-of-00005.gguf",
    fileSizeInMegabytes: 2436,
    reasoningBudgetTokens: 1024,
  },
  "gemma-4-e2b": {
    ...createDefaultModelConfig(),
    label: "Gemma 4 E2B",
    hfRepoId: "Felladrin/gguf-sharded-Q3_K_S-gemma-4-e2b-it",
    hfFilePath: "gemma-4-e2b-it-Q3_K_S-00001-of-00005.gguf",
    fileSizeInMegabytes: 2446,
    reasoningBudgetTokens: 1024,
  },
  "phi-4-mini-reasoning": {
    ...createDefaultModelConfig(),
    label: "Phi 4 Mini Reasoning 3.8B",
    hfRepoId: "Felladrin/gguf-sharded-UD-Q4_K_XL-Phi-4-mini-reasoning",
    hfFilePath: "model.shard-00001-of-00005.gguf",
    fileSizeInMegabytes: 2460,
  },
  "spark-x2.6-4b": {
    ...createDefaultModelConfig(),
    label: "Spark X2.6 4B",
    hfRepoId: "Felladrin/gguf-sharded-Q4_K_M-Spark-X2.6-4B",
    hfFilePath: "Spark-X2.6-4B-Q4_K_M-00001-of-00007.gguf",
    fileSizeInMegabytes: 3543,
    reasoningBudgetTokens: 1024,
  },
};
