const Driver = require('../models/Driver');
const { ENTRY_TYPES, FOOD_OPTIONS } = require('../constants/hotel');

const EXPO_PUSH_API_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_TOKEN_REGEX = /^Expo(nent)?PushToken\[[^\]]+\]$/;

const isValidExpoPushToken = (token) =>
  typeof token === 'string' && EXPO_TOKEN_REGEX.test(token.trim());

const formatAmount = (value) => {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '0';
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

const buildEntryNotificationContent = (entry) => {
  const branchName = entry.branchName || 'BL Poonam Hotel';
  const srNo = entry.entrySerialNumber || '';

  if (entry.entryType === ENTRY_TYPES.QUICK) {
    return {
      title: `Quick Entry #${srNo} — ${branchName}`,
      body: `Aapki arrival entry ${branchName} branch par darj ho gayi hai.`,
    };
  }

  const party = formatAmount(entry.partyAmount);
  const commission = formatAmount(entry.commissionAmount);
  const isOnlineOnly = Number(entry.onlineAmount || 0) > 0 && Number(entry.cashAmount || 0) === 0;
  const isSplit = Number(entry.onlineAmount || 0) > 0 && Number(entry.cashAmount || 0) > 0;
  const paymentMode = isSplit ? 'Cash+Online' : isOnlineOnly ? 'Online' : 'Cash';
  const foodLabel = entry.foodOption === FOOD_OPTIONS.FOOD ? 'Food' : 'Without Food';

  return {
    title: `New Entry #${srNo} — ${branchName}`,
    body: `Party: ₹${party} | Commission: ₹${commission} (${paymentMode}, ${foodLabel})`,
  };
};

const removeStaleTokens = async (driverId, staleTokens) => {
  if (!Array.isArray(staleTokens) || staleTokens.length === 0) return;
  try {
    await Driver.updateOne(
      { _id: driverId },
      { $pull: { pushTokens: { $in: staleTokens } } }
    );
  } catch (err) {
    console.error('[Push] Failed to prune stale tokens:', err.message);
  }
};

/**
 * Sends an Expo push notification to all registered devices for a driver
 * when a new NORMAL or QUICK entry is created. Never throws so entry creation
 * is never blocked or rolled back due to push delivery issues.
 */
const sendDriverEntryNotification = async (driverId, entry) => {
  try {
    if (!driverId || !entry) return { sent: 0 };

    const driver = await Driver.findById(driverId).select('pushTokens name').lean();
    const tokens = Array.isArray(driver?.pushTokens)
      ? [...new Set(driver.pushTokens.map((t) => String(t).trim()).filter(isValidExpoPushToken))]
      : [];

    if (tokens.length === 0) {
      return { sent: 0, skipped: 'no_tokens' };
    }

    const { title, body } = buildEntryNotificationContent(entry);
    const messages = tokens.map((to) => ({
      to,
      sound: 'default',
      priority: 'high',
      channelId: 'entries',
      title,
      body,
      data: {
        type: 'ENTRY_CREATED',
        entryId: String(entry._id || ''),
        entrySerialNumber: entry.entrySerialNumber,
        entryType: entry.entryType,
        branchName: entry.branchName,
        partyAmount: Number(entry.partyAmount || 0),
        commissionAmount: Number(entry.commissionAmount || 0),
        businessDate: entry.businessDate || '',
      },
    }));

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response;
    try {
      response = await fetch(EXPO_PUSH_API_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messages),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.error(`[Push] Expo API error (${response.status}):`, errText);
      return { sent: 0, error: response.status };
    }

    const payload = await response.json().catch(() => ({}));
    const tickets = Array.isArray(payload?.data) ? payload.data : [];
    const staleTokens = [];
    let sentCount = 0;

    tickets.forEach((ticket, idx) => {
      if (ticket?.status === 'ok') {
        sentCount += 1;
      } else if (ticket?.details?.error === 'DeviceNotRegistered') {
        staleTokens.push(tokens[idx]);
      } else if (ticket?.status === 'error') {
        console.warn('[Push] Ticket error:', ticket.message || ticket.details?.error || 'unknown');
      }
    });

    if (staleTokens.length > 0) {
      await removeStaleTokens(driverId, staleTokens);
    }

    return { sent: sentCount, pruned: staleTokens.length };
  } catch (err) {
    console.error('[Push] Failed to send driver entry notification:', err.message);
    return { sent: 0, error: err.message };
  }
};

module.exports = {
  isValidExpoPushToken,
  sendDriverEntryNotification,
};
