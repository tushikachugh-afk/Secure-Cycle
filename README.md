# SecureCycle — True Value Finder, Operations & Solana Hash Ledger

Hackathon prototype combining a **SQLite database**, **pickup management**, **3rd-party NIST sanitization reports**, **canonical SHA-256 hashing**, **append-only hash chaining**, and **Solana Devnet Memo anchoring**.

> **Important Notice:** All certificates, valuations, and providers in this prototype are **DEMO — NOT A VALID CERTIFICATE**. Website security scanning via [CyScan.io](https://cyscan.io) does **not** erase phone data or issue sanitization certificates.

## Pages & Features

- **`/` — Main App (True Value Finder + Operations Dashboard + Certificate Preview)**
  - 3-input **True Value Finder** calculator (phone model, condition, data status)
  - **Dashboard KPIs**: `Total Devices`, `Wiped`, `Certified`, `Pending`
  - **Pickup Management**: searchable/filterable list of all bookings with live status updates (`Pickup Scheduled` → `Picked Up` → `Wiped` → `Certified`)
  - **Add 3rd Party Report**: select a `Device ID`, NIST sanitization method, and completion date → backend automatically creates a canonical SHA-256 hash, appends a new ledger block, and anchors to Solana Devnet (with a **View on Solscan** link)
- **`/ledger` — Public SecureLedger Page**
  - Read-only public list of all issued certificates showing **SHA-256 Hash**, **Prev Hash**, **Solana Devnet status**, **View on Solscan** button, **Tamper Check** link, and **Verify Entire Chain** audit
- **`/verify` — Public Tamper-Proof Check Page**
  - Verifies certificates against the immutable SQLite ledger. Changing even **1 letter or digit** (e.g. `2026-12-20` → `2026-12-21` or 1 letter in the owner name) immediately flags **`FAKE`** with a bit-level SHA-256 diff highlight

## Live vs. Simulated Solana Devnet Anchoring

By default (zero setup / offline hackathon mode), the server records a clearly labeled **`SIMULATED`** Devnet anchor using a deterministic 64-byte base58 signature so the **View on Solscan** flow works without funded keys.

To broadcast **real live transactions** to **Solana Devnet** via the Memo program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`):

```bash
export SOLANA_PRIVATE_KEY="<base58 secret key or JSON byte array for a funded Devnet wallet>"
export SOLANA_RPC_URL="https://api.devnet.solana.com"  # optional override
npm start
```

No extra npm packages are required — Ed25519 signing and base58 encoding use Node.js built-ins.

## Quick Start

Requires Node.js `>= 22.5` (zero external dependencies):

```bash
cd /home/antigravity/securecycle
npm test      # Verify KPIs, 3rd-party reports, Solana tx builder, 1-letter FAKE check & SQL tamper audit
npm start     # Run server on http://127.0.0.1:3456
```

## API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Server health, ledger validity, and Solana mode |
| `GET` | `/api/dashboard` | Live KPIs (`totalDevices`, `wiped`, `certified`, `pending`) |
| `GET` | `/api/pickups` | List all pickup bookings |
| `POST` | `/api/pickups` | Create a new pickup booking |
| `PATCH` | `/api/pickups/:id/status` | Update booking status (`Pickup Scheduled`, `Picked Up`, `Wiped`, `Certified`) |
| `GET` | `/api/reports` | List all 3rd-party wipe reports |
| `POST` | `/api/reports` | Submit 3rd-party report → auto SHA-256 hash + ledger block + Solana Devnet anchor |
| `GET` | `/api/certificates` | List all issued certificates with hashes & Solscan links |
| `POST` | `/api/verify` | Verify credentials → returns `AUTHENTIC` or `FAKE` with hash diff |
| `GET` | `/api/ledger` | Public SecureLedger feed (blocks + certificates + Solana config) |
| `GET` | `/api/ledger/verify` | Walk entire hash chain from Genesis (`#0`) to tip |
