'use strict';

const crypto = require('node:crypto');

const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const DEFAULT_RPC_URL = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Encode(buffer) {
  const bytes = Buffer.from(buffer);
  if (bytes.length === 0) return '';
  let digits = [0];
  for (let i = 0; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = '';
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out += '1';
  for (let i = digits.length - 1; i >= 0; i--) out += BASE58_ALPHABET[digits[i]];
  return out;
}

function base58Decode(str) {
  const s = String(str || '').trim();
  if (s.length === 0) return Buffer.alloc(0);
  const bytes = [0];
  for (let i = 0; i < s.length; i++) {
    const val = BASE58_ALPHABET.indexOf(s[i]);
    if (val === -1) throw new Error(`Invalid base58 character: ${s[i]}`);
    let carry = val;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let zeros = 0;
  for (let i = 0; i < s.length && s[i] === '1'; i++) zeros++;
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(bytes.reverse())]);
}

function encodeCompactU16(num) {
  const bytes = [];
  let val = num;
  while (true) {
    let elem = val & 0x7f;
    val >>= 7;
    if (val === 0) {
      bytes.push(elem);
      break;
    }
    bytes.push(elem | 0x80);
  }
  return Buffer.from(bytes);
}

/**
 * Wraps a raw 32-byte Ed25519 seed into a PKCS#8 DER PrivateKeyObject
 * for zero-dependency signing using Node's built-in node:crypto.
 */
function keyPairFromSeed(seed32) {
  const pkcs8Prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  const privateKey = crypto.createPrivateKey({
    key: Buffer.concat([pkcs8Prefix, seed32]),
    format: 'der',
    type: 'pkcs8'
  });
  const publicKeyDer = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  const publicKeyRaw = publicKeyDer.subarray(publicKeyDer.length - 32);
  return { privateKey, publicKeyRaw };
}

function parseSolanaSecretKey(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  let bytes;
  if (trimmed.startsWith('[')) {
    const arr = JSON.parse(trimmed);
    bytes = Buffer.from(arr);
  } else {
    bytes = base58Decode(trimmed);
  }
  if (bytes.length === 64) {
    return bytes.subarray(0, 32);
  }
  if (bytes.length === 32) {
    return bytes;
  }
  throw new Error('SOLANA_PRIVATE_KEY must be a 32-byte seed or 64-byte secret key (base58 or JSON array).');
}

function buildSolscanUrl(txSignature, cluster = 'devnet') {
  return `https://solscan.io/tx/${encodeURIComponent(txSignature)}?cluster=${encodeURIComponent(cluster)}`;
}

async function rpcCall(rpcUrl, method, params = []) {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) {
    throw new Error(`Solana RPC HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json.error) {
    throw new Error(json.error.message || JSON.stringify(json.error));
  }
  return json.result;
}

/**
 * Builds and signs a real legacy Solana transaction invoking the Memo program.
 */
function buildSignedMemoTransaction({ seed32, recentBlockhashBase58, memoText }) {
  const { privateKey, publicKeyRaw } = keyPairFromSeed(seed32);
  const memoProgramRaw = base58Decode(MEMO_PROGRAM_ID);
  const blockhashRaw = base58Decode(recentBlockhashBase58);
  const memoData = Buffer.from(String(memoText), 'utf8');

  // Message header: 1 required signature, 0 readonly signed, 1 readonly unsigned (memo program)
  const header = Buffer.from([1, 0, 1]);
  const accountKeys = Buffer.concat([
    encodeCompactU16(2),
    publicKeyRaw, // index 0: fee payer & signer
    memoProgramRaw // index 1: Memo program (readonly unsigned)
  ]);

  const instruction = Buffer.concat([
    Buffer.from([1]), // programIdIndex = 1 (MemoSq4...)
    encodeCompactU16(1),
    Buffer.from([0]), // account index 0 = signer
    encodeCompactU16(memoData.length),
    memoData
  ]);

  const instructions = Buffer.concat([encodeCompactU16(1), instruction]);
  const message = Buffer.concat([header, accountKeys, blockhashRaw, instructions]);
  const signature = crypto.sign(null, message, privateKey);

  const tx = Buffer.concat([encodeCompactU16(1), signature, message]);
  return {
    txBase64: tx.toString('base64'),
    signatureBase58: base58Encode(signature),
    feePayerBase58: base58Encode(publicKeyRaw)
  };
}

/**
 * Generates a clearly marked deterministic SIMULATED Devnet transaction signature
 * (64 bytes base58 — exact Solana signature format) when no funded SOLANA_PRIVATE_KEY
 * is configured or Devnet RPC is unreachable.
 */
function buildSimulatedAnchor({ certificateId, payloadHash, blockIndex }) {
  const part1 = crypto.createHash('sha256').update(`SIM_SOL_DEVNET|${certificateId}|${payloadHash}|${blockIndex}`).digest();
  const part2 = crypto.createHash('sha256').update(`SIG_PART_2|${part1.toString('hex')}|${MEMO_PROGRAM_ID}`).digest();
  const simulatedSig = base58Encode(Buffer.concat([part1, part2]));
  const memo = `SecureCycle|${certificateId}|${payloadHash}`;
  return {
    solanaSignature: simulatedSig,
    solanaCluster: 'devnet',
    solanaStatus: 'SIMULATED',
    solanaMemo: memo,
    solanaTxUrl: buildSolscanUrl(simulatedSig, 'devnet'),
    solanaSlot: null,
    solanaError: null,
    isLive: false,
    note: 'Simulated Devnet anchor (no funded SOLANA_PRIVATE_KEY configured). Set SOLANA_PRIVATE_KEY to broadcast live transactions to Solana Devnet.'
  };
}

/**
 * Anchors a certificate SHA-256 hash onto Solana Devnet via the Memo program
 * when SOLANA_PRIVATE_KEY is set; otherwise falls back cleanly to a clearly
 * labeled SIMULATED Devnet anchor so the hackathon demo never breaks offline.
 */
async function anchorHashToSolanaDevnet({ certificateId, payloadHash, blockIndex }) {
  const memo = `SecureCycle|${certificateId}|${payloadHash}`;
  const rawSecret = process.env.SOLANA_PRIVATE_KEY;

  if (!rawSecret) {
    return buildSimulatedAnchor({ certificateId, payloadHash, blockIndex });
  }

  try {
    const seed32 = parseSolanaSecretKey(rawSecret);
    const bh = await rpcCall(DEFAULT_RPC_URL, 'getLatestBlockhash', [{ commitment: 'finalized' }]);
    const recentBlockhashBase58 = bh?.value?.blockhash;
    if (!recentBlockhashBase58) {
      throw new Error('Could not fetch latest Solana Devnet blockhash.');
    }

    const { txBase64, signatureBase58 } = buildSignedMemoTransaction({
      seed32,
      recentBlockhashBase58,
      memoText: memo
    });

    const rpcSignature = await rpcCall(DEFAULT_RPC_URL, 'sendTransaction', [
      txBase64,
      { encoding: 'base64', preflightCommitment: 'confirmed' }
    ]);

    const finalSig = rpcSignature || signatureBase58;
    return {
      solanaSignature: finalSig,
      solanaCluster: 'devnet',
      solanaStatus: 'CONFIRMED_DEVNET',
      solanaMemo: memo,
      solanaTxUrl: buildSolscanUrl(finalSig, 'devnet'),
      solanaSlot: bh?.context?.slot ?? null,
      solanaError: null,
      isLive: true,
      note: 'Broadcasted to Solana Devnet via Memo program.'
    };
  } catch (err) {
    const sim = buildSimulatedAnchor({ certificateId, payloadHash, blockIndex });
    return {
      ...sim,
      solanaStatus: 'SIMULATED_FALLBACK',
      solanaError: err.message || 'Solana Devnet broadcast failed.',
      note: `Live Devnet send failed (${err.message}); recorded simulated anchor instead.`
    };
  }
}

function getSolanaConfigSummary() {
  const configured = Boolean(process.env.SOLANA_PRIVATE_KEY);
  let walletAddress = null;
  if (configured) {
    try {
      const seed32 = parseSolanaSecretKey(process.env.SOLANA_PRIVATE_KEY);
      walletAddress = base58Encode(keyPairFromSeed(seed32).publicKeyRaw);
    } catch {
      walletAddress = null;
    }
  }
  return {
    cluster: 'devnet',
    rpcUrl: DEFAULT_RPC_URL,
    memoProgramId: MEMO_PROGRAM_ID,
    liveSigningConfigured: configured && Boolean(walletAddress),
    walletAddress,
    modeLabel: configured && walletAddress ? 'Live Solana Devnet' : 'Simulated Devnet (no keypair)'
  };
}

module.exports = {
  MEMO_PROGRAM_ID,
  DEFAULT_RPC_URL,
  base58Encode,
  base58Decode,
  buildSignedMemoTransaction,
  buildSimulatedAnchor,
  buildSolscanUrl,
  anchorHashToSolanaDevnet,
  getSolanaConfigSummary
};
