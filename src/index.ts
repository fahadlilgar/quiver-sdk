import type {
  RouteRequest, RouteResult, IndexFilters, IndexResponse, StatsResponse,
  Proposal, ProposalStatus, VoteChoice, NonceResponse,
  SubmitJobSpec, SubmitResult, JobStatus,
} from './types';
import type { Keypair, Commitment } from '@solana/web3.js';
import { depositOnChain, usdToLamports, randomJobId } from './onchain';

export * from './types';

export interface QuiverClientOptions {
  /** Базовый URL бэка, напр. "http://localhost:3001" */
  baseUrl: string;
  /** JWT после логина (можно задать позже через setToken) */
  token?: string;
  /** Кастомный fetch (для Node < 18 или тестов). По умолчанию глобальный fetch. */
  fetch?: typeof fetch;
}

/** Ошибка ответа API: несёт HTTP-код и тело. */
export class QuiverApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
    this.name = 'QuiverApiError';
  }
}

export class QuiverClient {
  private baseUrl: string;
  private token?: string;
  private fetchImpl: typeof fetch;

  constructor(opts: QuiverClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, '');
    this.token = opts.token;
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
    if (!this.fetchImpl) {
      throw new Error('fetch недоступен — передайте opts.fetch (Node < 18)');
    }
  }

  /** Установить/сменить JWT (после login). */
  setToken(token: string | undefined): void {
    this.token = token;
  }

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchImpl(this.baseUrl + path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        ...(init?.headers ?? {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data as any)?.error ?? res.statusText;
      throw new QuiverApiError(res.status, msg, data);
    }
    return data as T;
  }

  private qs(params: Record<string, string | undefined>): string {
    const entries = Object.entries(params).filter(([, v]) => v != null && v !== '');
    if (entries.length === 0) return '';
    const sp = new URLSearchParams(entries as [string, string][]);
    return `?${sp.toString()}`;
  }

  // ── Прайс-индекс и роутинг ──

  /** Текущий нормализованный индекс цен (с опциональными фильтрами). */
  index(filters: IndexFilters = {}): Promise<IndexResponse> {
    return this.req<IndexResponse>(`/index${this.qs(filters as Record<string, string>)}`);
  }

  /** Агрегированная статистика индекса. */
  stats(): Promise<StatsResponse> {
    return this.req<StatsResponse>('/stats');
  }

  /** Лучший одиночный маршрут под запрос (квота, не запуск job'а). */
  route(req: RouteRequest): Promise<RouteResult> {
    return this.req<RouteResult>('/route', { method: 'POST', body: JSON.stringify(req) });
  }

  /** Топ-N маршрутов (альтернативы для UI). */
  routeTop(req: RouteRequest, limit = 5): Promise<{ count: number; results: RouteResult[] }> {
    return this.req('/route/top', { method: 'POST', body: JSON.stringify({ ...req, limit }) });
  }

  /**
   * Compare every candidate route for a spec and quantify how much the best
   * path saves vs. the most expensive option — the core "best-path routing"
   * value of Quiver, in a single call. Results are sorted cheapest-first.
   */
  async compareProviders(req: RouteRequest, limit = 5): Promise<{
    best: RouteResult;
    alternatives: RouteResult[];
    cheapestUsd: number;
    mostExpensiveUsd: number;
    savingsUsd: number;
    savingsPct: number;
  }> {
    if (!req?.gpuClass || !(req.durationHours > 0)) {
      throw new QuiverApiError(0, 'compareProviders: gpuClass and durationHours (> 0) are required');
    }
    const { results } = await this.routeTop(req, limit);
    if (!results.length) {
      throw new QuiverApiError(404, 'No routes found for the given spec');
    }
    const sorted = [...results].sort((a, b) => a.estimatedTotalUsd - b.estimatedTotalUsd);
    const cheapestUsd = sorted[0].estimatedTotalUsd;
    const mostExpensiveUsd = sorted[sorted.length - 1].estimatedTotalUsd;
    const savingsUsd = Number((mostExpensiveUsd - cheapestUsd).toFixed(6));
    const savingsPct = mostExpensiveUsd > 0
      ? Number((((mostExpensiveUsd - cheapestUsd) / mostExpensiveUsd) * 100).toFixed(2))
      : 0;
    return {
      best: sorted[0],
      alternatives: sorted.slice(1),
      cheapestUsd,
      mostExpensiveUsd,
      savingsUsd,
      savingsPct,
    };
  }

  // ── Авторизация (вход по подписи кошелька) ──

  /** Запросить nonce + текст сообщения для подписи. */
  getNonce(wallet: string): Promise<NonceResponse> {
    return this.req<NonceResponse>('/auth/nonce', {
      method: 'POST', body: JSON.stringify({ wallet }),
    });
  }

  /**
   * Обменять base58-подпись на JWT. signatureBase58 — это bs58.encode(signature),
   * где signature получена кошельком при подписи message из getNonce().
   * При успехе сохраняет токен в клиенте.
   */
  async login(wallet: string, signatureBase58: string): Promise<string> {
    const { token } = await this.req<{ token: string }>('/auth/login', {
      method: 'POST', body: JSON.stringify({ wallet, signature: signatureBase58 }),
    });
    this.token = token;
    return token;
  }

  /** Текущий пользователь по JWT. */
  me(): Promise<{ wallet: string }> {
    return this.req('/auth/me');
  }

  // ── Governance (snapshot voting, MVP) ──

  listProposals(status?: ProposalStatus): Promise<{ count: number; proposals: Proposal[] }> {
    return this.req(`/governance/proposals${this.qs({ status })}`);
  }

  getProposal(id: string): Promise<Proposal> {
    return this.req(`/governance/proposals/${encodeURIComponent(id)}`);
  }

  /** Создать proposal (требует login). */
  createProposal(input: {
    title: string; description: string; category?: string; durationDays?: number;
  }): Promise<Proposal> {
    return this.req('/governance/proposals', { method: 'POST', body: JSON.stringify(input) });
  }

  /** Проголосовать (требует login). */
  vote(proposalId: string, choice: VoteChoice): Promise<Proposal> {
    return this.req(`/governance/proposals/${encodeURIComponent(proposalId)}/vote`, {
      method: 'POST', body: JSON.stringify({ choice }),
    });
  }

  // ── Job lifecycle ──

  /**
   * Route + escrow + dispatch a job in one call.
   * 1) picks the best provider for the spec (route)
   * 2) signs & sends the on-chain escrow deposit with `signer`
   * 3) registers job metadata (image/port/source) with the keeper
   * Returns the on-chain jobId — poll it with status().
   *
   * @param spec   job spec (+ optional container image/port)
   * @param signer a Solana Keypair funded with SOL (devnet)
   * @param opts   rpcUrl / commitment / programId / provider overrides
   */
  async submit(
    spec: SubmitJobSpec,
    signer: Keypair,
    opts: { rpcUrl?: string; commitment?: Commitment; programId?: string; provider?: string } = {},
  ): Promise<SubmitResult> {
    const route = await this.route(spec);
    const jobId = randomJobId();
    const signature = await depositOnChain({
      ...opts,
      signer,
      jobId,
      lamports: usdToLamports(route.estimatedTotalUsd),
    });
    await this.req('/jobs/meta', {
      method: 'POST',
      body: JSON.stringify({
        jobId: jobId.toString(),
        gpuClass: spec.gpuClass,
        durationHours: spec.durationHours,
        source: route.offer.source,
        image: spec.image,
        port: spec.port,
      }),
    });
    return { jobId: jobId.toString(), signature, offer: route.offer, estimatedTotalUsd: route.estimatedTotalUsd };
  }

  /** Poll a job's status by its on-chain jobId. */
  status(jobId: string): Promise<JobStatus> {
    return this.req<JobStatus>(`/jobs/by-id/${encodeURIComponent(jobId)}`);
  }

  /** Build the public Quiver endpoint URL for a job (proxied to the GPU container). */
  endpoint(jobId: string): string {
    return `${this.baseUrl}/gpu/${encodeURIComponent(jobId)}/`;
  }

  // ── OpenAI-compatible inference ──

  /**
   * OpenAI-compatible base URL for a job's inference container, proxied through
   * Quiver. Point any OpenAI client / agent (Hermes, etc.) at this — chat
   * completions, streaming, tool/function calling and model discovery all work.
   */
  inferenceUrl(jobId: string): string {
    return `${this.baseUrl}/gpu/${encodeURIComponent(jobId)}/v1`;
  }

  /**
   * Ready-to-use OpenAI config for a job — drop straight into the OpenAI SDK or
   * any agent framework: only `baseURL` + `apiKey` change, nothing else.
   *
   *   const openai = new OpenAI(quiver.openaiConfig(jobId));
   */
  openaiConfig(jobId: string, apiKey = "quiver"): { baseURL: string; apiKey: string } {
    return { baseURL: this.inferenceUrl(jobId), apiKey };
  }
}

export default QuiverClient;
