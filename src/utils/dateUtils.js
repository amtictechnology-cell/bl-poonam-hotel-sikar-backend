const env = require('../config/env');

const getBusinessDateString = (dateInput = new Date(), timeZone = env.hotelTimezone) => {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  // Format in en-CA (YYYY-MM-DD) using hotel timezone (Asia/Kolkata)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
};

const getDayBoundsForTimezone = (dateString, timeZone = env.hotelTimezone) => {
  // India Standard Time is UTC+05:30 without DST. Compute offset dynamically for any IANA timezone.
  const targetDateStr = dateString || getBusinessDateString(new Date(), timeZone);
  const [year, month, day] = targetDateStr.split('-').map(Number);

  // Use a noon UTC anchor to compute exact offset for that date
  const anchor = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const tzParts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'shortOffset',
  }).formatToParts(anchor);

  const offsetPart = tzParts.find((p) => p.type === 'timeZoneName')?.value || 'GMT+05:30';
  const match = offsetPart.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/i);

  let offsetMinutes = 330; // Default IST +05:30
  if (match) {
    const sign = match[1] === '-' ? -1 : 1;
    const hours = parseInt(match[2], 10);
    const mins = parseInt(match[3] || '0', 10);
    offsetMinutes = sign * (hours * 60 + mins);
  }

  const startUtcMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0) - offsetMinutes * 60 * 1000;
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000 - 1;

  return {
    businessDate: targetDateStr,
    start: new Date(startUtcMs),
    end: new Date(endUtcMs),
  };
};

const parseDateRangeBounds = (startDateStr, endDateStr, timeZone = env.hotelTimezone) => {
  const filter = {};
  if (startDateStr) {
    const { start } = getDayBoundsForTimezone(startDateStr, timeZone);
    filter.$gte = start;
  }
  if (endDateStr) {
    const { end } = getDayBoundsForTimezone(endDateStr, timeZone);
    filter.$lte = end;
  }
  return Object.keys(filter).length > 0 ? filter : null;
};

module.exports = {
  getBusinessDateString,
  getDayBoundsForTimezone,
  parseDateRangeBounds,
};
