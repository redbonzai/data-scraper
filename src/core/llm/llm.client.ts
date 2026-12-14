import { Injectable } from "@nestjs/common";
import { ProvidersConfigService } from "../config/providers-config.service.js";
import { ConfigError } from "../error/app-error.js";

export interface LlmRequest {
  system: string;
  prompt: string;
  maxTokens: number;
}

export interface LlmResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

/** Provider-agnostic LLM client (Anthropic today). Used by the extraction context from Phase 4. */
@Injectable()
export class LlmClient {
  constructor(
    private readonly providers: ProvidersConfigService,
    private readonly fetchImpl: FetchLike = (u, i) => fetch(u, i),
  ) {}

  get enabled(): boolean {
    const c = this.providers.config.llm_extraction;
    return c.enabled && !!this.providers.secret(c.api_key_env) && !!this.providers.secret(c.model_env);
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    const c = this.providers.config.llm_extraction;
    const apiKey = this.providers.secret(c.api_key_env);
    const model = this.providers.secret(c.model_env);
    if (!c.enabled || !apiKey || !model)
      throw new ConfigError(`LLM extraction is not configured (${c.api_key_env}, ${c.model_env})`);
    const res = await this.fetchImpl(ANTHROPIC_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: [{ role: "user", content: req.prompt }],
      }),
    });
    if (!res.ok) throw new Error(`LLM request failed with HTTP ${res.status}`);
    const data = (await res.json()) as {
      content?: { type: string; text?: string }[];
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = (data.content ?? [])
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join("");
    return { text, inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0 };
  }
}
