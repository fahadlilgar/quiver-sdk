import type { RouteRequest, RouteResult, IndexFilters, IndexResponse, StatsResponse, Proposal, ProposalStatus, VoteChoice, NonceResponse, SubmitJobSpec, SubmitResult, JobStatus } from './types';
import type { Keypair, Commitment } from '@solana/web3.js';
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
export declare class QuiverApiError extends Error {
    status: number;
    body?: unknown | undefined;
    constructor(status: number, message: string, body?: unknown | undefined);
}
export declare class QuiverClient {
    private baseUrl;
    private token?;
    private fetchImpl;
    constructor(opts: QuiverClientOptions);
    /** Установить/сменить JWT (после login). */
    setToken(token: string | undefined): void;
    private req;
    private qs;
    /** Текущий нормализованный индекс цен (с опциональными фильтрами). */
    index(filters?: IndexFilters): Promise<IndexResponse>;
    /** Агрегированная статистика индекса. */
    stats(): Promise<StatsResponse>;
    /** Лучший одиночный маршрут под запрос (квота, не запуск job'а). */
    route(req: RouteRequest): Promise<RouteResult>;
    /** Топ-N маршрутов (альтернативы для UI). */
    routeTop(req: RouteRequest, limit?: number): Promise<{
        count: number;
        results: RouteResult[];
    }>;
    /** Запросить nonce + текст сообщения для подписи. */
    getNonce(wallet: string): Promise<NonceResponse>;
    /**
     * Обменять base58-подпись на JWT. signatureBase58 — это bs58.encode(signature),
     * где signature получена кошельком при подписи message из getNonce().
     * При успехе сохраняет токен в клиенте.
     */
    login(wallet: string, signatureBase58: string): Promise<string>;
    /** Текущий пользователь по JWT. */
    me(): Promise<{
        wallet: string;
    }>;
    listProposals(status?: ProposalStatus): Promise<{
        count: number;
        proposals: Proposal[];
    }>;
    getProposal(id: string): Promise<Proposal>;
    /** Создать proposal (требует login). */
    createProposal(input: {
        title: string;
        description: string;
        category?: string;
        durationDays?: number;
    }): Promise<Proposal>;
    /** Проголосовать (требует login). */
    vote(proposalId: string, choice: VoteChoice): Promise<Proposal>;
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
    submit(spec: SubmitJobSpec, signer: Keypair, opts?: {
        rpcUrl?: string;
        commitment?: Commitment;
        programId?: string;
        provider?: string;
    }): Promise<SubmitResult>;
    /** Poll a job's status by its on-chain jobId. */
    status(jobId: string): Promise<JobStatus>;
    /** Build the public Quiver endpoint URL for a job (proxied to the GPU container). */
    endpoint(jobId: string): string;
}
export default QuiverClient;
