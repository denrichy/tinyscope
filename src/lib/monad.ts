/**
 * Zero-dependency Monad RPC + Multicall3 reader for Tiny Exchange public solvency state.
 * Reads CollateralVault USDC balance, TinyExchange paused() state,
 * and per-market locked collateral (OI) in 1 atomic RPC batch.
 */

export const MONAD_RPC_URL = "https://rpc.monad.xyz";
export const MONAD_CHAIN_ID = 143;

export const CONTRACTS = {
  MULTICALL3: "0xcA11bde05977b3631167028862bE2a173976CA11",
  EXCHANGE: "0x77777777777777332DE776De0D510de0706F6aA3",
  VAULT: "0x41201b6ec8cccf0cf372f3f652bf66b01e991e5d",
  REGISTRY: "0xf1f6c88f91afdc1d44c0b438cb259b81c4bee5bb",
  USDC: "0x754704bc059f8c67012fed69bc8a327a5aafb603",
} as const;

const SEL = {
  AGGREGATE3: "82ad56cb", // aggregate3((address,bool,bytes)[])
  BALANCE_OF: "70a08231", // balanceOf(address)
  GET_LOCKED: "0457077f", // getLockedCollateral(bytes32)
  PAUSED: "5c975abb", // paused()
} as const;

interface Call3 {
  target: string;
  allowFailure: boolean;
  callData: string; // hex without 0x
}

function pad32Hex(hexNoPrefix: string): string {
  return hexNoPrefix.toLowerCase().padStart(64, "0");
}

function padUint(n: number | bigint): string {
  return BigInt(n).toString(16).padStart(64, "0");
}

function padAddress(addr: string): string {
  return pad32Hex(addr.replace(/^0x/i, ""));
}

function padBytes32(b32: string): string {
  return pad32Hex(b32.replace(/^0x/i, ""));
}

function encodeAggregate3(calls: Call3[]): string {
  const n = calls.length;
  const encodedTuples: string[] = [];

  for (const c of calls) {
    const dataHex = c.callData.replace(/^0x/i, "");
    const byteLen = dataHex.length / 2;
    const paddedData =
      byteLen === 0 ? "" : dataHex.padEnd(Math.ceil(byteLen / 32) * 64, "0");
    const tuple =
      padAddress(c.target) +
      padUint(c.allowFailure ? 1 : 0) +
      padUint(96) +
      padUint(byteLen) +
      paddedData;
    encodedTuples.push(tuple);
  }

  let cursorBytes = n * 32;
  const offsets: string[] = [];
  for (const t of encodedTuples) {
    offsets.push(padUint(cursorBytes));
    cursorBytes += t.length / 2;
  }

  return "0x" + SEL.AGGREGATE3 + padUint(32) + padUint(n) + offsets.join("") + encodedTuples.join("");
}

interface Aggregate3Result {
  success: boolean;
  returnData: string; // hex without 0x
}

function decodeAggregate3(hexResult: string): Aggregate3Result[] {
  const raw = hexResult.replace(/^0x/i, "");
  if (raw.length < 128) return [];

  const readUint = (byteOffset: number): number =>
    Number(BigInt("0x" + raw.slice(byteOffset * 2, byteOffset * 2 + 64)));

  const arrayOffset = readUint(0);
  const length = readUint(arrayOffset);
  const offsetsBase = arrayOffset + 32;

  const out: Aggregate3Result[] = [];
  for (let i = 0; i < length; i++) {
    const relTupleOffset = readUint(offsetsBase + i * 32);
    const tupleStart = offsetsBase + relTupleOffset;
    const success = readUint(tupleStart) === 1;
    const relBytesOffset = readUint(tupleStart + 32);
    const bytesStart = tupleStart + relBytesOffset;
    const byteLen = readUint(bytesStart);
    const dataHex = raw.slice((bytesStart + 32) * 2, (bytesStart + 32 + byteLen) * 2);
    out.push({ success, returnData: dataHex });
  }
  return out;
}

function parseUint256(hexNoPrefix: string): bigint {
  if (!hexNoPrefix || hexNoPrefix.length === 0) return 0n;
  return BigInt("0x" + hexNoPrefix.slice(0, 64));
}

async function rpcBatch(
  requests: Array<{ method: string; params: unknown[] }>,
): Promise<Array<{ result?: string; error?: unknown }>> {
  const payload = requests.map((r, idx) => ({
    jsonrpc: "2.0",
    id: idx,
    method: r.method,
    params: r.params,
  }));

  const res = await fetch(MONAD_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "TinyScope/1.0" },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Monad RPC HTTP ${res.status}`);
  }
  const data = (await res.json()) as Array<{ id: number; result?: string; error?: unknown }>;
  data.sort((a, b) => a.id - b.id);
  return data;
}

export interface OnChainBatchRead {
  blockNumber: number;
  paused: boolean;
  vaultUsdcUsd: number;
  lockedByMarketId: Map<string, number>;
}

/**
 * Fetches CollateralVault solvency + per-market locked OI in 1 atomic Monad RPC batch.
 */
export async function fetchMonadOnChainState(marketIds: string[]): Promise<OnChainBatchRead> {
  const metaCalls: Call3[] = [
    { target: CONTRACTS.EXCHANGE, allowFailure: true, callData: SEL.PAUSED },
    {
      target: CONTRACTS.USDC,
      allowFailure: true,
      callData: SEL.BALANCE_OF + padAddress(CONTRACTS.VAULT),
    },
  ];

  const chunkSize = 140;
  const chunks: Call3[][] = [];
  const marketCalls: Call3[] = marketIds.map((mid) => ({
    target: CONTRACTS.VAULT,
    allowFailure: true,
    callData: SEL.GET_LOCKED + padBytes32(mid),
  }));

  chunks.push([...metaCalls, ...marketCalls.slice(0, chunkSize)]);
  for (let i = chunkSize; i < marketCalls.length; i += chunkSize) {
    chunks.push(marketCalls.slice(i, i + chunkSize));
  }

  const batchReq: Array<{ method: string; params: unknown[] }> = [
    { method: "eth_blockNumber", params: [] },
    ...chunks.map((chunk) => ({
      method: "eth_call",
      params: [{ to: CONTRACTS.MULTICALL3, data: encodeAggregate3(chunk) }, "latest"],
    })),
  ];

  const batchRes = await rpcBatch(batchReq);
  const blockNumber = batchRes[0]?.result ? Number(BigInt(batchRes[0].result)) : 0;

  const decoded: Aggregate3Result[] = [];
  for (let i = 1; i < batchRes.length; i++) {
    const r = batchRes[i]?.result;
    if (r) decoded.push(...decodeAggregate3(r));
  }

  const paused = decoded[0]?.success ? parseUint256(decoded[0].returnData) !== 0n : false;
  const vaultUsdcUsd = decoded[1]?.success ? Number(parseUint256(decoded[1].returnData)) / 1e6 : 0;

  const lockedByMarketId = new Map<string, number>();
  for (let i = 0; i < marketIds.length; i++) {
    const item = decoded[metaCalls.length + i];
    const usd = item?.success ? Number(parseUint256(item.returnData)) / 1e6 : 0;
    lockedByMarketId.set(marketIds[i].toLowerCase(), usd);
  }

  return {
    blockNumber,
    paused,
    vaultUsdcUsd,
    lockedByMarketId,
  };
}
