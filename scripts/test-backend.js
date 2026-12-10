/**
 * Automated Backend Verification Script
 * Runs end-to-end checks against a live server on http://localhost:5000 (or BACKEND_URL):
 * - Auth (Owner + Staff + Negative cases)
 * - Authenticated Socket.IO real-time multi-branch sync (Sikar -> Ranoli)
 * - Global Driver creation & concurrent serialNumber uniqueness (10 simultaneous requests)
 * - Cross-branch visibility (Sikar -> Ranoli)
 * - Duplicate mobile rejection
 * - Last 1 Hour Drivers
 * - Normal Entry & Payment Split validation
 * - Quick Entry & Concurrent Duplicate Prevention
 * - RBAC & Branch tampering rejection
 * - Excel Export binary verification
 * - Edit, Delete & Logout token revocation
 */
const assert = require('assert');
const { io } = require('socket.io-client');

const BASE_URL = process.env.BACKEND_URL || 'http://localhost:5000/api';
const SOCKET_URL = BASE_URL.replace(/\/api\/?$/, '');

async function request(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json()
    : Buffer.from(await res.arrayBuffer());

  return { status: res.status, data, headers: res.headers };
}

async function loginFlow({ mobile, password, role, branchName, staffName, staffMobile }) {
  const loginRes = await request('/auth/login', {
    method: 'POST',
    body: { mobile, password, role, branchName, staffName, staffMobile },
  });
  assert.strictEqual(loginRes.status, 200, `Login failed: ${JSON.stringify(loginRes.data)}`);
  return loginRes.data.data;
}

function connectAuthedSocket(token) {
  return new Promise((resolve, reject) => {
    const socket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Socket connection timed out'));
    }, 5000);

    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function run() {
  console.log(`Running verification against ${BASE_URL}...`);

  const health = await request('/health');
  assert.strictEqual(health.status, 200, 'Server health check failed');
  console.log('1. Health OK:', health.data.data);

  const branchesRes = await request('/branches');
  assert.strictEqual(branchesRes.status, 200);
  const branches = branchesRes.data.data;
  assert.strictEqual(branches.length, 3, 'Expected 3 branches (Sikar, Ranoli, Gokulpura)');
  const sikar = branches.find((b) => b.name === 'Sikar');
  console.log('2. Branches OK:', branches.map((b) => b.name).join(', '));

  // Invalid Staff login without staffName / staffMobile
  const invalidStaff = await request('/auth/login', {
    method: 'POST',
    body: { mobile: '7740938054', password: 'pintusikar@2002', role: 'STAFF', branchName: 'Ranoli' },
  });
  assert.strictEqual(invalidStaff.status, 422);

  // Invalid Owner password
  const badPassword = await request('/auth/login', {
    method: 'POST',
    body: { mobile: '7740938053', password: 'wrongpassword', role: 'OWNER', branchName: 'Sikar' },
  });
  assert.strictEqual(badPassword.status, 401);

  // Owner & Staff logins
  const ownerAuth = await loginFlow({
    mobile: '7740938053',
    password: 'pintu@2003',
    role: 'OWNER',
    branchName: 'Sikar',
  });
  const ranoliAuth = await loginFlow({
    mobile: '7740938054',
    password: 'pintusikar@2002',
    role: 'STAFF',
    staffName: 'Verify Staff',
    staffMobile: '9829099901',
    branchName: 'Ranoli',
  });
  // Different staff name claiming same personal mobile must be rejected (409)
  const dupStaffMobile = await request('/auth/login', {
    method: 'POST',
    body: {
      mobile: '7740938054',
      password: 'pintusikar@2002',
      role: 'STAFF',
      staffName: 'Different Staff',
      staffMobile: '9829099901',
      branchName: 'Ranoli',
    },
  });
  assert.strictEqual(dupStaffMobile.status, 409);
  console.log('3. Owner (Sikar) & Staff (Ranoli) authenticated.');

  // Verify unauthenticated Socket.IO connection is rejected
  let unauthRejected = false;
  try {
    await connectAuthedSocket('');
  } catch {
    unauthRejected = true;
  }
  assert.strictEqual(unauthRejected, true, 'Unauthenticated socket should be rejected');

  // Connect authenticated Ranoli Staff socket
  const ranoliSocket = await connectAuthedSocket(ranoliAuth.token);
  const receivedDriverEvents = [];
  const receivedEntryEvents = [];
  ranoliSocket.on('driver:created', (d) => receivedDriverEvents.push(d));
  ranoliSocket.on('driver-entry:created', (e) => receivedEntryEvents.push(e));
  console.log('4. Socket.IO JWT auth & rejection of unauthenticated socket OK.');

  // Concurrent Driver Creation (5 Sikar + 5 Ranoli simultaneously)
  const ts = String(Date.now()).slice(-6);
  const concurrentPromises = Array.from({ length: 10 }, (_, idx) =>
    request('/drivers', {
      method: 'POST',
      token: idx % 2 === 0 ? ownerAuth.token : ranoliAuth.token,
      body: {
        name: `Concurrent Driver ${idx}`,
        mobile: `91${ts}${String(idx).padStart(2, '0')}`,
        carNumber: `rj23test${idx}`,
      },
    })
  );

  const concurrentResults = await Promise.all(concurrentPromises);
  const createdDrivers = concurrentResults.map((r) => {
    assert.strictEqual(r.status, 201, `Concurrent create failed: ${JSON.stringify(r.data)}`);
    return r.data.data;
  });

  const serials = createdDrivers.map((d) => d.serialNumber);
  const uniqueSerials = new Set(serials);
  assert.strictEqual(uniqueSerials.size, 10, `Duplicate serial numbers detected: ${serials}`);
  console.log('5. Concurrency-safe global serialNumbers OK:', serials.sort((a, b) => a - b));

  // Wait briefly for Socket.IO delivery to Ranoli socket
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(
    receivedDriverEvents.length >= 10,
    `Expected >=10 real-time driver:created events on Ranoli socket, got ${receivedDriverEvents.length}`
  );
  console.log('6. Real-time Socket.IO driver:created events received in Ranoli:', receivedDriverEvents.length);

  const primaryDriver = createdDrivers[0];

  // Duplicate mobile test
  const dupMobile = await request('/drivers', {
    method: 'POST',
    token: ranoliAuth.token,
    body: { name: 'Dup', mobile: primaryDriver.mobile },
  });
  assert.strictEqual(dupMobile.status, 409);

  // Cross-branch visibility + Last 1 Hour Drivers
  const ranoliView = await request(`/drivers?search=${primaryDriver.mobile}`, {
    token: ranoliAuth.token,
  });
  assert.strictEqual(ranoliView.status, 200);
  assert.strictEqual(ranoliView.data.data[0]._id, primaryDriver._id);

  const recentRes = await request('/drivers/recent?minutes=60', { token: ranoliAuth.token });
  assert.strictEqual(recentRes.status, 200);
  assert.ok(recentRes.data.data.some((d) => d._id === primaryDriver._id));
  console.log('7. Cross-branch visibility & Last 1 Hour Drivers OK.');

  // Normal Entry (Sikar & Ranoli) + Split validation + Branch tampering check
  const badSplit = await request('/driver-entries', {
    method: 'POST',
    token: ownerAuth.token,
    body: {
      driverId: primaryDriver._id,
      partyAmount: 5000,
      commissionAmount: 500,
      cashAmount: 1000,
      onlineAmount: 1000,
    },
  });
  assert.strictEqual(badSplit.status, 422);

  const branchTamper = await request('/driver-entries', {
    method: 'POST',
    token: ranoliAuth.token,
    body: {
      driverId: primaryDriver._id,
      branchId: sikar._id,
      partyAmount: 1000,
      commissionAmount: 100,
      cashAmount: 1000,
      onlineAmount: 0,
    },
  });
  assert.strictEqual(branchTamper.status, 403);

  // Subscribe Ranoli socket to primaryDriver profile room so Sikar entry also streams to profile viewer
  ranoliSocket.emit('driver-profile:join', primaryDriver._id);
  await new Promise((r) => setTimeout(r, 100));

  const entry1 = await request('/driver-entries', {
    method: 'POST',
    token: ownerAuth.token,
    body: {
      driverId: primaryDriver._id,
      partyAmount: 5000,
      commissionAmount: 500,
      cashAmount: 3000,
      onlineAmount: 2000,
    },
  });
  assert.strictEqual(entry1.status, 201);

  await new Promise((r) => setTimeout(r, 200));
  assert.ok(
    receivedEntryEvents.some((e) => e._id === entry1.data.data._id),
    'Expected driver-entry:created event on subscribed profile socket'
  );

  // Concurrent Quick Entry test (only 1 created, others return alreadyExists)
  const quickReqs = await Promise.all([
    request('/driver-entries/quick', {
      method: 'POST',
      token: ranoliAuth.token,
      body: { driverId: primaryDriver._id },
    }),
    request('/driver-entries/quick', {
      method: 'POST',
      token: ranoliAuth.token,
      body: { driverId: primaryDriver._id },
    }),
  ]);
  const createdCount = quickReqs.filter((r) => r.status === 201).length;
  const existingCount = quickReqs.filter((r) => r.status === 200 && r.data.data.alreadyExists).length;
  assert.strictEqual(createdCount, 1, 'Expected exactly 1 Quick Entry created');
  assert.strictEqual(existingCount, 1, 'Expected duplicate concurrent Quick Entry to return existing');
  console.log('8. Normal Entry, Split Validation, Branch Lock, Socket Profile Sync & Quick Entry OK.');

  // Driver Profile stats check across branches
  const profileRes = await request(`/drivers/${primaryDriver._id}`, { token: ranoliAuth.token });
  assert.strictEqual(profileRes.status, 200);
  assert.strictEqual(profileRes.data.data.stats.totalEntries, 2);
  assert.strictEqual(profileRes.data.data.stats.totalPartyAmount, 5000);

  // Staff forbidden from other branch dashboard
  const staffOtherBranch = await request(`/dashboard/stats?branchId=${sikar._id}`, {
    token: ranoliAuth.token,
  });
  assert.strictEqual(staffOtherBranch.status, 403);

  // Reports & Excel export check
  const driverReport = await request('/reports/driver', { token: ownerAuth.token });
  assert.strictEqual(driverReport.status, 200);
  const branchReport = await request('/reports/branch', { token: ownerAuth.token });
  assert.strictEqual(branchReport.status, 200);
  const excelRes = await request('/reports/entries?format=excel', { token: ownerAuth.token });
  assert.strictEqual(excelRes.status, 200);
  assert.ok(Buffer.isBuffer(excelRes.data) && excelRes.data.length > 500, 'Expected valid XLSX buffer');
  console.log('9. Driver Profile, RBAC Dashboard, Reports & Excel Export OK.');

  // Cleanup test drivers & logout
  for (const d of createdDrivers) {
    const delRes = await request(`/drivers/${d._id}`, {
      method: 'DELETE',
      token: ownerAuth.token,
    });
    assert.strictEqual(delRes.status, 200);
  }

  ranoliSocket.disconnect();

  const logoutRes = await request('/auth/logout', { method: 'POST', token: ownerAuth.token });
  assert.strictEqual(logoutRes.status, 200);
  const afterLogout = await request('/auth/me', { token: ownerAuth.token });
  assert.strictEqual(afterLogout.status, 401);
  console.log('10. Cleanup & Logout Token Revocation OK.');
  console.log('\nALL BACKEND VERIFICATION CHECKS PASSED!');
}

run().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
