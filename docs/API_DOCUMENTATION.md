# BL Poonam Hotel – Backend API Documentation

Base URL: `http://localhost:5000/api`

All protected routes require header:
```http
Authorization: Bearer <JWT_TOKEN>
```

---

## 1. Authentication & Branches

### `GET /api/branches`
Public endpoint returning active branches (`Sikar`, `Ranoli`, `Gokulpura`).

### `POST /api/auth/login`
Step 1 of authentication. Validates mobile, role, branch, and Staff Name (required for `STAFF`), then creates a 6-digit hashed OTP challenge.
- **Owner Mobile:** `7740938053`
- **Staff Mobile:** `7740938054`

**Request Body:**
```json
{
  "mobile": "7740938054",
  "role": "STAFF",
  "staffName": "Ramesh Sharma",
  "branchName": "Ranoli"
}
```
*(You may pass `branchId` instead of `branchName`.)*

### `POST /api/auth/verify-otp`
Step 2 of authentication. Verifies OTP and returns a signed JWT containing `userId`, `mobile`, `role`, `staffName`, `branchId`, `branchName`, `jti`.

**Request Body:**
```json
{
  "otpSessionId": "<id_from_login>",
  "otp": "123456"
}
```

### `GET /api/auth/me`
Returns the authenticated user context from JWT & database.

### `POST /api/auth/logout`
Revokes the active JWT (`jti` stored in Redis/blacklist until token expiration) and logs an audit entry.

---

## 2. Global Driver Management

Drivers are **global hotel records** shared across Sikar, Ranoli, and Gokulpura.

### `POST /api/drivers`
Creates a global Driver inside an ACID MongoDB transaction with atomic `driver_global_sequence` increment and automatic transient-conflict retries.
- `serialNumber` is generated strictly on the backend (any client-supplied `serialNumber` is ignored).
- `mobile` must be 10 numeric digits and globally unique.
- `carNumber` is trimmed and uppercased automatically.
- Supports `idempotencyKey` (body or `X-Idempotency-Key` header).

### `GET /api/drivers`
Paginated global Driver list across all branches.
- Query params: `page`, `limit`, `search` (matches `name`, `mobile`, `carNumber`, `serialNumber`), `sortBy` (`serialNumber`, `createdAt`, `name`), `sortOrder` (`asc` | `desc`).

### `GET /api/drivers/recent?minutes=60`
Returns Drivers created across all branches within the last `minutes` (default `60`) using server time.

### `GET /api/drivers/:id`
Returns Driver details, aggregated cross-branch totals (`totalPartyAmount`, `totalCommissionAmount`, `totalCash`, `totalOnline`, `totalEntries`), and branch-wise breakdown.

### `PUT /api/drivers/:id`
Updates `name`, `mobile`, or `carNumber`.

### `DELETE /api/drivers/:id`
Deletes a Driver. If the Driver has recorded entries, only `OWNER` may delete (cascading inside a transaction and preserving an AuditLog snapshot).

---

## 3. Driver Entries (Normal & Quick)

Entries are **branch-specific**, locked to `req.user.branchId` from the authenticated JWT.

### `POST /api/driver-entries`
Creates a `NORMAL` entry.
- Validates all amounts are numeric and `>= 0`.
- Enforces payment split consistency: `cashAmount + onlineAmount === partyAmount`.
- Rejects client attempts to pass a different `branchId` (`403`).

### `POST /api/driver-entries/quick`
Creates a `QUICK` entry (`partyAmount=0`, `commissionAmount=0`, `cashAmount=0`, `onlineAmount=0`, `entryType="QUICK"`, current date & branch).
- Enforces **1 Quick Entry per Driver per Branch per business date** using both a pre-check and a MongoDB partial unique index. If one already exists, returns `200` with `alreadyExists: true` and the existing entry.

### `GET /api/driver-entries/driver/:driverId`
Returns all entries for the selected Driver across all branches (with pagination, sorting, date/branch/entryType/search filters, and `?export=excel`).

### `GET /api/driver-entries`
Returns entries scoped by role (`OWNER`: all or selected branch; `STAFF`: current branch only). Supports `?export=excel`.

### `PUT /api/driver-entries/:id` & `DELETE /api/driver-entries/:id`
`OWNER` can edit/delete entries of any branch; `STAFF` can edit/delete entries only of their current logged-in branch.

---

## 4. Dashboard & Reports

- `GET /api/dashboard/stats` (optional `?branchId=` for `OWNER`)
- `GET /api/reports/driver`
- `GET /api/reports/branch`
- `GET /api/reports/entries?format=json|excel`

---

## 5. Socket.IO Real-Time Events

Connect with JWT:
```js
const socket = io('http://localhost:5000', {
  auth: { token: jwtToken }
});
```
Events emitted by server:
- `driver:created`
- `driver:updated`
- `driver:deleted`
- `driver:recent`
- `driver-entry:created`
- `driver-entry:updated`
- `driver-entry:deleted`
- `dashboard:updated`

Client profile room subscription:
- `socket.emit('driver-profile:join', driverId)`
- `socket.emit('driver-profile:leave', driverId)`
