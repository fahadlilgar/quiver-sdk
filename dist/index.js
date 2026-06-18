import { depositOnChain, usdToLamports, randomJobId } from './onchain';
export * from './types';
/** Ошибка ответа API: несёт HTTP-код и тело. */
export class QuiverApiError extends Error {
    constructor(status, message, body) {
        super(message);
        this.status = status;
        this.body = body;
        this.name = 'QuiverApiError';
    }
}
export class QuiverClient {
    constructor(opts) {
        this.baseUrl = opts.baseUrl.replace(/\/$/, '');
        this.token = opts.token;
        this.fetchImpl = opts.fetch ?? globalThis.fetch;
        if (!this.fetchImpl) {
            throw new Error('fetch недоступен — передайте opts.fetch (Node < 18)');
        }
    }
    /** Установить/сменить JWT (после login). */
    setToken(token) {
        this.token = token;
    }
    async req(path, init) {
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
            const msg = data?.error ?? res.statusText;
            throw new QuiverApiError(res.status, msg, data);
        }
        return data;
    }
    qs(params) {
        const entries = Object.entries(params).filter(([, v]) => v != null && v !== '');
        if (entries.length === 0)
            return '';
        const sp = new URLSearchParams(entries);
        return `?${sp.toString()}`;
    }
    // ── Прайс-индекс и роутинг ──
    /** Текущий нормализованный индекс цен (с опциональными фильтрами). */
    index(filters = {}) {
        return this.req(`/index${this.qs(filters)}`);
    }
    /** Агрегированная статистика индекса. */
    stats() {
        return this.req('/stats');
    }
    /** Лучший одиночный маршрут под запрос (квота, не запуск job'а). */
    route(req) {
        return this.req('/route', { method: 'POST', body: JSON.stringify(req) });
    }
    /** Топ-N маршрутов (альтернативы для UI). */
    routeTop(req, limit = 5) {
        return this.req('/route/top', { method: 'POST', body: JSON.stringify({ ...req, limit }) });
    }
    // ── Авторизация (вход по подписи кошелька) ──
    /** Запросить nonce + текст сообщения для подписи. */
    getNonce(wallet) {
        return this.req('/auth/nonce', {
            method: 'POST', body: JSON.stringify({ wallet }),
        });
    }
    /**
     * Обменять base58-подпись на JWT. signatureBase58 — это bs58.encode(signature),
     * где signature получена кошельком при подписи message из getNonce().
     * При успехе сохраняет токен в клиенте.
     */
    async login(wallet, signatureBase58) {
        const { token } = await this.req('/auth/login', {
            method: 'POST', body: JSON.stringify({ wallet, signature: signatureBase58 }),
        });
        this.token = token;
        return token;
    }
    /** Текущий пользователь по JWT. */
    me() {
        return this.req('/auth/me');
    }
    // ── Governance (snapshot voting, MVP) ──
    listProposals(status) {
        return this.req(`/governance/proposals${this.qs({ status })}`);
    }
    getProposal(id) {
        return this.req(`/governance/proposals/${encodeURIComponent(id)}`);
    }
    /** Создать proposal (требует login). */
    createProposal(input) {
        return this.req('/governance/proposals', { method: 'POST', body: JSON.stringify(input) });
    }
    /** Проголосовать (требует login). */
    vote(proposalId, choice) {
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
    async submit(spec, signer, opts = {}) {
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
    status(jobId) {
        return this.req(`/jobs/by-id/${encodeURIComponent(jobId)}`);
    }
    /** Build the public Quiver endpoint URL for a job (proxied to the GPU container). */
    endpoint(jobId) {
        return `${this.baseUrl}/gpu/${encodeURIComponent(jobId)}/`;
    }
}
export default QuiverClient;
