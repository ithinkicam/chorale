export {
  AloudSettings,
  ReadAloudButton,
  type AloudSettingsProps,
  type ReadAloudButtonProps,
} from "./aloud-controls";
export {
  ALOUD_RATES,
  ALOUD_STORAGE_KEY,
  readAloudPreferences,
  useAloudPreferences,
  writeAloudPreferences,
  type AloudPreferences,
} from "./preferences";
export {
  createSpeechReader,
  localVoicesFor,
  type SpeechReader,
  type SpeechReaderOptions,
  type SpeechStartOptions,
  type SpeechSynthesisLike,
  type SpeechUtteranceLike,
  type SpeechVoiceLike,
} from "./speech";
export {
  buildSpokenQueue,
  spokenPartsFromMarkdown,
  type SpokenQueueOptions,
} from "./spoken";
export {
  ALOUD_SAMPLE_ID,
  ALOUD_SAMPLE_TEXT,
  useReadAloud,
  type ReadAloudState,
  type UseReadAloudOptions,
} from "./use-read-aloud";
