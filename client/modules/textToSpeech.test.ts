import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { WorkerRequest } from "./textToSpeechWorkerProtocol";

/**
 * The module caches the voice catalogue for the session, so each test imports
 * it fresh instead of reaching into that cache.
 */
let tts: typeof import("./textToSpeech");

const mockVoices = vi.fn();

vi.mock("./piper", () => ({
  voices: () => mockVoices(),
  predict: vi.fn(),
}));

const mockAddLogEntry = vi.fn();

vi.mock("./logEntries", () => ({
  addLogEntry: (message: string) => mockAddLogEntry(message),
}));

const settings = {
  selectedVoiceId: "",
  textToSpeechEngine: "local" as "local" | "system",
  reasoningStartMarker: "<think>",
  reasoningEndMarker: "</think>",
};

const mockUpdateState = vi.fn();

vi.mock("./pubSub", () => ({
  getSettings: () => settings,
  updateTextToSpeechState: (state: string) => mockUpdateState(state),
}));

const englishVoice = {
  key: "en_US-lessac-high",
  name: "lessac",
  quality: "high",
  language: { code: "en_US", name_english: "English" },
};

const englishLowVoice = {
  key: "en_GB-alan-low",
  name: "alan",
  quality: "low",
  language: { code: "en_GB", name_english: "English" },
};

const englishMediumVoice = {
  key: "en_GB-alan-medium",
  name: "alan",
  quality: "medium",
  language: { code: "en_GB", name_english: "English" },
};

const americanMediumVoice = {
  key: "en_US-amy-medium",
  name: "amy",
  quality: "medium",
  language: { code: "en_US", name_english: "English" },
};

const portugueseFromPortugalVoice = {
  key: "pt_PT-tugão-medium",
  name: "tugão",
  quality: "medium",
  language: { code: "pt_PT", name_english: "Portuguese" },
};

const vietnameseLowVoice = {
  key: "vi_VN-25hours_single-low",
  name: "25hours_single",
  quality: "low",
  language: { code: "vi_VN", name_english: "Vietnamese" },
};

const vietnameseXLowVoice = {
  key: "vi_VN-vivos-x_low",
  name: "vivos",
  quality: "x_low",
  language: { code: "vi_VN", name_english: "Vietnamese" },
};

const vietnameseAnswer =
  "Tháp Eiffel được xây dựng vào năm 1889 cho Hội chợ Thế giới ở Paris và cao khoảng 330 mét.";

const portugueseVoice = {
  key: "pt_BR-faber-medium",
  name: "faber",
  quality: "medium",
  language: { code: "pt_BR", name_english: "Portuguese" },
};

const germanVoice = {
  key: "de_DE-thorsten-medium",
  name: "thorsten",
  quality: "medium",
  language: { code: "de_DE", name_english: "German" },
};

const swedishVoice = {
  key: "sv_SE-nst-medium",
  name: "nst",
  quality: "medium",
  language: { code: "sv_SE", name_english: "Swedish" },
};

const danishVoice = {
  key: "da_DK-talesyntese-medium",
  name: "talesyntese",
  quality: "medium",
  language: { code: "da_DK", name_english: "Danish" },
};

const portugueseAnswer =
  "A Torre Eiffel foi construída em 1889 para a Exposição Universal de Paris e tem cerca de 330 metros de altura.";

/** A worker stub the test drives by hand, standing in for the real one. */
function createFakeWorker() {
  const sent: WorkerRequest[] = [];
  const worker = {
    sent,
    terminate: vi.fn(),
    postMessage: (message: WorkerRequest) => sent.push(message),
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as (() => void) | null,
  };
  return worker;
}

type FakeWorker = ReturnType<typeof createFakeWorker>;

/** Installs a fake worker as the local engine. */
function installFakeWorker(): FakeWorker {
  const worker = createFakeWorker();
  tts.setWorkerFactory(() => worker as unknown as Worker);
  return worker;
}

/** Starts reading `text` with the local engine and waits for its request. */
async function startLocalSpeech(text: string) {
  const worker = installFakeWorker();
  const speaking = tts.speak(text);
  await vi.waitFor(() => expect(worker.sent).toHaveLength(1));
  return { worker, speaking };
}

/** The local voice the engine asks for when reading `text`. */
async function localVoiceFor(text: string): Promise<string> {
  return (await startLocalSpeech(text)).worker.sent[0].voiceId;
}

/** Reads `text` locally; the worker sends one chunk, then fails. */
async function speakUntilWorkerFailsAfterFirstChunk(text: string) {
  const { worker, speaking } = await startLocalSpeech(text);
  sendAudioChunk(worker);
  await vi.waitFor(() => expect(createdObjectUrls).toBe(1));
  sendError(worker, "synthesis died halfway");
  await speaking;
}

function sendAudioChunk(worker: FakeWorker) {
  worker.onmessage?.({
    data: { type: "audio", index: 0, buffer: new ArrayBuffer(8) },
  });
}

function sendDone(worker: FakeWorker) {
  worker.onmessage?.({ data: { type: "done" } });
}

function sendError(worker: FakeWorker, message: string) {
  worker.onmessage?.({ data: { type: "error", message } });
}

/** An Audio element whose playback is always refused. */
function stubUnplayableAudio() {
  vi.stubGlobal(
    "Audio",
    class {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      pause = vi.fn();
      removeAttribute = vi.fn();
      src = "";
      play() {
        return Promise.reject(new Error("autoplay blocked"));
      }
    },
  );
}

function removeSystemVoices() {
  vi.stubGlobal("speechSynthesis", undefined);
  self.speechSynthesis = undefined as unknown as SpeechSynthesis;
}

let spoken: string[] = [];
let spokenLanguages: string[] = [];
let createdObjectUrls = 0;
let handlersAtSourceClear: {
  onended: (() => void) | null;
  onerror: (() => void) | null;
}[] = [];

beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  spoken = [];
  spokenLanguages = [];
  settings.selectedVoiceId = "";
  settings.textToSpeechEngine = "local";
  mockVoices.mockResolvedValue([englishVoice]);

  vi.stubGlobal("navigator", { language: "en-US" });
  createdObjectUrls = 0;
  handlersAtSourceClear = [];
  URL.createObjectURL = () => {
    createdObjectUrls += 1;
    return "blob:fake";
  };
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal(
    "Audio",
    class {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      pause = vi.fn();
      src = "";
      removeAttribute() {
        handlersAtSourceClear.push({
          onended: this.onended,
          onerror: this.onerror,
        });
      }
      play() {
        queueMicrotask(() => this.onended?.());
        return Promise.resolve();
      }
    },
  );
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      voice: unknown = null;
      lang = "";
      constructor(public text: string) {}
    },
  );
  vi.stubGlobal("speechSynthesis", {
    getVoices: () => [
      { voiceURI: "os-voice", name: "OS Voice", lang: "en-US" },
    ],
    cancel: vi.fn(),
    speak: (utterance: {
      text: string;
      lang: string;
      onend: (() => void) | null;
    }) => {
      spoken.push(utterance.text);
      spokenLanguages.push(utterance.lang);
      queueMicrotask(() => utterance.onend?.());
    },
  });
  self.speechSynthesis = globalThis.speechSynthesis;

  tts = await import("./textToSpeech");
});

describe("prepareTextForSpeech", () => {
  it("drops reasoning blocks, link targets and markdown punctuation", () => {
    const text =
      "<think>hidden</think># Title\nSee [the docs](https://x.dev) `now`";
    expect(tts.prepareTextForSpeech(text, "<think>", "</think>")).toBe(
      "Title\nSee (the docs) now",
    );
  });

  it("keeps an underscore inside a word", () => {
    const text = "Use snake_case and MAX_TOKENS_2 here.";
    expect(tts.prepareTextForSpeech(text, "<think>", "</think>")).toBe(text);
  });

  it("drops every # and ~, which Piper would read aloud", () => {
    expect(
      tts.prepareTextForSpeech(
        "I write C#, the #1 pick is ~5 km away.",
        "<think>",
        "</think>",
      ),
    ).toBe("I write C, the 1 pick is 5 km away.");
  });

  it("still drops heading, strikethrough and underscore emphasis markers", () => {
    const text = "## Heading\nSome ~~old~~ _new_ and __strong__ words";
    expect(tts.prepareTextForSpeech(text, "<think>", "</think>")).toBe(
      "Heading\nSome old new and strong words",
    );
  });

  it("returns an empty string when the reasoning block never closed", () => {
    const text = "<think>The user wants the capital. Maybe Paris?";
    expect(tts.prepareTextForSpeech(text, "<think>", "</think>")).toBe("");
  });

  it("keeps a marker mentioned mid-answer as plain text", () => {
    const text = "Models wrap reasoning in <think> tags like this.";
    expect(tts.prepareTextForSpeech(text, "<think>", "</think>")).toBe(
      "Models wrap reasoning in <think> tags like this.",
    );
  });
});

describe("splitIntoSentences", () => {
  it("splits on sentence endings and drops empty fragments", () => {
    expect(tts.splitIntoSentences("One. Two!  Three?\n\nFour")).toEqual([
      "One.",
      "Two!",
      "Three?",
      "Four",
    ]);
  });
});

describe("speak", () => {
  it("reads the answer with the local engine when it works", async () => {
    const { worker, speaking } = await startLocalSpeech("Hello there.");

    expect(worker.sent[0]).toEqual({
      sentences: ["Hello there."],
      voiceId: "en_US-lessac-high",
    });

    sendAudioChunk(worker);
    sendDone(worker);

    await speaking;
    expect(createdObjectUrls).toBe(1);
    expect(spoken).toEqual([]);
    expect(mockUpdateState.mock.calls.map(([state]) => state)).toEqual([
      "speaking",
      "idle",
    ]);
  });

  it("falls back to the system voice when the local engine cannot load", async () => {
    const { worker, speaking } = await startLocalSpeech("Hello there.");

    sendError(worker, "model download failed");

    await speaking;
    expect(spoken).toEqual(["Hello there."]);
  });

  it("falls back when no local voice matches the language", async () => {
    mockVoices.mockResolvedValue([]);

    await tts.speak("Hello there.");

    expect(spoken).toEqual(["Hello there."]);
    expect(mockAddLogEntry).toHaveBeenCalledWith(
      "No local voice matches this language; using the system voices",
    );
  });

  it("falls back when the voice catalogue cannot be reached", async () => {
    mockVoices.mockRejectedValue(new Error("offline"));

    await tts.speak("Hello there.");

    expect(spoken).toEqual(["Hello there."]);
  });

  it("uses the system engine directly when it is selected", async () => {
    settings.textToSpeechEngine = "system";
    const worker = installFakeWorker();

    await tts.speak("Hello there.");

    expect(worker.sent).toEqual([]);
    expect(spoken).toEqual(["Hello there."]);
  });

  it("creates no utterance and never enters the speaking state for an open reasoning block", async () => {
    const worker = installFakeWorker();

    await tts.speak("<think>The user wants the capital. Maybe Paris?");

    expect(worker.sent).toEqual([]);
    expect(spoken).toEqual([]);
    expect(mockUpdateState).not.toHaveBeenCalled();
  });

  it("does not fall back after audio has started", async () => {
    await speakUntilWorkerFailsAfterFirstChunk("One. Two.");

    expect(spoken).toEqual([]);
  });

  it("falls back when every synthesized chunk fails to play", async () => {
    stubUnplayableAudio();
    const { worker, speaking } = await startLocalSpeech("Hello there.");

    sendAudioChunk(worker);
    sendDone(worker);

    await speaking;
    expect(spoken).toEqual(["Hello there."]);
  });

  it("detaches the audio handlers before clearing the source", async () => {
    const { worker, speaking } = await startLocalSpeech("Hello there.");

    sendAudioChunk(worker);
    sendDone(worker);
    await speaking;

    // A real element can still fire `error` during teardown; a still-attached
    // handler would log that as a playback failure on every normal finish.
    expect(handlersAtSourceClear).toEqual([{ onended: null, onerror: null }]);
  });

  it("falls back when the worker fails and no chunk was ever audible", async () => {
    stubUnplayableAudio();
    await speakUntilWorkerFailsAfterFirstChunk("One. Two.");

    expect(spoken).toEqual(["One. Two."]);
  });

  it("falls back to the system voice when the worker errors before any audio starts", async () => {
    const { worker, speaking } = await startLocalSpeech("One. Two.");

    worker.onerror?.();

    await speaking;
    expect(spoken).toEqual(["One. Two."]);
    expect(mockAddLogEntry).toHaveBeenCalledWith(
      "Local text-to-speech unavailable, using the system voices: The local text-to-speech worker failed to start",
    );
  });

  it("does not fall back when the worker errors after the first chunk started playing", async () => {
    const { worker, speaking } = await startLocalSpeech("One. Two.");

    sendAudioChunk(worker);
    await vi.waitFor(() => expect(createdObjectUrls).toBe(1));
    worker.onerror?.();

    await speaking;
    expect(spoken).toEqual([]);
    expect(mockAddLogEntry).not.toHaveBeenCalledWith(
      expect.stringContaining("Local text-to-speech unavailable"),
    );
  });

  it("treats a chunk as audible once play() resolves, even without onended firing", async () => {
    vi.stubGlobal(
      "Audio",
      class {
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        src = "";
        play = () => Promise.resolve();
        pause = vi.fn();
        removeAttribute = vi.fn();
      },
    );
    const { worker, speaking } = await startLocalSpeech("One. Two.");

    sendAudioChunk(worker);
    await vi.waitFor(() => expect(createdObjectUrls).toBe(1));
    sendError(worker, "synthesis died halfway");

    await speaking;
    expect(spoken).toEqual([]);
    expect(mockAddLogEntry).toHaveBeenCalledWith(
      "Local text-to-speech stopped early: synthesis died halfway",
    );
  });

  it("honours a stop pressed while the voice catalogue is still loading", async () => {
    let releaseCatalogue: (voices: unknown[]) => void = () => {};
    mockVoices.mockReturnValue(
      new Promise((resolve) => {
        releaseCatalogue = resolve;
      }),
    );

    const worker = installFakeWorker();

    const speaking = tts.speak("Hello there.");
    await vi.waitFor(() =>
      expect(mockUpdateState).toHaveBeenCalledWith("speaking"),
    );

    tts.stopSpeaking();
    releaseCatalogue([englishVoice]);

    await speaking;
    expect(worker.sent).toEqual([]);
    expect(spoken).toEqual([]);
    expect(mockUpdateState).toHaveBeenLastCalledWith("idle");
  });

  it("picks the local voice for the answer's language, not the browser's", async () => {
    mockVoices.mockResolvedValue([englishVoice, portugueseVoice]);

    expect(await localVoiceFor(portugueseAnswer)).toBe("pt_BR-faber-medium");
  });

  it("prefers a medium voice over a low one of the same language", async () => {
    mockVoices.mockResolvedValue([englishLowVoice, englishMediumVoice]);

    expect(await localVoiceFor("Hello there.")).toBe("en_GB-alan-medium");
  });

  it("prefers a medium voice over a high one, which is a bigger download", async () => {
    mockVoices.mockResolvedValue([englishVoice, englishMediumVoice]);

    expect(await localVoiceFor("Hello there.")).toBe("en_GB-alan-medium");
  });

  it("prefers the browser's region among voices of the same quality", async () => {
    mockVoices.mockResolvedValue([englishMediumVoice, americanMediumVoice]);

    expect(await localVoiceFor("Hello there.")).toBe("en_US-amy-medium");
  });

  it("prefers a low voice over an x-low one of the same language", async () => {
    vi.stubGlobal("navigator", { language: "vi-VN" });
    mockVoices.mockResolvedValue([vietnameseXLowVoice, vietnameseLowVoice]);

    expect(await localVoiceFor(vietnameseAnswer)).toBe(
      "vi_VN-25hours_single-low",
    );
  });

  it("keeps the catalogue order when the answer's language has no region", async () => {
    mockVoices.mockResolvedValue([
      portugueseFromPortugalVoice,
      portugueseVoice,
    ]);

    expect(await localVoiceFor(portugueseAnswer)).toBe("pt_PT-tugão-medium");
  });

  it("keeps a chosen voice whatever the answer's language", async () => {
    mockVoices.mockResolvedValue([englishVoice, portugueseVoice]);
    settings.selectedVoiceId = "piper:en_US-lessac-high";

    expect(await localVoiceFor(portugueseAnswer)).toBe("en_US-lessac-high");
  });

  it("keeps the browser language when the detector cannot recognize it", async () => {
    // franc-min has no Danish and reads this sentence as Swedish.
    vi.stubGlobal("navigator", { language: "da-DK" });
    mockVoices.mockResolvedValue([swedishVoice, danishVoice]);

    expect(
      await localVoiceFor(
        "Eiffeltårnet blev bygget i 1889 til verdensudstillingen i Paris og er omkring 330 meter højt.",
      ),
    ).toBe("da_DK-talesyntese-medium");
  });

  it("uses the browser language when the detector fails to load", async () => {
    vi.doMock("franc-min", () => {
      throw new Error("chunk failed to load");
    });
    try {
      tts = await import("./textToSpeech");
      mockVoices.mockResolvedValue([englishVoice, portugueseVoice]);

      expect(await localVoiceFor(portugueseAnswer)).toBe("en_US-lessac-high");
      expect(mockAddLogEntry).toHaveBeenCalledWith(
        expect.stringContaining("Could not detect the answer's language"),
      );
    } finally {
      vi.doUnmock("franc-min");
    }
  });

  it("asks the system engine for the answer's language", async () => {
    settings.textToSpeechEngine = "system";

    await tts.speak(portugueseAnswer);

    expect(spokenLanguages).toEqual(["pt"]);
  });

  it("stops playback without falling back to the system voice", async () => {
    const { worker, speaking } = await startLocalSpeech("Hello there.");

    tts.stopSpeaking();
    await speaking;

    expect(worker.terminate).toHaveBeenCalled();
    expect(spoken).toEqual([]);
  });
});

describe("no speech engine at all", () => {
  it("resolves and logs when the local engine failed and there are no OS voices", async () => {
    mockVoices.mockRejectedValue(new Error("offline"));
    removeSystemVoices();

    await tts.speak("Hello there.");

    expect(spoken).toEqual([]);
    expect(mockAddLogEntry).toHaveBeenCalledWith(
      "This browser provides no speech synthesis voices",
    );
    expect(mockUpdateState.mock.calls.map(([state]) => state)).toEqual([
      "speaking",
      "idle",
    ]);
  });

  it("lists no voices instead of throwing", async () => {
    mockVoices.mockRejectedValue(new Error("offline"));
    removeSystemVoices();

    await expect(tts.listVoices("en-US", "system")).resolves.toEqual([]);
  });
});

describe("listVoices", () => {
  it("offers the local voices of every language, the given language first", async () => {
    mockVoices.mockResolvedValue([germanVoice, englishVoice, portugueseVoice]);

    const options = await tts.listVoices("pt-BR");

    expect(
      options.map(({ value, languageName }) => [value, languageName]),
    ).toEqual([
      ["piper:pt_BR-faber-medium", "Portuguese"],
      ["piper:en_US-lessac-high", "English"],
      ["piper:de_DE-thorsten-medium", "German"],
    ]);
  });

  it("offers only the system voices and skips the catalogue when the system engine is selected", async () => {
    settings.textToSpeechEngine = "system";

    const options = await tts.listVoices("en-US");

    expect(mockVoices).not.toHaveBeenCalled();
    expect(options).toEqual([
      expect.objectContaining({ value: "system:os-voice", engine: "system" }),
    ]);
  });

  it("lists no local voices when the catalogue fails", async () => {
    mockVoices.mockRejectedValue(new Error("offline"));

    await expect(tts.listVoices("en-US")).resolves.toEqual([]);
  });
});
