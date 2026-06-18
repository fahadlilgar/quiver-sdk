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
  /** Таймаут одного запроса в мс (по умолчанию 30000). */
  timeoutMs?: number;
  /** Сколько раз повторять идемпотентные (GET) запросы при сбоях сети / 429 / 5xx (по умолчанию 2). */
  retries?: number;
}

/** Ошибка ответа API: несёт HTTP-код и тело. status=0 — сетевой сбой/таймаут. */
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
  private timeoutMs: number;
  private retries: number;

  constructor(opts: QuiverClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, '');
    this.token = opts.token;
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.retries = Math.max(0, opts.retries ?? 2);
    if (!this.fetchImpl) {
      throw new Error('fetch недоступен — передайте opts.fetch (Node < 18)');
    }
  }

  /** Установить/сменить JWT (после login). */
  setToken(token: string | undefined): void {
    this.token = token;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  /** Экспоненциальный backoff с джиттером (200ms, 400ms, ... ≤ 2s). */
  private backoff(attempt: number): Promise<void> {
    const ms = Math.min(2_000, 200 * 2 ** attempt) + Math.floor(Math.random() * 100);
    return this.delay(ms);
  }

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const method = (init?.method ?? 'GET').toUpperCase();
    // Авто-ретраи только для идемпотентных чтений (GET), чтобы не задвоить запись.
    const maxAttempts = method === 'GET' ? this.retries + 1 : 1;
    let lastErr: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const res = await this.fetchImpl(this.baseUrl + path, {
          ...init,
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
            ...(init?.headers ?? {}),
          },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const transient = res.status === 429 || res.status >= 500;
          if (transient && attempt < maxAttempts - 1) {
            lastErr = new QuiverApiError(res.status, (data as any)?.error ?? res.statusText, data);
            await this.backoff(attempt);
            continue;
          }
          throw new QuiverApiError(res.status, (data as any)?.error ?? res.statusText, data);
        }
        return data as T;
      } catch (err) {
        if (err instanceof QuiverApiError) throw err;
        // Сетевой сбой или таймаут (AbortError) — повторяем, если попытки остались.
        const isAbort = (err as { name?: string })?.name === 'AbortError';
        lastErr = isAbort
          ? new QuiverApiError(0, `Запрос превысил таймаут ${this.timeoutMs}ms`, undefined)
          : new QuiverApiError(0, (err as Error)?.message ?? 'network error', undefined);
        if (attempt < maxAttempts - 1) {
          await this.backoff(attempt);
          continue;
        }
        throw lastErr;
      } finally {
        clearTimeout(timer);
      }
    }
    // недостижимо, но для типов:
    throw lastErr ?? new QuiverApiError(0, 'request failed');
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
}

export default QuiverClient;
