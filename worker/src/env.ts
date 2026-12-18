export interface PrepareMsg { reviewId: string }
export interface CheckMsg { correctionId: string }

export interface Env {
  ASSETS: Fetcher;
  FILES: KVNamespace;
  HYPERDRIVE: Hyperdrive;
  PREPARE_Q: Queue<PrepareMsg>;
  CHECKS_Q: Queue<CheckMsg>;
  GEMINI_API_KEY: string;
  GEMINI_MODEL: string;
  DAILY_REVIEWS: string;
}
