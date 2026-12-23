# SecureCycle — True Value Finder, Operations & Solana Hash Ledger

Hackathon prototype combining a **SQLite database**, **pickup management**, **third-party NIST sanitization method reporting**, **canonical SHA-256 hashing**, **append-only hash chaining**, and **Solana Devnet Memo anchoring**.

> **Important Notice:** All certificates, valuations, and providers in this prototype are **DEMO — NOT A VALID CERTIFICATE**. Website security scanning via [CyScan.io](https://cyscan.io) does **not** erase phone data or issue sanitization certificates.

## Pages & Features

- **`/` — Main App (Operations Dashboard + Certificate Preview)**
  - **Dashboard KPIs:** `Total Devices`, `Wiped`, `Certified`, `Pending`
  - **Pickup Management:** Searchable/filterable list of bookings with status updates (`Pickup Scheduled` → `Picked Up` → `Wiped` → `Certified`)
  - **Add Third-Party Report:** Select a `Device ID`, NIST sanitization method, and completion date. The backend generates a canonical SHA-256 hash, appends a ledger block, and processes the configured Solana anchoring workflow.
- **`/value-finder.html` — True Value Finder**
  - 3-input device valuation calculator (phone model, condition, data status).
  - Calculates estimated parts value, trust premium, and total estimated value.
  - Uses the backend catalogue and estimation API.
- **`/ledger` — Public SecureLedger Page**
  - Read-only list of issued certificates showing **SHA-256 Hash**, **Prev Hash**, **Solana anchoring status**, **View on Solscan** link where applicable, **Tamper Check** link, and **Verify Entire Chain** audit.
- **`/verify` — Public Certificate Tamper Check**
  - Verifies certificate data against its recorded cryptographic hash and ledger records.
  - Detects changes to certificate information, including a one-character or date modification.
  - Flags altered information as **`FAKE`** and provides a bit-level SHA-256 difference indication.
  - Supports complete hash-chain verification.

## Live vs. Simulated Solana Devnet Anchoring

By default, the server operates in a clearly labelled **`SIMULATED`** anchoring mode. It uses a deterministic Base58 signature for demonstration purposes without requiring a funded wallet.

**Important:** Simulated signatures are not real Solana transactions and do not represent actual on-chain records.

To configure real transactions on Solana Devnet through the Memo program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`), provide a funded Devnet wallet's private key through an environment variable.

### Windows PowerShell

```powershell
$env:SOLANA_PRIVATE_KEY = "<your-base58-secret-key-or-JSON-byte-array>"
$env:SOLANA_RPC_URL = "https://api.devnet.solana.com"
npm start
```

The RPC URL is an optional override.

No extra npm packages are required for Ed25519 signing and Base58 encoding; Node.js built-in functionality is used.

**Security:** Never share your private key or commit it to GitHub. Use a dedicated Devnet wallet for testing.

## Quick Start

### Requirements

- Node.js `>= 22.5.0`
- npm
- Git

### Installation (Windows PowerShell)

Clone the prototype branch:

```powershell
git clone -b antigravity-prototype https://github.com/tushikachugh-afk/Secure-Cycle.git
cd Secure-Cycle
```

Install dependencies:

```powershell
npm install
```

### Run Automated Tests

```powershell
npm test
```

The verification script checks:

- Dashboard KPI calculations
- Third-party report hashing and simulated anchoring
- One-character certificate modification detection
- Date modification detection
- Solana Ed25519 Memo transaction builder and Base58 encoding
- Detection of direct SQL mutations through full ledger-chain verification

Expected successful output:

`ALL TESTS PASSED`

### Start the Application

```powershell
npm start
```

Open the application in your browser:

`http://127.0.0.1:3456`

### Application Pages

- Main Dashboard: `http://127.0.0.1:3456/`
- SecureLedger: `http://127.0.0.1:3456/ledger`
- Certificate Verification: `http://127.0.0.1:3456/verify`
- True Value Finder: `http://127.0.0.1:3456/value-finder.html`

## API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Server health, ledger validity, and Solana mode |
| `GET` | `/api/dashboard` | Live KPIs (`totalDevices`, `wiped`, `certified`, `pending`) |
| `GET` | `/api/solana/status` | Solana anchoring configuration and status |
| `GET` | `/api/catalog` | Available device models |
| `GET` | `/api/estimate` | Calculate illustrative device valuation |
| `GET` | `/api/state` | Retrieve application state |
| `GET` | `/api/pickups` | List all pickup bookings |
| `POST` | `/api/pickups` | Create a new pickup booking |
| `PATCH` | `/api/pickups/:id/status` | Update booking status |
| `GET` | `/api/reports` | List third-party sanitization reports |
| `POST` | `/api/reports` | Submit a report and trigger certificate processing |
| `GET` | `/api/certificates` | List all issued certificates with hashes |
| `POST` | `/api/certificates` | Create a certificate |
| `GET` | `/api/certificates/:id` | Retrieve a certificate by ID |
| `POST` | `/api/verify` | Verify certificate data; returns `AUTHENTIC` or `FAKE` |
| `GET` | `/api/ledger` | Public SecureLedger feed (blocks, certificates, and Solana configuration) |
| `GET` | `/api/ledger/verify` | Verify the complete hash chain from Genesis (`#0`) to the latest block |
| `GET` | `/api/audit` | Retrieve audit information |

## Prototype Limitations & Security Notes

- Device valuations are illustrative estimates, not guaranteed market offers.
- Pickup bookings are stored in the SQLite database; actual pickup partner dispatch is not integrated.
- Third-party sanitization reports are submitted evidence and do not independently prove physical data erasure.
- SHA-256 hashing detects changes to recorded certificate data but does not independently prove that a device was physically wiped.
- The SQLite database is locally stored and is not itself immutable. Hash-chain verification provides tamper-evidence.
- Simulated Solana signatures are not real blockchain transactions.
- Live blockchain anchoring requires appropriate wallet configuration and successful transaction submission.
- Generated certificates are demonstration certificates and are not legally valid certifications.
- Never commit private keys, passwords, `.env` files, or other sensitive credentials to GitHub.

## Team Development & Collaboration

The current prototype is maintained on the `antigravity-prototype` branch.

Recommended workflow:

1. Clone the repository using the branch-specific command above.
2. Pull the latest changes before starting development.
3. Coordinate with teammates before editing shared files.
4. Run `npm test` after making changes.
5. Commit changes with meaningful commit messages.
6. Push changes to the agreed branch.
7. Coordinate with the team before merging into `main`.

### Useful Git Commands

Check the current branch:

```powershell
git branch
```

Check modified files:

```powershell
git status
```

Pull the latest prototype changes:

```powershell
git pull origin antigravity-prototype
```

Push committed changes:

```powershell
git push origin antigravity-prototype
```

## Project Status

SecureCycle is a functional hackathon prototype featuring:

- Device management and pickup tracking
- Illustrative device valuation
- SQLite database persistence
- Third-party sanitization report submission
- Canonical SHA-256 certificate hashing
- Append-only hash-chained ledger
- Certificate tamper detection
- Full ledger-chain verification
- Simulated Solana Devnet anchoring
- Optional live Solana Devnet transaction support

The project demonstrates how device lifecycle records, sanitization evidence, cryptographic verification, and blockchain integration can work together to improve transparency and accountability in e-waste management.