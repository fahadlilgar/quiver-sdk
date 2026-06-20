import type {
  RouteRequest, RouteResult, IndexFilters, IndexResponse, StatsResponse,
  Proposal, ProposalStatus, VoteChoice, NonceResponse,
  SubmitJobSpec, SubmitResult, JobStatus, HealthResponse,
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

  /**
   * Validate a route/job spec locally and fail fast with a clear error before
   * hitting the network — catches the most common mistakes (missing gpuClass,
   * non-positive duration, out-of-range reliability or port).
   */
  private validateSpec(spec: RouteRequest | SubmitJobSpec): void {
    if (!spec || typeof spec !== 'object') {
      throw new QuiverApiError(0, 'spec is required');
    }
    if (!spec.gpuClass || typeof spec.gpuClass !== 'string') {
      throw new QuiverApiError(0, 'spec.gpuClass is required (e.g. "H100")');
    }
    if (typeof spec.durationHours !== 'number' || !(spec.durationHours > 0)) {
      throw new QuiverApiError(0, 'spec.durationHours must be a number greater than 0');
    }
    if (spec.reliabilityFloor != null && (spec.reliabilityFloor < 0 || spec.reliabilityFloor > 1)) {
      throw new QuiverApiError(0, 'spec.reliabilityFloor must be between 0 and 1');
    }
    const port = (spec as SubmitJobSpec).port;
    if (port != null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
      throw new QuiverApiError(0, 'spec.port must be an integer between 1 and 65535');
    }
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
    this.validateSpec(req);
    return this.req<RouteResult>('/route', { method: 'POST', body: JSON.stringify(req) });
  }

  /** Топ-N маршрутов (альтернативы для UI). */
  routeTop(req: RouteRequest, limit = 5): Promise<{ count: number; results: RouteResult[] }> {
    this.validateSpec(req);
    return this.req('/route/top', { method: 'POST', body: JSON.stringify({ ...req, limit }) });
  }

  // ── Health & cost estimation ──

  /** Liveness/health of the Quiver backend (offer count + last index update). */
  health(): Promise<HealthResponse> {
    return this.req<HealthResponse>('/health');
  }

  /**
   * Estimate a job's cost WITHOUT escrowing anything on-chain. Routes the spec
   * to the best provider and returns a clean cost breakdown — handy for showing
   * a price preview before the user commits funds.
   */
  async estimateCost(spec: RouteRequest): Promise<{
    provider: string;
    gpuClass: string;
    region: string;
    pricePerHourUsd: number;
    durationHours: number;
    estimatedTotalUsd: number;
  }> {
    const { offer, estimatedTotalUsd } = await this.route(spec);
    return {
      provider: offer.source,
      gpuClass: offer.gpuClass,
      region: offer.region,
      pricePerHourUsd: offer.pricePerHourUsd,
      durationHours: spec.durationHours,
      estimatedTotalUsd,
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
}

export default QuiverClient;
