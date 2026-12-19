import { Injectable } from "@nestjs/common";
import { ProvidersConfigService } from "../config/providers-config.service.js";
import { AppError, ConfigError } from "../error/app-error.js";
import type { LlmUsageLedger } from "./llm-usage.ledger.js";

export interface LlmRequest {
  system: string;
  prompt: string;
  maxTokens: number;
  /** What the call is for, recorded in the usage ledger (e.g. "outreach_paragraph"). */
  purpose: string;
}

export interface LlmResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

/** The month's Claude budget (providers.yaml llm_extraction.monthly_budget_usd) is used up. */
export class LlmBudgetExceededError extends AppError {
  constructor(spentUsd: number, budgetUsd: number) {
    super(
      "LLM_BUDGET_EXCEEDED",
      `This month's Claude budget is used up ($${spentUsd.toFixed(2)} of $${budgetUsd.toFixed(2)})`,
      409,
    );
  }
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/**
 * Provider-agnostic LLM client (Anthropic today). Every call is checked against the monthly budget first and
 * recorded in the usage ledger afterwards. Output is untrusted text: callers validate it and keep a fallback.
 */
@Injectable()
export class LlmClient {
  constructor(
    private readonly providers: ProvidersConfigService,
    private readonly ledger: LlmUsageLedger | null = null,
    private readonly fetchImpl: FetchLike = (u, i) => fetch(u, i),
    private readonly now: () => Date = () => new Date(),
  ) {}

  get enabled(): boolean {
    const c = this.providers.config.llm_extraction;
    return c.enabled && !!this.providers.secret(c.api_key_env) && !!this.providers.secret(c.model_env);
  }

  /** Estimated spend this calendar month (UTC) and the budget. */
  async usage(): Promise<{ spentUsd: number; budgetUsd: number }> {
    const budgetUsd = this.providers.config.llm_extraction.monthly_budget_usd;
    return { spentUsd: this.ledger ? await this.ledger.spentSince(monthStart(this.now())) : 0, budgetUsd };
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    const c = this.providers.config.llm_extraction;
    const apiKey = this.providers.secret(c.api_key_env);
    const model = this.providers.secret(c.model_env);
    if (!c.enabled || !apiKey || !model)
      throw new ConfigError(`LLM extraction is not configured (${c.api_key_env}, ${c.model_env})`);
    const { spentUsd, budgetUsd } = await this.usage();
    if (spentUsd >= budgetUsd) throw new LlmBudgetExceededError(spentUsd, budgetUsd);

    const res = await this.fetchImpl(ANTHROPIC_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: [{ role: "user", content: req.prompt }],
      }),
      signal: AbortSignal.timeout(c.timeout_ms),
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
    const inputTokens = data.usage?.input_tokens ?? 0;
    const outputTokens = data.usage?.output_tokens ?? 0;
    const costUsd =
      (inputTokens * c.usd_per_million_input_tokens + outputTokens * c.usd_per_million_output_tokens) /
      1_000_000;
    await this.ledger?.record({ purpose: req.purpose, model, inputTokens, outputTokens, costUsd });
    return { text, inputTokens, outputTokens };
  }
}
