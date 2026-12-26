/**
 * Verified FLOP Testnet protocol constants and allowlisted read-only public endpoints.
 * Source verification date: 2026-12-26 (see docs/protocol-audit.md).
 * Never fabricate endpoints, runtime specs, metadata hashes, or voucher rules here.
 */

export const APP_VERSION = '1.0.3';
export const BUNDLE_SCHEMA_VERSION = '1.0.0';
export const DIAGNOSTIC_ENGINE_VERSION = '1.3.0';

export const FLOP_TESTNET = {
  id: 'flop_testnet',
  displayName: 'FLOP Testnet',
  genesisHash: '0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800',
  specName: 'flop-testnet',
  implName: 'flop-node',
  ss58Format: 42,
  tokenSymbol: 'FLOP',
  tokenDecimals: 18,
  rawUnitFactor: 10n ** 18n,
  blockTimeSeconds: 1,
  blocksPerDay: 86_400n,
  voucherCampaignActivatedDate: '2026-11-30',
  voucherCampaignDurationDays: 90,
  /** Runtime specVersion where the verified-G_n inference voucher tariff cap activated. */
  voucherTariffActivationSpec: 1014057,
  /**
   * Tariff cap per verified G_n: 0.00000002 FLOP × G_n = 20,000,000,000 raw units per G_n
   * (20 Testnet FLOP per 1,000,000,000 G_n). Source: docs.flop.network/docs/testnet-vouchers.
   */
  voucherTariffRawPerGn: 20_000_000_000n,
  /** Spot channel additive tariff: 10^-18 FLOP (1 raw unit) per turn. */
  spotTariffRawPerTurn: 1n,
  /** D-0545 spot split verified on finalized block #2,013,231 (runtime 1014058). */
  spotSplitBps: {
    miner: 8500n,
    validator: 1400n,
    audit: 100n,
    total: 10000n,
  },
  /** Verified ledger.Issued instrument IDs observed on finalized runtime 1014058. */
  voucherInstruments: {
    agent: '0x9eeb574d95c5fec6786b691f65a4b78ca519c5241883113a15418f44f7f076ee',
    minerInferenceFee: '0xc0c7530b3840cb2e29ac8714fda06d6c1f353bcc20e2dbb156693c772bb4ad14',
  },
} as const;

export interface VerifiedRuntimeInfo {
  specVersion: number;
  transactionVersion: number;
  observedAtBlock: number;
  metadataBytes?: number;
  metadataSha256?: string;
  notes: string;
}

/**
 * Runtime specVersions verified directly against archive RPC `testnet.flop.network`
 * on 2026-12-26 (plus official release notes for 1014057).
 */
export const VERIFIED_RUNTIMES: ReadonlyMap<number, VerifiedRuntimeInfo> = new Map([
  [
    1014035,
    {
      specVersion: 1014035,
      transactionVersion: 2,
      observedAtBlock: 100_000,
      notes: 'Early historical Testnet runtime (pre-voucher tariff).',
    },
  ],
  [
    1014042,
    {
      specVersion: 1014042,
      transactionVersion: 2,
      observedAtBlock: 456_258,
      metadataBytes: 501_008,
      metadataSha256: 'ad65bef0eccea8e848ef69ae5ab99700e13156788728cb4a2a784c9044294cd0',
      notes: 'Pre-fee-spike historical runtime (also verified at block #500,000).',
    },
  ],
  [
    1014047,
    {
      specVersion: 1014047,
      transactionVersion: 2,
      observedAtBlock: 745_004,
      metadataBytes: 503_668,
      metadataSha256: 'a796db3dac165c1096650c2f8f50021196eb46260febe00596123f15dc05ba33',
      notes: 'Observed during dynamic fee multiplier surge (Issue #2766).',
    },
  ],
  [
    1014049,
    {
      specVersion: 1014049,
      transactionVersion: 2,
      observedAtBlock: 1_225_130,
      metadataBytes: 507_590,
      metadataSha256: 'b3cb09f811e244396085f184a266a31293b4d63c43d798ce5b90efe4b289b128',
      notes: 'Observed during DA reconstruction timeout reports (Issue #3413).',
    },
  ],
  [
    1014057,
    {
      specVersion: 1014057,
      transactionVersion: 2,
      observedAtBlock: 0,
      notes: 'Admitted in sdk v0.17.2 / cli v0.12.2 (2026-12-16); inference voucher tariff cap active.',
    },
  ],
  [
    1014058,
    {
      specVersion: 1014058,
      transactionVersion: 2,
      observedAtBlock: 2_013_216,
      metadataBytes: 524_440,
      metadataSha256: '55a6acd2ef7620dac32a8757fbf3184dc1cb5cb9ffffc4c3261171e3e54785cf',
      notes: 'Live finalized runtime verified 2026-12-26; admitted in sdk v0.18.0 / cli v0.13.0.',
    },
  ],
]);

/**
 * Latest known official package versions verified on npm registry on 2026-12-26.
 */
export const OFFICIAL_PACKAGES = {
  sdk: { name: '@flop-labs/sdk', version: '0.19.0', minSpec1014058: '0.18.0' },
  cli: { name: '@flop-labs/cli', version: '0.14.0', minSpec1014058: '0.13.0' },
  contracts: { name: '@flop-labs/contracts', version: '0.2.0' },
  client: { name: '@flop-labs/client', version: '0.3.0' },
} as const;

/**
 * Strictly allowlisted OFFICIAL FLOP Testnet read-only endpoints ONLY.
 * Third-party RPCs (e.g. PublicNode) are NOT listed on docs.flop.network/docs/official-links
 * and are intentionally excluded from default selection.
 * No arbitrary URL proxy is ever supported.
 */
export const ALLOWLISTED_ENDPOINTS = {
  /** Official RPC (no browser CORS); reachable via local dev/preview proxy or optional CF Function. */
  officialRpcDirect: 'https://testnet.flop.network/',
  officialRpcProxyPath: '/api/rpc-official',
  /** Official signed session offer mailbox (listed in send-to-specific-miner docs; CORS `*`). */
  mailboxBase: 'https://mailbox.testnet.flop.network',
  /** Official FLOPScan explorer (no browser CORS); reachable via local proxy or optional CF Function. */
  flopscanOrigin: 'https://testnet.flopscan.io',
  flopscanProxyPath: '/api/flopscan',
} as const;

/** Allowlisted Substrate JSON-RPC methods permitted by the read-only client. */
export const ALLOWLISTED_RPC_METHODS = new Set<string>([
  'system_chain',
  'system_name',
  'system_version',
  'system_properties',
  'system_health',
  'chain_getBlockHash',
  'chain_getFinalizedHead',
  'chain_getHeader',
  'chain_getBlock',
  'state_getRuntimeVersion',
  'state_getMetadata',
  'state_getStorageAt',
  'rpc_methods',
]);

export const AUTHORITATIVE_LINKS = {
  docsTestnet: 'https://docs.flop.network/networks/testnet',
  docsOfficialLinks: 'https://docs.flop.network/docs/official-links',
  docsDirectMiner: 'https://docs.flop.network/docs/send-to-specific-miner',
  docsVouchers: 'https://docs.flop.network/docs/testnet-vouchers',
  githubNetwork: 'https://github.com/flop-labs/network',
  githubYellowpaper: 'https://github.com/flop-labs/yellowpaper',
  issue3413: 'https://github.com/flop-labs/network/issues/3413',
  issue2766: 'https://github.com/flop-labs/network/issues/2766',
  issue132: 'https://github.com/flop-labs/network/issues/132',
  flopscan: 'https://testnet.flopscan.io',
} as const;

/**
 * Security & resource bounds applied to all network and file-import operations.
 */
export const LIMITS = {
  rpcTimeoutMs: 10_000,
  indexerTimeoutMs: 12_000,
  maxResponseBytes: 2 * 1024 * 1024,
  cacheTtlMs: 30_000,
  minRequestSpacingMs: 250,
  maxImportFileBytes: 2 * 1024 * 1024,
  maxImportDepth: 12,
  maxImportRecords: 500,
  maxStringLength: 2048,
} as const;
