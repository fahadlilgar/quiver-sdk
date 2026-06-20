// Модель данных Quiver API (standalone-копия, без зависимости от бэка).

export type Source = 'akash' | 'ionet' | 'nosana';

export type GpuClass =
  | 'H200' | 'H100' | 'A100' | 'A10G' | 'A10'
  | 'A6000' | 'A5000' | 'A4000' | 'V100'
  | 'RTX4090' | 'RTX4080' | 'RTX4070' | 'RTX4060Ti' | 'RTX4060'
  | 'RTX3090' | 'RTX3080' | 'RTX3070' | 'RTX3060'
  | 'T4' | 'L40' | 'L4' | 'OTHER';

export type Region = 'US' | 'EU' | 'ASIA' | 'OTHER';

export interface NormalizedOffer {
  id: string;
  source: Source;
  providerId: string;
  gpuClass: GpuClass;
  gpuModelRaw: string;
  availableCount: number;
  vramGb: number;
  region: Region;
  pricePerHourUsd: number;
  priceNative?: { amount: number; token: string };
  reliability: number;
  reputationScore: number;
  ncuMultiplier: number;
  pricePerNcuUsd: number;
  indexedAt: number;
}

export interface RouteRequest {
  gpuClass: GpuClass;
  durationHours: number;
  vramGb?: number;
  region?: Region;
  reliabilityFloor?: number;
  maxPricePerHourUsd?: number;
}

export interface RouteResult {
  offer: NormalizedOffer;
  estimatedTotalUsd: number;
  routedAt: number;
}

export interface IndexFilters {
  source?: Source;
  gpuClass?: GpuClass;
  region?: Region;
}

export interface IndexResponse {
  updatedAt: number;
  count: number;
  offers: NormalizedOffer[];
}

export interface StatsResponse {
  updatedAt: number;
  totalOffers: number;
  bySource: Record<string, number>;
  byClass: Record<string, number>;
  byRegion: Record<string, number>;
  cheapestOffers: NormalizedOffer[];
}

export interface HealthResponse {
  status: string;
  offersCount: number;
  lastUpdated: string | null;
}

// Governance
export type ProposalStatus = 'active' | 'passed' | 'rejected';
export type VoteChoice = 'for' | 'against';

export interface Proposal {
  id: string;
  title: string;
  description: string;
  category: string;
  status: ProposalStatus;
  createdBy: string;
  endDate: number;
  createdAt: number;
  votesFor: number;
  votesAgainst: number;
}

export interface NonceResponse {
  nonce: string;
  message: string;
}

// ── Job lifecycle ──
export type JobPhase =
  | 'queued' | 'dispatching' | 'running' | 'releasing'
  | 'released' | 'failed' | 'refunded';

export interface SubmitJobSpec extends RouteRequest {
  image?: string;   // container image to run on the GPU (default nginx:latest)
  port?: number;    // HTTP port the container exposes
}

export interface SubmitResult {
  jobId: string;       // on-chain job id
  signature: string;   // escrow deposit transaction signature
  offer: NormalizedOffer;
  estimatedTotalUsd: number;
}

export interface JobStatus {
  jobId: string;
  jobAccount: string;
  source?: Source;
  gpuClass?: GpuClass;
  durationHours?: number;
  phase: JobPhase;
  providerLabel: string;
  deploymentId?: string;
  endpointUrl?: string;   // public URL of the running container (proxied via Quiver)
  settleTx?: string;
  amountLamports: string;
  createdAt: number;
  updatedAt: number;
}
